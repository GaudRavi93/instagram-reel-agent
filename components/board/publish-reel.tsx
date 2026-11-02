"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { archiveTopic, rerenderReel, scheduleReel, unscheduleReel } from "@/lib/actions";
import type { Project, TopicBoardRow } from "@/lib/supabase/types";
import { fmtWhen } from "@/components/board/columns";
import { CommentAutomationCard } from "@/components/board/comment-automation";
import { ReelPhone } from "@/components/board/reel-phone";

/**
 * B2f — the rendered-Reel checkpoint: preview the video, then Publish now / Schedule / next free slot /
 * Unschedule / Discard. Shows the missed_slot reason when the cycle skipped a post (R10).
 */
export function PublishReel({ topic, project, onClose }: { topic: TopicBoardRow; project: Project; onClose: () => void }) {
  const [pending, start] = useTransition();
  const [when, setWhen] = useState(toLocalInput(topic.publish_at));
  const missed = topic.status === "rendered" && topic.status_reason === "missed_slot";
  const failed = topic.status_reason?.startsWith("publish failed");
  const inFlight = topic.status === "publishing";
  const autoOn = topic.auto_upload_effective;

  function act(fn: () => Promise<{ ok: boolean; error?: string; data?: { publish_at?: string; started?: boolean } }>, done: (d?: { publish_at?: string; started?: boolean }) => string) {
    start(async () => {
      const r = await fn();
      if (!r.ok) toast.error(r.error ?? "Failed");
      else {
        toast.success(done(r.data));
        onClose();
      }
    });
  }

  return (
    <div className="flex flex-col gap-4">
      {missed ? (
        <div className="rounded-card border border-[#ffd591] bg-[#fff7e6] px-4 py-3 text-sm">
          <div className="font-medium text-[#d46b08]">Publish slot missed</div>
          <div className="mt-0.5 text-ink">It was due {fmtWhen(topic.publish_at, "")} but the Mac was off for more than 3 hours. Pick a new time below.</div>
        </div>
      ) : null}
      {failed ? (
        <div className="rounded-card border border-[#ffccc7] bg-[#fff2f0] px-4 py-3 text-sm">
          <div className="font-medium text-danger-text">Last attempt failed</div>
          <div className="mt-0.5 text-ink">{topic.status_reason}</div>
          <div className="mt-1 text-xs text-muted">{topic.ig_container_id ? "The upload container exists — the next run resumes it, nothing is posted twice." : "The next run retries from the start."}</div>
        </div>
      ) : null}

      <div className="grid gap-5 md:grid-cols-[260px_1fr]">
        <ReelPhone topic={topic} project={project} />
        <div className="flex flex-col gap-3 text-sm">
          <div className="rounded-card border border-line bg-[#fafafa] px-4 py-3">
            <div className="flex items-center justify-between">
              <span className="text-muted">Status</span>
              <span className="font-medium capitalize">{topic.status}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted">{topic.status === "scheduled" || inFlight ? "Posts at" : "Suggested time"}</span>
              <span className="font-medium">{topic.publish_at ? fmtWhen(topic.publish_at, "") : "Next free slot"}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted">Duration</span>
              <span className="font-medium">{topic.duration_s ? `${Math.round(topic.duration_s)} s` : "—"}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted">Auto-upload</span>
              <span className="font-medium">{autoOn ? "On" : "Off — waits for you"}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted">Account</span>
              <span className="font-medium">{project.ig_username ? `@${project.ig_username}` : "Not connected"}</span>
            </div>
          </div>

          {topic.script ? (
            <details className="rounded-card border border-line px-4 py-2">
              <summary className="cursor-pointer text-ink">Caption</summary>
              <pre className="mt-2 whitespace-pre-wrap font-sans text-xs text-ink">{topic.caption_final ?? `${topic.script.caption}\n\n${(topic.script.hashtags ?? []).map((h: string) => (h.startsWith("#") ? h : `#${h}`)).join(" ")}`}</pre>
            </details>
          ) : null}

          {!project.ig_user_id ? <div className="rounded-md bg-[#fff7e6] px-3 py-2 text-xs text-[#d46b08]">Connect Instagram in Settings first — scheduling works, but nothing is posted until then.</div> : null}

          <CommentAutomationCard topicId={topic.id} value={topic.comment_automation} connected={!!project.ig_user_id} />

          {inFlight ? (
            <p className="text-muted">Publishing is in progress on the Mac. This closes itself when Instagram confirms the post.</p>
          ) : (
            <>
              <Field label="Schedule for" hint="Your local time. Leave as is and use “Next free slot” to let the default posting time decide.">
                <Input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
              </Field>
              <div className="flex flex-wrap gap-2">
                <Button variant="primary" disabled={pending || !topic.video_url} onClick={() => act(() => scheduleReel(topic.id, "now"), (d) => (d?.started ? "Publishing now — the run started on this Mac" : "Publishing at the next hourly tick"))}>
                  Publish now
                </Button>
                <Button disabled={pending || !when} onClick={() => act(() => scheduleReel(topic.id, new Date(when).toISOString()), (d) => `Scheduled for ${fmtWhen(d?.publish_at ?? null, "")}`)}>
                  Schedule
                </Button>
                <Button disabled={pending} onClick={() => act(() => scheduleReel(topic.id, null), (d) => `Scheduled for the next free slot — ${fmtWhen(d?.publish_at ?? null, "")}`)}>
                  Next free slot
                </Button>
                {topic.status === "scheduled" ? (
                  <Button disabled={pending} onClick={() => act(() => unscheduleReel(topic.id), () => "Unscheduled — back to Rendered")}>
                    Unschedule
                  </Button>
                ) : null}
                <Button disabled={pending} title="Render again with the current script, theme, media and brand colours" onClick={() => confirm("Re-render this Reel? The current video is replaced when the new render finishes.") && act(() => rerenderReel(topic.id), (d) => (d?.started ? "Re-rendering now (2–6 min) — the card is back in Approved until then" : "Re-render queued for the next run"))}>
                  Re-render
                </Button>
                <Button variant="danger" disabled={pending} onClick={() => confirm("Discard this Reel? The topic is archived; the video stays in the Reels list until cleanup.") && act(() => archiveTopic(topic.id), () => "Topic archived")}>
                  Discard
                </Button>
              </div>
              <p className="text-xs text-faint">Posts go out at their time (the watcher starts the publish within seconds; the 5-minute tick is the fallback). A post that is more than 3 h late comes back here as “slot missed”.</p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function toLocalInput(iso: string | null): string {
  const d = iso ? new Date(iso) : new Date(Date.now() + 3_600_000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
