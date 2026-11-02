"use client";

import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/form";
import { Tag } from "@/components/ui/table";
import { answerQuestion } from "@/lib/actions";
import { createClient } from "@/lib/supabase/client";
import type { TopicBoardRow } from "@/lib/supabase/types";
import { relTime } from "./columns";

interface Msg {
  id: number;
  author: "claude" | "operator";
  text: string;
  resolved: boolean;
  created_at: string;
}

/** B2d — Needs discussion: Claude's question (with options if it gave any), the thread so far, and your answer. */
export function Discussion({ topic, onClose }: { topic: TopicBoardRow; onClose: () => void }) {
  const [pending, start] = useTransition();
  const [thread, setThread] = useState<Msg[]>([]);
  const [answer, setAnswer] = useState("");

  useEffect(() => {
    createClient()
      .from("topic_discussion")
      .select("id,author,text,resolved,created_at")
      .eq("topic_id", topic.id)
      .is("scene_index", null)
      .order("created_at")
      .then(({ data }) => setThread((data ?? []) as Msg[]));
  }, [topic]);

  const open = [...thread].reverse().find((m) => m.author === "claude" && !m.resolved);
  const options = open ? parseOptions(open.text) : [];
  const isConflict = /rule|never|forbid|conflict/i.test(open?.text ?? "");

  function submit() {
    start(async () => {
      const r = await answerQuestion(topic.id, answer);
      if (!r.ok) toast.error(r.error ?? "Failed");
      else {
        toast.success("Answered — Claude continues in a moment");
        onClose();
      }
    });
  }

  return (
    <div className="flex flex-col gap-4">
      {open ? (
        <section className={`rounded-card border px-4 py-3 ${isConflict ? "border-[#ffccc7] bg-[#fff2f0]" : "border-[#91caff] bg-[#e6f4ff]"}`}>
          <div className="mb-1 flex items-center gap-2 text-xs text-muted">
            <Tag tone={isConflict ? "red" : "blue"}>{isConflict ? "Conflict" : "Question"}</Tag>
            <span>Asked while drafting · {relTime(open.created_at)}</span>
          </div>
          <p className="whitespace-pre-wrap text-sm">{stripOptions(open.text)}</p>
        </section>
      ) : (
        <p className="text-sm text-muted">No open question — the topic will continue in the next run.</p>
      )}

      {options.length ? (
        <div className="flex flex-col gap-2">
          <span className="text-xs font-medium text-muted">Pick an option or write your own answer</span>
          {options.map((o) => (
            <button key={o} type="button" onClick={() => setAnswer(o)} className={`rounded-card border px-4 py-2.5 text-left text-sm hover:border-primary ${answer === o ? "border-primary bg-primary-soft" : "border-line bg-card"}`}>
              {o}
            </button>
          ))}
        </div>
      ) : null}

      <Textarea rows={3} value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder="Your answer — Claude treats it as a decided fact for this topic" />

      {thread.filter((m) => m.id !== open?.id).length ? (
        <section className="rounded-card border border-line bg-[#fafafa] px-4 py-3 text-xs">
          <div className="mb-1 font-semibold text-muted">Earlier</div>
          {thread
            .filter((m) => m.id !== open?.id)
            .map((m) => (
              <div key={m.id} className="py-0.5">
                <span className="font-medium">{m.author === "operator" ? "You" : "Claude"}:</span> {stripOptions(m.text)}
              </div>
            ))}
        </section>
      ) : null}

      <DialogFooter>
        <Button onClick={onClose}>Later</Button>
        <Button variant="primary" disabled={pending || !answer.trim() || !open} onClick={submit}>
          {pending ? "Sending…" : "Answer & continue"}
        </Button>
      </DialogFooter>
    </div>
  );
}

/** `topic:ask` stores options as numbered lines after the question. */
function parseOptions(text: string): string[] {
  return text
    .split("\n")
    .map((l) => l.match(/^\s*\d+[.)]\s+(.+)$/)?.[1]?.trim() ?? "")
    .filter(Boolean);
}
function stripOptions(text: string): string {
  return text
    .split("\n")
    .filter((l) => !/^\s*\d+[.)]\s+/.test(l))
    .join("\n")
    .trim();
}
