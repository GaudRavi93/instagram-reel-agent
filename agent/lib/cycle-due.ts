/**
 * G1b — should this launchd tick start an agent cycle? The job fires every 5 minutes; a cycle runs when the
 * operator's interval (dashboard → Logs → "Run every", stored in app_settings.cycle_interval_min) has elapsed
 * since the last cycle, when "Run now" queued a run_requests row, or when no cycle has ever run.
 */
import { now } from "./clock.js";
import { supabase } from "./supabase.js";
import { cycleDue, DEFAULT_CYCLE_INTERVAL_MIN, normalizeInterval, type DueResult } from "./cycle-due-rules.js";

export { CYCLE_INTERVALS_MIN, DEFAULT_CYCLE_INTERVAL_MIN, cycleDue, normalizeInterval, type DueInput, type DueResult } from "./cycle-due-rules.js";

/** Interval from app_settings (default 60; also when migration 0008 is not applied yet). */
export async function readCycleInterval(): Promise<number> {
  const sb = supabase();
  if (!sb) return DEFAULT_CYCLE_INTERVAL_MIN;
  const { data } = await sb.from("app_settings").select("value").eq("key", "cycle_interval_min").maybeSingle();
  return normalizeInterval(data?.value);
}

/** `ima run:due --kind hourly` */
export async function isCycleDue(kind: "hourly" | "daily"): Promise<DueResult> {
  if (kind !== "hourly") return { due: true, reason: "interval_elapsed", interval_min: 0, last_run_at: null, next_at: null };
  const sb = supabase();
  if (!sb) throw new Error("Supabase is not configured");
  const at = now();
  const [intervalMin, { data: last }, { count }, { count: publishes }] = await Promise.all([
    readCycleInterval(),
    sb.from("run_logs").select("started_at").eq("kind", "hourly").neq("status", "skipped").order("started_at", { ascending: false }).limit(1).maybeSingle(),
    sb.from("run_requests").select("id", { count: "exact", head: true }).eq("kind", "hourly").is("consumed_at", null),
    sb.from("topics").select("id", { count: "exact", head: true }).eq("status", "scheduled").lte("publish_at", at.toISOString()),
  ]);
  return cycleDue({ intervalMin, lastStartedAt: last?.started_at ? new Date(last.started_at) : null, queuedRequests: count ?? 0, duePublishes: publishes ?? 0, at });
}
