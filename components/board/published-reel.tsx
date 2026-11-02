"use client";

import { useEffect, useState, useTransition } from "react";
import { EyeOff, Eye, MessageSquare, Reply } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Tag } from "@/components/ui/table";
import { commentAction, fetchLiveInstagram, type LiveInsights } from "@/lib/actions";
import { fmtNum, windowDay } from "@/lib/analytics";
import { createClient, subscribeLive } from "@/lib/supabase/client";
import type { PostComment, PostInsight, Project, TopicBoardRow } from "@/lib/supabase/types";
import { CommentAutomationCard } from "@/components/board/comment-automation";
import { ReelPhone } from "@/components/board/reel-phone";

/** B2g — the published-Reel popup: permalink, latest insights, views over the window, comments with reply / hide. */
export function PublishedReel({ topic, project }: { topic: TopicBoardRow; project: Project }) {
  const [snaps, setSnaps] = useState<PostInsight[] | null>(null);
  const [comments, setComments] = useState<PostComment[]>([]);
  const [reload, setReload] = useState(0);
  const [live, setLive] = useState<LiveInsights | null>(null);
  const [liveState, setLiveState] = useState<"loading" | "ok" | "error" | "off">(topic.ig_media_id ? "loading" : "off");
  const [liveError, setLiveError] = useState<string | null>(null);

  // live numbers + comments straight from Instagram every time the popup opens (stored snapshots stay the history)
  useEffect(() => {
    if (!topic.ig_media_id) return;
    let alive = true;
    setLiveState("loading");
    fetchLiveInstagram(topic.id).then((r) => {
      if (!alive) return;
      if (r.ok && r.data) {
        setLive(r.data);
        setLiveState("ok");
        if (r.data.comments_fetched) setReload((n) => n + 1);
      } else {
        setLiveError(r.ok ? null : r.error);
        setLiveState("error");
      }
    });
    return () => {
      alive = false;
    };
  }, [topic.id, topic.ig_media_id]);

  useEffect(() => {
    const sb = createClient();
    let alive = true;
    Promise.all([sb.from("post_insights").select("*").eq("topic_id", topic.id).order("captured_at"), sb.from("post_comments").select("*").eq("topic_id", topic.id).order("commented_at", { ascending: false })]).then(([s, c]) => {
      if (!alive) return;
      setSnaps(((s.data ?? []) as PostInsight[]).map((x) => ({ ...x, avg_watch_time_s: x.avg_watch_time_s === null ? null : Number(x.avg_watch_time_s) })));
      setComments((c.data ?? []) as PostComment[]);
    });
    return () => {
      alive = false;
    };
  }, [topic.id, reload]);

  // live: a reply / DM / hide recorded by the agent (webhook or cycle) refreshes the comment list at once
  useEffect(() => subscribeLive(`comments-${topic.id}`, (ch) => ch.on("postgres_changes", { event: "*", schema: "public", table: "post_comments", filter: `topic_id=eq.${topic.id}` }, () => setReload((n) => n + 1))), [topic.id]);

  const stored = snaps?.at(-1) ?? null;
  const latest = live ?? stored;
  const day = topic.published_at ? windowDay(topic.published_at) : 0;
  const expired = topic.status === "expired" || !!topic.video_deleted_at;

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-card border border-line bg-[#fafafa] px-4 py-3 text-sm">
        <div className="flex flex-wrap items-center gap-3">
          <Tag tone={expired ? "gray" : "green"}>{expired ? "Expired" : "Published"}</Tag>
          <span className="text-muted">
            {topic.published_at ? new Date(topic.published_at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : ""} · day {Math.min(day, 7)} of 7
            {expired ? " · video deleted, stats kept" : ""}
          </span>
          {topic.permalink ? (
            <a href={topic.permalink} target="_blank" rel="noreferrer" className="ml-auto">
              Open on Instagram ↗
            </a>
          ) : null}
        </div>
      </div>

      <div className="grid gap-5 md:grid-cols-[260px_1fr]">
        <ReelPhone topic={topic} project={project} likes={latest?.likes} comments={latest?.comments ?? comments.length} expired={expired} />

        <div className="flex flex-col gap-3">
          {snaps === null || (liveState === "loading" && !stored) ? (
            <p className="text-sm text-muted">{liveState === "loading" ? "Fetching live numbers from Instagram…" : "Loading insights…"}</p>
          ) : !latest ? (
            <div className="rounded-card border border-dashed border-line-strong px-4 py-6 text-center text-sm text-muted">{liveState === "error" ? `Live fetch failed: ${liveError}. ` : ""}First stored insights arrive 24 h after publishing{topic.published_at ? ` (${new Date(new Date(topic.published_at).getTime() + 86_400_000).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })})` : ""}.</div>
          ) : (
            <>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                {(
                  [
                    ["Views", latest.views],
                    ["Reach", latest.reach],
                    ["Likes", latest.likes],
                    ["Comments", latest.comments],
                    ["Shares", latest.shares],
                    ["Saves", latest.saves],
                    ["Interactions", latest.total_interactions],
                    ["Avg watch", latest.avg_watch_time_s != null ? `${latest.avg_watch_time_s} s` : null],
                  ] as [string, number | string | null][]
                ).map(([k, v]) => (
                  <div key={k} className="rounded-card border border-line bg-card px-3 py-2">
                    <div className="text-[11px] text-muted">{k}</div>
                    <div className="text-base font-semibold">{typeof v === "string" ? v : fmtNum(v)}</div>
                  </div>
                ))}
              </div>
              <Sparkline snaps={snaps} />
              <div className="flex flex-wrap items-center gap-2 text-xs text-faint">
                {liveState === "ok" ? (
                  <Tag tone="green">Live · just now</Tag>
                ) : liveState === "loading" ? (
                  <Tag>Refreshing from Instagram…</Tag>
                ) : liveState === "error" ? (
                  <span title={liveError ?? undefined}>
                    <Tag tone="orange">Live fetch failed — showing stored snapshot</Tag>
                  </span>
                ) : null}
                <span>
                  {stored ? `Stored snapshot ${new Date(stored.captured_at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} · ${snaps.length} snapshot${snaps.length === 1 ? "" : "s"}` : "No stored snapshot yet — the first one is saved 24 h after publishing"}
                </span>
              </div>
            </>
          )}
        </div>
      </div>

      <CommentAutomationCard topicId={topic.id} value={topic.comment_automation} connected={!!topic.ig_media_id} />

      <div className="rounded-card border border-line">
        <div className="flex items-center gap-2 border-b border-line px-4 py-2 text-sm font-medium">
          <MessageSquare size={14} /> Comments <span className="text-xs text-muted">{comments.length}</span>
        </div>
        {!comments.length ? (
          <p className="px-4 py-4 text-sm text-muted">{liveState === "loading" ? "Checking Instagram for comments…" : liveState === "ok" ? "No comments on this Reel yet." : "No comments stored yet — Instagram could not be reached just now; new comments arrive live via webhook and on each cycle."}</p>
        ) : (
          <ul className="divide-y divide-line">
            {comments.map((c) => (
              <CommentRow key={c.id} c={c} onChanged={() => setReload((n) => n + 1)} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/** Turns Meta's raw error into the one line the operator can act on. */
function friendlyAutoError(err: string): string {
  if (/reconnect Instagram/.test(err)) return err;
  if (/\/messages\b.*(OAuthException|code":1\b|Page Access Token)/s.test(err) || /must be called with a Page Access Token|pages_messaging|#230/.test(err)) {
    return "Instagram refused the DM — the connection is missing the messaging permission. Reconnect Instagram in Settings → Instagram, then this comment is retried on the next cycle.";
  }
  return err.length > 220 ? `${err.slice(0, 220)}…` : err;
}

function CommentRow({ c, onChanged }: { c: PostComment; onChanged: () => void }) {
  const [reply, setReply] = useState("");
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const act = (action: "reply" | "hide" | "unhide", text?: string) =>
    start(async () => {
      const r = await commentAction(c.id, action, text);
      if (!r.ok) toast.error(r.error);
      else {
        toast.success(action === "reply" ? "Reply posted" : action === "hide" ? "Comment hidden" : "Comment shown again");
        setOpen(false);
        setReply("");
        onChanged();
      }
    });
  return (
    <li className={`px-4 py-3 text-sm ${c.hidden ? "opacity-60" : ""}`}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <span className="font-medium">@{c.username ?? "unknown"}</span>
          <span className="ml-2 text-xs text-muted">{c.commented_at ? new Date(c.commented_at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : ""}</span>
          {c.hidden ? <Tag tone="gray" className="ml-2">Hidden</Tag> : null}
          {c.replied ? <Tag tone="green" className="ml-2">{c.auto_action === "reply" ? "Auto-replied" : "Replied"}</Tag> : null}
          {c.dm_status === "sent" ? <Tag tone="blue" className="ml-2">DM sent</Tag> : c.dm_status === "follow_pending" ? <Tag tone="orange" className="ml-2">Asked to follow</Tag> : c.dm_status === "follow_reminded" ? <Tag tone="orange" className="ml-2">Reminded to follow</Tag> : null}
          {c.auto_action === "failed" ? <Tag tone="red" className="ml-2">Auto-reply failed · retries next cycle</Tag> : null}
          <div className="mt-0.5 whitespace-pre-wrap">{c.text}</div>
          {c.auto_action === "failed" && c.auto_error ? <div className="mt-1 rounded-md bg-[#fff1f0] px-2 py-1 text-xs text-[#cf1322]">{friendlyAutoError(c.auto_error)}</div> : null}
          {c.reply_text ? <div className="mt-1 rounded-md bg-[#f6f8ff] px-2 py-1 text-xs">You: {c.reply_text}</div> : null}
        </div>
        <div className="flex shrink-0 gap-1">
          <Button size="sm" variant={open ? "primary" : "default"} aria-expanded={open} disabled={pending} onClick={() => setOpen((o) => !o)} title="Reply">
            <Reply size={14} />
          </Button>
          <Button size="sm" disabled={pending} onClick={() => act(c.hidden ? "unhide" : "hide")} title={c.hidden ? "Show" : "Hide"}>
            {c.hidden ? <Eye size={14} /> : <EyeOff size={14} />}
          </Button>
        </div>
      </div>
      {open ? (
        <div className="mt-2 flex gap-2">
          <input value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Write a reply…" className="h-9 flex-1 rounded-md border border-line bg-card px-3 text-sm" />
          <Button variant="primary" size="sm" disabled={pending || !reply.trim()} onClick={() => act("reply", reply)}>
            Send
          </Button>
        </div>
      ) : null}
    </li>
  );
}

/** Views over the snapshots — thin single-series line, rounded ends, no legend (one series). */
function Sparkline({ snaps }: { snaps: PostInsight[] }) {
  const pts = snaps.map((s) => s.views ?? 0);
  if (pts.length < 2) return null;
  const W = 320;
  const H = 56;
  const max = Math.max(1, ...pts);
  const x = (i: number) => 4 + (i / (pts.length - 1)) * (W - 8);
  const y = (v: number) => H - 4 - (v / max) * (H - 8);
  const d = pts.map((v, i) => `${i ? "L" : "M"}${x(i)},${y(v)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-14 w-full max-w-[320px]" role="img" aria-label="views per snapshot">
      <path d={d} fill="none" stroke="var(--color-primary, #2f6fed)" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      {pts.map((v, i) => (
        <circle key={i} cx={x(i)} cy={y(v)} r={3.5} fill="var(--color-primary, #2f6fed)" stroke="white" strokeWidth={2}>
          <title>{`${new Date(snaps[i].captured_at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}: ${fmtNum(v)} views`}</title>
        </circle>
      ))}
    </svg>
  );
}
