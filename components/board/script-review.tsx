"use client";

import { useEffect, useState, useTransition } from "react";
import { MessageSquare, Send } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { Input, Textarea } from "@/components/ui/form";
import { Tag } from "@/components/ui/table";
import { addSceneComment, approveScript, sendBackScript } from "@/lib/actions";
import { createClient } from "@/lib/supabase/client";
import type { Project, Script, TopicBoardRow } from "@/lib/supabase/types";
import { cn } from "@/lib/utils";

interface Comment {
  id: number;
  author: "claude" | "operator";
  scene_index: number | null;
  text: string;
  created_at: string;
}

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

/** B2e — Script review: hook count, scene table with per-scene comments, caption, hashtags; Approve / Edit & approve / Regenerate / Reject. */
export function ScriptReview({ topic, onClose }: { topic: TopicBoardRow; project?: Project; onClose: () => void }) {
  const [pending, start] = useTransition();
  const [editing, setEditing] = useState(false);
  const [script, setScript] = useState<Script>(topic.script!);
  const [comments, setComments] = useState<Comment[]>([]);
  const [commentFor, setCommentFor] = useState<number | null>(null);
  const [draft, setDraft] = useState("");
  const [mode, setMode] = useState<"none" | "regenerate" | "reject">("none");
  const [note, setNote] = useState("");

  useEffect(() => {
    setScript(topic.script!);
    setEditing(false);
    createClient()
      .from("topic_discussion")
      .select("id,author,scene_index,text,created_at")
      .eq("topic_id", topic.id)
      .order("created_at")
      .then(({ data }) => setComments((data ?? []) as Comment[]));
  }, [topic]);

  const total = script.scenes.reduce((a, s) => a + (Number(s.seconds) || 0), 0);
  const hookWords = words(script.hook);
  const captionLen = `${script.caption}\n\n${script.hashtags.map((h) => (h.startsWith("#") ? h : `#${h}`)).join(" ")}`.length;
  const setScene = (i: number, patch: Partial<Script["scenes"][number]>) => setScript((s) => ({ ...s, scenes: s.scenes.map((sc, j) => (j === i ? { ...sc, ...patch } : sc)) }));

  const act = (fn: () => Promise<{ ok: boolean; error?: string }>, done: string) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) toast.error(r.error ?? "Failed");
      else {
        toast.success(done);
        onClose();
      }
    });

  function postComment() {
    if (commentFor === null || !draft.trim() || pending) return;
    const idx = commentFor;
    const text = draft.trim();
    start(async () => {
      const r = await addSceneComment(topic.id, idx, text);
      if (!r.ok) return void toast.error(r.error);
      setComments((c) => [...c, { id: Date.now(), author: "operator", scene_index: idx, text, created_at: new Date().toISOString() }]);
      setDraft("");
      setCommentFor(null);
    });
  }

  const topicNotes = comments.filter((c) => c.scene_index === null);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
        <Tag tone="orange">v{topic.script_version}</Tag>
        <span>{total} s · {script.scenes.length} scenes</span>
        <span>·</span>
        <span className={hookWords > 12 ? "text-danger-text" : undefined}>hook {hookWords}/12 words</span>
        <span>·</span>
        <span className={captionLen > 2200 ? "text-danger-text" : undefined}>caption {captionLen}/2,200</span>
        <span className="ml-auto">{editing ? "Editing — changes are saved as a new version when you approve" : "Click Edit & approve to change the text"}</span>
      </div>

      <section className="rounded-card border border-line">
        <div className="border-b border-line px-4 py-2 text-xs font-semibold uppercase tracking-wide text-muted">Hook</div>
        <div className="px-4 py-3">
          {editing ? <Input value={script.hook} onChange={(e) => setScript((s) => ({ ...s, hook: e.target.value }))} /> : <p className="text-lg font-semibold">{script.hook}</p>}
          <p className="mt-1 text-xs text-muted">Wrap one word in *asterisks* for the accent colour.</p>
        </div>
      </section>

      <section className="rounded-card border border-line">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-[#fafafa] text-left text-xs text-muted">
              <th className="w-8 px-3 py-2">#</th>
              <th className="px-3 py-2">On screen</th>
              <th className="px-3 py-2">Narration</th>
              <th className="w-16 px-3 py-2">Sec</th>
              <th className="w-10 px-3 py-2"><span className="sr-only">Comment</span></th>
            </tr>
          </thead>
          <tbody>
            {script.scenes.map((sc, i) => {
              const sceneComments = comments.filter((c) => c.scene_index === i);
              return (
                <RowGroup key={i}>
                  <tr className="border-t border-line align-top">
                    <td className="px-3 py-2 text-muted">{i + 1}</td>
                    <td className="px-3 py-2 font-medium">{editing ? <Input value={sc.on_screen} onChange={(e) => setScene(i, { on_screen: e.target.value })} className="h-9" /> : sc.on_screen}</td>
                    <td className="px-3 py-2 text-ink">{editing ? <Textarea rows={2} value={sc.narration} onChange={(e) => setScene(i, { narration: e.target.value })} className="min-h-0" /> : sc.narration}</td>
                    <td className="px-3 py-2">{editing ? <Input type="number" min={2} max={15} value={sc.seconds} onChange={(e) => setScene(i, { seconds: Number(e.target.value) })} className="h-9 w-16 px-2" /> : `${sc.seconds} s`}</td>
                    <td className="px-2 py-2">
                      <button type="button" aria-label={`Comment on scene ${i + 1}`} onClick={() => setCommentFor(commentFor === i ? null : i)} className={cn("rounded p-1.5 text-muted hover:bg-black/5 hover:text-ink", (sceneComments.length || commentFor === i) && "text-primary")}>
                        <MessageSquare size={14} />
                      </button>
                    </td>
                  </tr>
                  {sceneComments.length || commentFor === i ? (
                    <tr>
                      <td colSpan={5} className="bg-[#fafafa] px-3 pb-3 pt-1">
                        {sceneComments.map((c) => (
                          <div key={c.id} className="flex gap-2 py-1 text-xs">
                            <span className="font-medium text-muted">{c.author === "operator" ? "You" : "Claude"}</span>
                            <span>{c.text}</span>
                          </div>
                        ))}
                        {commentFor === i ? (
                          <div className="mt-1 flex gap-2">
                            <Input autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === "Enter" && postComment()} placeholder="e.g. Too long, cut the narration to one sentence" className="h-9" />
                            <Button size="sm" variant="primary" onClick={postComment} disabled={pending || !draft.trim()}>
                              <Send size={12} /> Add
                            </Button>
                          </div>
                        ) : null}
                      </td>
                    </tr>
                  ) : null}
                </RowGroup>
              );
            })}
          </tbody>
        </table>
      </section>

      <div className="grid gap-4 md:grid-cols-2">
        <section className="rounded-card border border-line">
          <div className="border-b border-line px-4 py-2 text-xs font-semibold uppercase tracking-wide text-muted">Caption</div>
          <div className="px-4 py-3 text-sm">{editing ? <Textarea rows={4} value={script.caption} onChange={(e) => setScript((s) => ({ ...s, caption: e.target.value }))} /> : <p className="whitespace-pre-wrap">{script.caption}</p>}</div>
        </section>
        <section className="rounded-card border border-line">
          <div className="border-b border-line px-4 py-2 text-xs font-semibold uppercase tracking-wide text-muted">Hashtags · CTA</div>
          <div className="flex flex-col gap-2 px-4 py-3 text-sm">
            {editing ? (
              <Input value={script.hashtags.join(" ")} onChange={(e) => setScript((s) => ({ ...s, hashtags: e.target.value.split(/[\s,]+/).map((h) => h.replace(/^#/, "")).filter(Boolean) }))} placeholder="webdesign smallbusiness" />
            ) : (
              <div className="flex flex-wrap gap-1">
                {script.hashtags.map((h) => (
                  <span key={h} className="rounded-md bg-primary-soft px-1.5 py-0.5 text-xs text-primary">#{h.replace(/^#/, "")}</span>
                ))}
              </div>
            )}
            {editing ? <Input value={script.cta} onChange={(e) => setScript((s) => ({ ...s, cta: e.target.value }))} /> : <p className="text-muted">CTA: {script.cta}</p>}
          </div>
        </section>
      </div>

      {topicNotes.length ? (
        <section className="rounded-card border border-line bg-[#fafafa] px-4 py-3 text-xs">
          <div className="mb-1 font-semibold text-muted">History</div>
          {topicNotes.map((c) => (
            <div key={c.id} className="py-0.5">
              <span className="font-medium">{c.author === "operator" ? "You" : "Claude"}:</span> {c.text}
            </div>
          ))}
        </section>
      ) : null}

      {mode !== "none" ? (
        <section className={cn("rounded-card border px-4 py-3", mode === "reject" ? "border-[#ffccc7] bg-[#fff2f0]" : "border-[#91caff] bg-[#e6f4ff]")}>
          <div className="mb-2 text-sm font-medium">{mode === "regenerate" ? "What should change in the next version?" : "Why is this rejected? (sent back to pending with your note)"}</div>
          <Textarea rows={3} autoFocus value={note} onChange={(e) => setNote(e.target.value)} placeholder={mode === "regenerate" ? "e.g. Make the hook a question and shorten scene 3" : "e.g. Too salesy — talk about value, not features"} />
          <div className="mt-2 flex justify-end gap-2">
            <Button size="sm" onClick={() => setMode("none")}>
              Cancel
            </Button>
            <Button size="sm" variant={mode === "reject" ? "danger" : "primary"} disabled={pending || !note.trim()} onClick={() => act(() => sendBackScript(topic.id, note, mode), mode === "regenerate" ? "Queued for a new version next run" : "Rejected — back to pending with your note")}>
              {mode === "regenerate" ? "Regenerate next run" : "Reject"}
            </Button>
          </div>
        </section>
      ) : null}

      <DialogFooter>
        <Button variant="danger" className="mr-auto" disabled={pending} onClick={() => setMode("reject")}>
          Reject
        </Button>
        <Button disabled={pending} onClick={() => setMode("regenerate")}>
          Regenerate…
        </Button>
        {editing ? (
          <>
            <Button disabled={pending} onClick={() => { setScript(topic.script!); setEditing(false); }}>
              Discard edits
            </Button>
            <Button variant="primary" disabled={pending} onClick={() => act(() => approveScript(topic.id, script), `Approved v${topic.script_version + 1} with your edits — renders next run`)}>
              Save & approve
            </Button>
          </>
        ) : (
          <>
            <Button disabled={pending} onClick={() => setEditing(true)}>
              Edit & approve
            </Button>
            <Button variant="primary" disabled={pending} onClick={() => act(() => approveScript(topic.id), "Approved — rendering starts in a moment")}>
              Approve
            </Button>
          </>
        )}
      </DialogFooter>
    </div>
  );
}

function RowGroup({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
