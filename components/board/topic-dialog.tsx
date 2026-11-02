"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Field, Input, PillRadio, Select, Tabs, TabsList, TabsTrigger, Textarea } from "@/components/ui/form";
import { Tag } from "@/components/ui/table";
import { archiveTopic, requestTopicRun, createTopics, retryTopic, updateTopic } from "@/lib/actions";
import { createClient } from "@/lib/supabase/client";
import type { MediaFile, MediaUsage, Project, Theme, TopicBoardRow, TopicPriority } from "@/lib/supabase/types";
import { columnFor, cardMeta } from "./columns";
import { MediaPicker } from "./media-picker";
import { ScriptReview } from "./script-review";
import { Discussion } from "./discussion";
import { PublishReel } from "./publish-reel";
import { PublishedReel } from "./published-reel";
import { Loader2, Play } from "lucide-react";
import { RunProgress, type RunPhaseKind } from "./run-progress";

const EDITABLE = new Set(["pending", "approved", "expired", "failed", "needs_discussion", "script_ready", "rendered", "scheduled"]);

function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function TopicDialog({
  open,
  onClose,
  project,
  themes,
  media,
  topic,
  onBulk,
}: {
  open: boolean;
  onClose: () => void;
  project: Project;
  themes: Theme[];
  media: MediaFile[];
  topic: TopicBoardRow | null;
  onBulk: () => void;
}) {
  const [pending, start] = useTransition();
  const [title, setTitle] = useState("");
  const [desc, setDesc] = useState("");
  const [when, setWhen] = useState("");
  const [priority, setPriority] = useState<TopicPriority>("normal");
  const [themeId, setThemeId] = useState("");
  const [refMode, setRefMode] = useState<"link" | "upload">("link");
  const [refUrl, setRefUrl] = useState("");
  const [files, setFiles] = useState<MediaFile[]>([]);
  const [usage, setUsage] = useState<MediaUsage>("auto");
  const [autoUpload, setAutoUpload] = useState<"" | "on" | "off">("");
  const [runPhase, setRunPhase] = useState<RunPhaseKind>("idle"); // from RunProgress: queued / running disables "now" buttons
  const runBusy = runPhase === "queued" || runPhase === "running";

  // load the form from the selected topic (or reset for Add)
  useEffect(() => {
    if (!open) return;
    setTitle(topic?.title ?? "");
    setDesc(topic?.description ?? "");
    setWhen(toLocalInput(topic?.publish_at ?? null));
    setPriority(topic?.priority ?? "normal");
    setThemeId(topic?.theme_id ?? "");
    setRefUrl("");
    setRefMode("link");
    setUsage(topic?.media_usage ?? "auto");
    setAutoUpload(topic?.auto_upload === null || topic?.auto_upload === undefined ? "" : topic.auto_upload ? "on" : "off");
    setFiles([]);
    if (topic) {
      createClient()
        .from("topic_media")
        .select("position, media_files(*)")
        .eq("topic_id", topic.id)
        .order("position")
        .then(({ data }) => setFiles((data ?? []).map((r) => r.media_files as unknown as MediaFile).filter(Boolean)));
    }
  }, [open, topic]);

  const col = topic ? columnFor(topic.status) : null;
  const meta = topic ? cardMeta(topic) : null;
  const editable = !topic || EDITABLE.has(topic.status);
  const defaultTheme = themes.find((t) => t.id === project.default_theme_id)?.name ?? "Bold Type";

  function submit() {
    const input = {
      title,
      description: desc,
      publish_at: when ? new Date(when).toISOString() : null,
      priority,
      theme_id: themeId || null,
      media_usage: usage,
      auto_upload: autoUpload === "" ? null : autoUpload === "on",
      reference_url: refMode === "link" ? refUrl : null,
      media_ids: files.map((f) => f.id),
    };
    start(async () => {
      const r = topic ? await updateTopic(topic.id, input) : await createTopics(project.id, [input]);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      toast.success(topic ? "Topic updated" : "Topic added — the agent starts the script in a moment");
      onClose();
    });
  }

  function act(fn: () => Promise<{ ok: boolean; error?: string }>, done: string) {
    start(async () => {
      const r = await fn();
      if (!r.ok) toast.error(r.error ?? "Failed");
      else {
        toast.success(done);
        onClose();
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={topic ? (topic.status === "script_ready" ? `Script review · ${topic.title}` : topic.status === "needs_discussion" ? `Needs discussion · ${topic.title}` : topic.title) : "Add topic"}
        width={topic?.status === "script_ready" || topic?.status === "published" || topic?.status === "expired" ? "max-w-[960px]" : "max-w-[720px]"}
        subtitle={
          topic && col && meta ? (
            <span className="flex items-center gap-2">
              <Tag tone={col.tone}>{col.name}</Tag>
              <span>{meta.meta}</span>
              <span className="text-faint">· {col.next}</span>
            </span>
          ) : (
            "One idea = one Reel. Claude starts the script within a minute of adding it."
          )
        }
      >
        {topic?.status === "script_ready" && topic.script ? (
          <ScriptReview topic={topic} project={project} onClose={onClose} />
        ) : topic?.status === "needs_discussion" ? (
          <Discussion topic={topic} onClose={onClose} />
        ) : topic && ["rendered", "scheduled", "publishing"].includes(topic.status) ? (
          <PublishReel topic={topic} project={project} onClose={onClose} />
        ) : topic && ["published", "expired"].includes(topic.status) ? (
          <PublishedReel topic={topic} project={project} />
        ) : (
          <>
        {!topic ? (
          <Tabs value="single" onValueChange={(v) => v === "bulk" && onBulk()} className="mb-4">
            <TabsList>
              <TabsTrigger value="single">Single topic</TabsTrigger>
              <TabsTrigger value="bulk">Bulk add</TabsTrigger>
            </TabsList>
          </Tabs>
        ) : null}

        {topic ? <RunProgress topicId={topic.id} active onPhase={setRunPhase} /> : null}

        {topic?.status === "failed" ? (
          <div className="mb-4 rounded-card border border-[#ffccc7] bg-[#fff2f0] px-4 py-3 text-sm">
            <div className="font-medium text-danger-text">Failed</div>
            <div className="mt-0.5 text-ink">{topic.status_reason ?? "No reason recorded"}</div>
            <div className="mt-2 flex gap-2">
              <Button size="sm" variant="primary" disabled={pending} onClick={() => act(() => retryTopic(topic.id), "Retry queued — resumes at the failed step in a moment")}>
                {pending ? "Working…" : "Retry"}
              </Button>
              <Button size="sm" variant="danger" disabled={pending} onClick={() => act(() => archiveTopic(topic.id), "Topic archived")}>
                {pending ? "Working…" : "Archive"}
              </Button>
            </div>
          </div>
        ) : null}

        {topic && ["rendering", "approved"].includes(topic.status) ? (
          <div className="mb-4 rounded-card border border-line bg-[#fafafa] px-4 py-3 text-sm text-muted">
            {topic.status === "approved" ? "Approved — rendering starts in a moment; " : "Rendering on the Mac; "}
            {topic.video_url ? (
              <a href={topic.video_url} target="_blank" rel="noreferrer">
                open the rendered video ↗
              </a>
            ) : topic.script ? (
              <details className="mt-1">
                <summary className="cursor-pointer text-ink">Show script v{topic.script_version}</summary>
                <pre className="mt-2 whitespace-pre-wrap rounded-md border border-line bg-card p-3 font-mono text-xs text-ink">{JSON.stringify(topic.script, null, 2)}</pre>
              </details>
            ) : (
              "the topic fields below can still be edited."
            )}
          </div>
        ) : null}

        <div className="flex flex-col gap-4">
          <Field label="Topic title" htmlFor="t-title">
            <Input id="t-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. How to brief a designer in 5 lines" disabled={!editable} />
          </Field>
          <Field label="Description" optional hint="Claude reads this with your rules and knowledge files when writing the script." htmlFor="t-desc">
            <Textarea id="t-desc" rows={4} value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="What should the Reel cover? Key points, offer to mention, tone." disabled={!editable} />
          </Field>
          <fieldset disabled={!editable} className="contents">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Publish on" optional hint={`Blank = next free slot (${project.posting_times?.[0] ?? "18:00"} ${project.timezone === "Asia/Kolkata" ? "IST" : ""})`} htmlFor="t-when">
              <Input id="t-when" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} disabled={!editable} />
            </Field>
            <Field label="Priority">
              <PillRadio
                label="Priority"
                value={priority}
                onChange={setPriority}
                options={[
                  { value: "low", label: "Low" },
                  { value: "normal", label: "Normal" },
                  { value: "high", label: "High" },
                ]}
              />
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label={
                <span className="flex items-center justify-between">
                  Reel theme
                  <Link href="/themes" className="text-xs font-normal">
                    Manage themes
                  </Link>
                </span>
              }
              hint="Themes are shared across all projects."
            >
              <Select value={themeId} onChange={(e) => setThemeId(e.target.value)} disabled={!editable}>
                <option value="">Project default · {defaultTheme}</option>
                {themes.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Auto-upload" hint={`Project default: ${project.auto_upload ? "on" : "off"}`}>
              <Select value={autoUpload} onChange={(e) => setAutoUpload(e.target.value as "" | "on" | "off")} disabled={!editable}>
                <option value="">Project default</option>
                <option value="on">On — publish at the time above</option>
                <option value="off">Off — wait for me</option>
              </Select>
            </Field>
          </div>

          {!topic ? (
            <div className="flex flex-col gap-2 rounded-card border border-line p-4">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium">
                  Reference video <span className="font-normal text-muted">(optional)</span>
                </span>
                <Tabs value={refMode} onValueChange={(v) => setRefMode(v as "link" | "upload")}>
                  <TabsList>
                    <TabsTrigger value="link" className="h-7 px-2.5 text-xs">
                      Link
                    </TabsTrigger>
                    <TabsTrigger value="upload" className="h-7 px-2.5 text-xs">
                      Upload
                    </TabsTrigger>
                  </TabsList>
                </Tabs>
              </div>
              {refMode === "link" ? (
                <Input type="url" value={refUrl} onChange={(e) => setRefUrl(e.target.value)} placeholder="Paste an Instagram Reel, YouTube Short or TikTok link" />
              ) : (
                <div className="rounded-card border border-dashed border-line-strong px-4 py-3 text-center text-xs text-muted">Upload a reference clip from the Themes page (theme from video). Here, paste a link.</div>
              )}
              <span className="text-xs text-muted">Claude copies the pacing, structure and style of the reference. The words and visuals stay yours.</span>
            </div>
          ) : null}

          <MediaPicker projectId={project.id} slug={project.slug} library={media} selected={files} onChange={setFiles} usage={usage} onUsage={setUsage} />
          </fieldset>
        </div>

        <DialogFooter>
          {topic && topic.status !== "failed" && editable ? (
            <Button variant="danger" className="mr-auto" disabled={pending} onClick={() => act(() => archiveTopic(topic.id), "Topic archived")}>
              Archive
            </Button>
          ) : null}
          {topic && ["pending", "approved", "failed"].includes(topic.status) ? (
            <Button
              variant="primary"
              disabled={pending || runBusy}
              title={runBusy ? "A run for this topic is in progress" : "Starts a run on this Mac for this topic only"}
              onClick={() =>
                start(async () => {
                  const r = await requestTopicRun(topic.id);
                  if (!r.ok) return void toast.error(r.error);
                  setRunPhase("queued"); // RunProgress confirms via realtime a moment later
                  toast.success(r.data?.started ? `Run started on this Mac — it will ${r.data.action}` : `Queued — the next tick will ${r.data?.action}`);
                })
              }
            >
              {runBusy || pending ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
              {runBusy ? (runPhase === "queued" ? "Queued…" : topic.status === "pending" ? "Writing script…" : "Rendering…") : topic.status === "pending" ? "Write script now" : "Render now"}
            </Button>
          ) : null}
          <Button onClick={onClose}>Cancel</Button>
          {editable ? (
            <Button variant="primary" disabled={pending || !title.trim()} onClick={submit}>
              {pending ? "Saving…" : topic ? "Save changes" : "Add topic"}
            </Button>
          ) : null}
        </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
