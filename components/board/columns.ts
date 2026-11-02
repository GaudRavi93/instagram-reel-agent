import type { TopicBoardRow, TopicStatus } from "@/lib/supabase/types";

export type Tone = "gray" | "red" | "orange" | "cyan" | "blue" | "purple" | "geek" | "green" | "pink";

export interface Column {
  key: string;
  name: string;
  statuses: TopicStatus[];
  dot: string;
  tone: Tone;
  next: string;
}

/** Board columns as designed (publishing shares the Scheduled column). */
export const COLUMNS: Column[] = [
  { key: "pending", name: "Pending", statuses: ["pending"], dot: "#bfbfbf", tone: "gray", next: "Script written in the next agent cycle" },
  { key: "discuss", name: "Needs discussion", statuses: ["needs_discussion"], dot: "#eb2f96", tone: "pink", next: "Waiting for your answer" },
  { key: "script", name: "Script ready", statuses: ["script_ready"], dot: "#fa8c16", tone: "orange", next: "Waiting for your review" },
  { key: "approved", name: "Approved", statuses: ["approved"], dot: "#13c2c2", tone: "cyan", next: "Rendered in the next agent cycle" },
  { key: "rendering", name: "Rendering", statuses: ["rendering"], dot: "#1677ff", tone: "blue", next: "Render in progress" },
  { key: "rendered", name: "Rendered", statuses: ["rendered"], dot: "#722ed1", tone: "purple", next: "Publish or schedule" },
  { key: "scheduled", name: "Scheduled", statuses: ["scheduled", "publishing"], dot: "#2f54eb", tone: "geek", next: "Published at its time" },
  { key: "published", name: "Published", statuses: ["published"], dot: "#52c41a", tone: "green", next: "Insights fetched daily for 7 days" },
  { key: "expired", name: "Expired", statuses: ["expired"], dot: "#8c8c8c", tone: "gray", next: "Video deleted; insights kept" },
  { key: "failed", name: "Failed", statuses: ["failed"], dot: "#ff4d4f", tone: "red", next: "Retry or archive" },
];

export function columnFor(status: TopicStatus): Column {
  return COLUMNS.find((c) => c.statuses.includes(status)) ?? COLUMNS[0];
}

export function fmtWhen(iso: string | null | undefined, prefix = "Publish "): string {
  if (!iso) return "Next free slot";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Next free slot";
  return prefix + d.toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function relTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.round(diff / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

export function priorityTag(p: TopicBoardRow["priority"]): { text: string; tone: Tone } | null {
  if (p === "high") return { text: "High", tone: "red" };
  if (p === "low") return { text: "Low", tone: "gray" };
  return null;
}

/** meta line + tag per card, per the canvas examples */
export function cardMeta(t: TopicBoardRow): { meta: string; tag?: { text: string; tone: Tone }; metaTone?: "danger" } {
  const scenes = t.script?.scenes ?? [];
  const seconds = Math.round(scenes.reduce((a, s) => a + (s.seconds ?? 0), 0));
  switch (t.status) {
    case "pending":
      return { meta: t.status_reason ? `Rejected once: “${t.status_reason}”` : fmtWhen(t.publish_at), tag: priorityTag(t.priority) ?? undefined };
    case "needs_discussion":
      return { meta: `Asked while drafting · ${relTime(t.updated_at)}`, tag: { text: t.open_questions > 1 ? `${t.open_questions} questions` : "Question", tone: "blue" } };
    case "script_ready":
      return { meta: `v${t.script_version} · ${seconds} s · ${scenes.length} scenes`, tag: { text: "Needs review", tone: "orange" } };
    case "approved":
      return { meta: t.approved_at ? `Approved ${relTime(t.approved_at)}` : "Queued for next render" };
    case "rendering":
      return { meta: "Rendering · HyperFrames" };
    case "rendered":
      return { meta: `${Math.round(t.duration_s ?? 0)} s · waiting for you`, tag: { text: t.status_reason === "missed_slot" ? "Missed slot" : "Action needed", tone: "purple" } };
    case "scheduled":
      return { meta: fmtWhen(t.publish_at, "") };
    case "publishing":
      return { meta: "Publishing…", tag: { text: "Instagram", tone: "geek" } };
    case "published": {
      const day = t.published_at ? Math.min(7, Math.max(1, Math.ceil((Date.now() - new Date(t.published_at).getTime()) / 86_400_000))) : 1;
      return { meta: `Day ${day} of 7${t.views !== null ? ` · ${Intl.NumberFormat("en", { notation: "compact" }).format(t.views)} views` : " · first insights in 24 h"}` };
    }
    case "expired":
      return { meta: `Video deleted${t.video_deleted_at ? " " + new Date(t.video_deleted_at).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : ""}${t.views !== null ? ` · ${Intl.NumberFormat("en", { notation: "compact" }).format(t.views)} views` : ""}` };
    case "failed":
      return { meta: t.status_reason ?? "Failed", metaTone: "danger" };
    default:
      return { meta: "" };
  }
}

/** Live activity shown on every card (G1c): what the agent is doing with it right now, or why it waits. */
export interface ActivityContext {
  /** the running cycle's last log lines (empty when no cycle runs) */
  runLog: string | null;
  /** topic ids with an open "now" request */
  queued: Set<string>;
  /** a project-wide run request is open (Run now / watcher) */
  cycleQueued: boolean;
}
export type Activity = { label: string; color: string; pulse?: boolean } | null;

export function cardActivity(t: TopicBoardRow, ctx: ActivityContext): Activity {
  const running = ctx.runLog !== null;
  const mentioned = running && !!ctx.runLog && ctx.runLog.toLowerCase().includes(t.title.slice(0, 24).toLowerCase());
  switch (t.status) {
    case "rendering":
      return { label: "Rendering…", color: "#1677ff", pulse: true };
    case "publishing":
      return { label: "Publishing to Instagram…", color: "#1677ff", pulse: true };
    case "pending":
    case "approved": {
      const verb = t.status === "pending" ? "Writing script…" : "Rendering next…";
      if (ctx.queued.has(t.id)) return { label: running ? verb : "Queued · starting…", color: "#faad14", pulse: true };
      if (mentioned) return { label: verb, color: "#1677ff", pulse: true };
      if (running) return { label: "Cycle running · waiting its turn", color: "#1677ff", pulse: true };
      if (ctx.cycleQueued) return { label: "Queued · starting…", color: "#faad14", pulse: true };
      return { label: "Idle · picked up by the next run", color: "#bfbfbf" };
    }
    case "script_ready":
    case "needs_discussion":
    case "rendered":
      return { label: "Waiting for you", color: "#fa8c16" };
    case "scheduled":
      return t.publish_at && new Date(t.publish_at).getTime() <= Date.now() ? { label: running ? "Publishing…" : "Due · starting…", color: "#1677ff", pulse: true } : { label: "Idle · publishes on time", color: "#bfbfbf" };
    case "published":
      return { label: "Live on Instagram", color: "#52c41a" };
    case "failed":
      return { label: "Stopped", color: "#ff4d4f" };
    default:
      return null;
  }
}
