/**
 * G1c — instant trigger. `ima watch` is a small always-on process on the Mac (launchd, KeepAlive) that
 * listens to Supabase Realtime and starts an agent cycle the moment there is work, instead of waiting for
 * the next 5-minute tick / interval:
 *   • run_requests INSERT            → "Run now" pressed anywhere (dashboard on another machine too)
 *   • topics INSERT / UPDATE         → new topic (script), approved (render), scheduled (timer to publish_at)
 *   • run_logs UPDATE (ended_at set) → cycle finished: if more work is waiting, start the next one at once
 * A timer fires exactly at the nearest future publish_at. Events are debounced (15 s) so bulk-adding ten
 * topics starts one cycle, not ten. The cycle itself is still `scripts/run-cycle.sh hourly` via
 * `launchctl kickstart`, so locks, run_logs, alerts and the skill flow are unchanged; the watcher queues a
 * run_requests row first so `ima run:due` says "queued_request". A 60 s poll backs up Realtime.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import { now } from "./lib/clock.js";
import { errorMessage, log } from "./lib/log.js";
import { supabase } from "./lib/supabase.js";

const DEBOUNCE_MS = 15_000;
const POLL_MS = 60_000;
const MIN_GAP_MS = 60_000; // never kick more often than this

export interface WorkSnapshot {
  open_requests: number;
  pending: number;
  approved: number;
  publish_due: number;
  next_publish_at: string | null;
  running: boolean;
}

export async function workSnapshot(sb: SupabaseClient, at: Date): Promise<WorkSnapshot> {
  const iso = at.toISOString();
  const [req, pending, approved, due, next, running] = await Promise.all([
    sb.from("run_requests").select("id", { count: "exact", head: true }).eq("kind", "hourly").is("consumed_at", null),
    sb.from("topics").select("id", { count: "exact", head: true }).eq("status", "pending"),
    sb.from("topics").select("id", { count: "exact", head: true }).eq("status", "approved"),
    sb.from("topics").select("id", { count: "exact", head: true }).eq("status", "scheduled").lte("publish_at", iso),
    sb.from("topics").select("publish_at").eq("status", "scheduled").gt("publish_at", iso).order("publish_at").limit(1).maybeSingle(),
    sb.from("run_logs").select("id", { count: "exact", head: true }).eq("kind", "hourly").eq("status", "running"),
  ]);
  return {
    open_requests: req.count ?? 0,
    pending: pending.count ?? 0,
    approved: approved.count ?? 0,
    publish_due: due.count ?? 0,
    next_publish_at: (next.data?.publish_at as string | null) ?? null,
    running: (running.count ?? 0) > 0,
  };
}

/** Pure: does this snapshot call for a cycle right now? */
export function shouldKick(s: WorkSnapshot): { kick: boolean; why: string } {
  if (s.running) return { kick: false, why: "a cycle is running — it re-checks when it ends" };
  if (s.open_requests) return { kick: true, why: "run requested" };
  if (s.publish_due) return { kick: true, why: `${s.publish_due} Reel(s) due to publish` };
  if (s.approved) return { kick: true, why: `${s.approved} approved topic(s) to render` };
  if (s.pending) return { kick: true, why: `${s.pending} pending topic(s) need scripts` };
  return { kick: false, why: "nothing to do" };
}

async function kickstart(): Promise<void> {
  const uid = process.getuid?.() ?? 501;
  await promisify(execFile)("launchctl", ["kickstart", `gui/${uid}/com.ima.hourly`]);
}

export async function watch(opts: { once?: boolean; dryRun?: boolean } = {}): Promise<WorkSnapshot | void> {
  const sb = supabase();
  if (!sb) throw new Error("Supabase is not configured");

  let timer: NodeJS.Timeout | null = null;
  let publishTimer: NodeJS.Timeout | null = null;
  let lastKick = 0;

  const evaluate = async (source: string): Promise<WorkSnapshot> => {
    const at = now();
    const s = await workSnapshot(sb, at);
    const d = shouldKick(s);
    // timer for the next scheduled publish (re-armed on every evaluation)
    if (publishTimer) clearTimeout(publishTimer);
    publishTimer = null;
    if (s.next_publish_at) {
      const ms = Math.max(1_000, new Date(s.next_publish_at).getTime() - at.getTime() + 500);
      if (ms < 2_147_000_000) publishTimer = setTimeout(() => void schedule("publish time"), ms);
    }
    if (!d.kick) {
      log.step("watch", `${source}: ${d.why}${s.next_publish_at ? ` · next publish ${s.next_publish_at}` : ""}`);
      return s;
    }
    if (Date.now() - lastKick < MIN_GAP_MS) {
      log.step("watch", `${source}: ${d.why} — kicked ${Math.round((Date.now() - lastKick) / 1000)} s ago, waiting`);
      return s;
    }
    if (opts.dryRun) {
      log.ok("watch", `${source}: would start a cycle — ${d.why}`);
      return s;
    }
    try {
      if (!s.open_requests) await sb.from("run_requests").insert({ kind: "hourly", project_id: null });
      await kickstart();
      lastKick = Date.now();
      log.ok("watch", `${source}: cycle started — ${d.why}`);
    } catch (err) {
      log.warn("watch", `${source}: could not start the cycle: ${errorMessage(err)} (the 5-min tick will)`);
    }
    return s;
  };

  const schedule = (source: string) =>
    new Promise<void>((resolve) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        evaluate(source)
          .catch((err) => log.warn("watch", `${source}: ${errorMessage(err)}`))
          .finally(resolve);
      }, DEBOUNCE_MS);
    });

  if (opts.once) return evaluate("once");

  log.ok("watch", "listening: run_requests, topics, run_logs (Realtime) + 60 s poll");
  const channel: RealtimeChannel = sb
    .channel("ima-watch")
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "run_requests" }, () => void schedule("run request"))
    .on("postgres_changes", { event: "*", schema: "public", table: "topics" }, (p) => {
      const next = (p.new as { status?: string } | null)?.status;
      if (next && ["pending", "approved", "scheduled"].includes(next)) void schedule(`topic ${next}`);
    })
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: "run_logs" }, (p) => {
      const r = p.new as { kind?: string; ended_at?: string | null } | null;
      if (r?.kind === "hourly" && r.ended_at) void schedule("cycle ended");
    })
    .subscribe((status) => log.step("watch", `realtime: ${status}`));

  await evaluate("startup");
  const poll = setInterval(() => void evaluate("poll").catch((err) => log.warn("watch", errorMessage(err))), POLL_MS);

  await new Promise<void>((resolve) => {
    const stop = () => {
      clearInterval(poll);
      if (timer) clearTimeout(timer);
      if (publishTimer) clearTimeout(publishTimer);
      void sb.removeChannel(channel).finally(resolve);
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
}
