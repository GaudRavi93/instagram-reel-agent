/**
 * G3 — run lock + run_logs + run_requests.
 *   run:start  → one lock per kind (projects/.locks/<kind>.lock), Skipped when held, stale (> 2 h) overridden;
 *                inserts a run_logs row (status running) and consumes open run_requests of that kind.
 *   run:end    → closes the row with status, summary counts and the step log text.
 * The step log is appended by every command through `appendRunLog` so the Logs page shows what happened.
 */
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { projectsDir } from "./config.js";
import { now } from "./lib/clock.js";
import { log } from "./lib/log.js";
import { supabase } from "./lib/supabase.js";

export type RunKind = "hourly" | "daily" | "manual";
export type RunStatus = "running" | "success" | "partial" | "failed" | "skipped";

export interface RunSummary {
  scripts_written?: number;
  reels_rendered?: number;
  posts_published?: number;
  insights_fetched?: number;
  videos_deleted?: number;
  questions_asked?: number;
  errors?: string[];
}

const STALE_MS = 2 * 60 * 60 * 1000;

function lockPath(kind: RunKind): string {
  return path.join(projectsDir(), ".locks", `${kind}.lock`);
}

export interface StartResult {
  runId: number | null;
  skipped: boolean;
  reason?: string;
  requests: number;
  /** topics named by "Run now for this topic" requests — when present the run handles only these */
  focusTopics: { id: string; title: string; status: string }[];
  startedAt: string;
}

export async function runStart(kind: RunKind): Promise<StartResult> {
  const lp = lockPath(kind);
  await mkdir(path.dirname(lp), { recursive: true });
  const startedAt = now().toISOString();

  // lock
  try {
    const existing = JSON.parse(await readFile(lp, "utf8")) as { pid: number; startedAt: string; runId: number | null };
    const age = now().getTime() - new Date(existing.startedAt).getTime();
    if (age < STALE_MS) {
      const sb = supabase();
      if (sb) await sb.from("run_logs").insert({ kind, status: "skipped", started_at: startedAt, ended_at: startedAt, summary: {}, log_text: `lock held by run ${existing.runId ?? "?"} started ${existing.startedAt} (${Math.round(age / 60000)} min ago) → skipped` });
      log.warn("run", `lock held by run ${existing.runId ?? "?"} (${Math.round(age / 60000)} min) → skipped`);
      return { runId: null, skipped: true, reason: "lock held", requests: 0, focusTopics: [], startedAt };
    }
    log.warn("run", `stale lock (${Math.round(age / 60000)} min) overridden`);
  } catch {
    /* no lock */
  }

  const sb = supabase();
  let runId: number | null = null;
  let requests = 0;
  const focusTopics: StartResult["focusTopics"] = [];
  if (sb) {
    const { data, error } = await sb.from("run_logs").insert({ kind, status: "running", started_at: startedAt, summary: {} }).select("id").single();
    if (error) throw new Error(`run_logs insert: ${error.message}`);
    runId = data.id as number;
    if (kind === "hourly" || kind === "daily") {
      const { data: reqs } = await sb.from("run_requests").select("id,topic_id").eq("kind", kind).is("consumed_at", null);
      if (reqs?.length) {
        await sb.from("run_requests").update({ consumed_at: startedAt, consumed_by_run_id: runId }).in("id", reqs.map((r) => r.id));
        requests = reqs.length;
        const ids = [...new Set(reqs.map((r) => r.topic_id as string | null).filter((x): x is string => !!x))];
        if (ids.length) {
          const { data: ts } = await sb.from("topics").select("id,title,status").in("id", ids);
          for (const t of ts ?? []) focusTopics.push({ id: t.id as string, title: t.title as string, status: t.status as string });
        }
      }
    }
  }
  await writeFile(lp, JSON.stringify({ pid: process.pid, startedAt, runId }), "utf8");
  log.ok("run", `${kind} run ${runId ?? "(no db)"} started${requests ? ` · ${requests} dashboard request(s) consumed` : ""}${focusTopics.length ? ` · focus: ${focusTopics.map((t) => `"${t.title}" (${t.status})`).join(", ")}` : ""}`);
  return { runId, skipped: false, requests, focusTopics, startedAt };
}

export async function runEnd(kind: RunKind, runId: number | null, status: RunStatus, summary: RunSummary, logText: string, error?: string): Promise<void> {
  const sb = supabase();
  if (sb && runId !== null) {
    const { error: e } = await sb.from("run_logs").update({ status, ended_at: now().toISOString(), summary, log_text: logText, error: error ?? null }).eq("id", runId);
    if (e) throw new Error(`run_logs update: ${e.message}`);
  }
  await rm(lockPath(kind), { force: true });
  log.ok("run", `run ${runId ?? "(no db)"} → ${status}`);
}

/** Append a step line to a running row (so a crash mid-run still leaves a trace). */
export async function appendRunLog(runId: number | null, line: string): Promise<void> {
  const sb = supabase();
  if (!sb || runId === null) return;
  const { data } = await sb.from("run_logs").select("log_text").eq("id", runId).single();
  const stamp = now().toISOString().slice(11, 19);
  await sb.from("run_logs").update({ log_text: `${data?.log_text ?? ""}${data?.log_text ? "\n" : ""}${stamp} ${line}` }).eq("id", runId);
}

/** Derive the run status from the summary (R6: one failed topic never fails the run). */
export function statusFromSummary(s: RunSummary): RunStatus {
  const errors = s.errors?.length ?? 0;
  const work = (s.scripts_written ?? 0) + (s.reels_rendered ?? 0) + (s.posts_published ?? 0) + (s.insights_fetched ?? 0) + (s.videos_deleted ?? 0) + (s.questions_asked ?? 0);
  if (errors && work) return "partial";
  if (errors) return "failed";
  return "success";
}
