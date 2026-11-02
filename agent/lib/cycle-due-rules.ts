/**
 * G1b — pure rules for the agent cycle interval (no DB, no env) so the dashboard and the agent share them.
 * The launchd job ticks every 5 minutes; a cycle starts when the operator's interval has elapsed since the
 * last cycle, when "Run now" queued a run_requests row, when a scheduled Reel's publish time has passed, or
 * when no cycle has ever run.
 */
export const CYCLE_INTERVALS_MIN = [5, 10, 15, 30, 60] as const;
export const DEFAULT_CYCLE_INTERVAL_MIN = 60;
/** a tick 30 s early still counts (launchd drift) */
const TOLERANCE_MS = 30_000;

export interface DueInput {
  intervalMin: number;
  lastStartedAt: Date | null;
  queuedRequests: number;
  /** scheduled Reels whose publish_at has passed — publishing must not wait for the interval */
  duePublishes: number;
  at: Date;
}
export interface DueResult {
  due: boolean;
  reason: "queued_request" | "publish_due" | "never_ran" | "interval_elapsed" | "too_soon";
  interval_min: number;
  last_run_at: string | null;
  next_at: string | null;
}

export function cycleDue(i: DueInput): DueResult {
  const base = { interval_min: i.intervalMin, last_run_at: i.lastStartedAt?.toISOString() ?? null };
  if (i.queuedRequests > 0) return { due: true, reason: "queued_request", next_at: i.at.toISOString(), ...base };
  if (i.duePublishes > 0) return { due: true, reason: "publish_due", next_at: i.at.toISOString(), ...base };
  if (!i.lastStartedAt) return { due: true, reason: "never_ran", next_at: i.at.toISOString(), ...base };
  const next = new Date(i.lastStartedAt.getTime() + i.intervalMin * 60_000);
  const due = i.at.getTime() + TOLERANCE_MS >= next.getTime();
  return { due, reason: due ? "interval_elapsed" : "too_soon", next_at: next.toISOString(), ...base };
}

export function normalizeInterval(v: unknown): number {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return (CYCLE_INTERVALS_MIN as readonly number[]).includes(n) ? n : DEFAULT_CYCLE_INTERVAL_MIN;
}
