/**
 * G5 — alerts (R12). Called by the runner after every scheduled run (`ima alerts:send`):
 *   • failed / partial runs          (run_logs)
 *   • new needs_discussion questions (topics)
 *   • missed publish slots           (topics.status_reason = 'missed_slot', Phase 5)
 *   • runner problems                (`--runner-error`, e.g. Claude Code not installed)
 * Each alert is delivered once: keys are remembered in projects/.alerts.json for 7 days.
 * Channels: macOS notification (osascript) and an optional push webhook (ALERT_WEBHOOK_URL —
 * ntfy.sh by default, or Slack / Discord / generic JSON via ALERT_WEBHOOK_FORMAT).
 * The 2 h heartbeat is shown by the dashboard header; it cannot come from this Mac (it is the
 * Mac being off that we want to notice).
 */
import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { projectsDir } from "./config.js";
import { now } from "./lib/clock.js";
import { log } from "./lib/log.js";
import { supabase } from "./lib/supabase.js";

const execFileP = promisify(execFile);

export type AlertKind = "run_failed" | "run_partial" | "question" | "missed_slot" | "runner" | "test";

export interface Alert {
  kind: AlertKind;
  key: string; // dedupe key
  title: string;
  body: string;
}

export interface AlertState {
  notified: Record<string, string>; // key → ISO time
}

const KEEP_MS = 7 * 24 * 60 * 60 * 1000;

function statePath(): string {
  return path.join(projectsDir(), ".alerts.json");
}

export async function loadState(): Promise<AlertState> {
  try {
    return JSON.parse(await readFile(statePath(), "utf8")) as AlertState;
  } catch {
    return { notified: {} };
  }
}

export async function saveState(state: AlertState): Promise<void> {
  await mkdir(path.dirname(statePath()), { recursive: true });
  await writeFile(statePath(), JSON.stringify(state, null, 2), "utf8");
}

/** Drops keys older than 7 days (pure, exported for tests). */
export function pruneState(state: AlertState, at: Date): AlertState {
  const cutoff = at.getTime() - KEEP_MS;
  const notified = Object.fromEntries(Object.entries(state.notified).filter(([, iso]) => new Date(iso).getTime() > cutoff));
  return { notified };
}

/** Alerts not yet delivered (pure, exported for tests). */
export function pickNew(alerts: Alert[], state: AlertState): Alert[] {
  return alerts.filter((a) => !(a.key in state.notified));
}

/** Short run summary for a notification body. */
export function describeRun(run: { kind: string; status: string; summary: Record<string, unknown>; error?: string | null }): string {
  const s = run.summary ?? {};
  const parts: string[] = [];
  const n = (k: string, label: string) => {
    const v = Number(s[k] ?? 0);
    if (v) parts.push(`${v} ${label}`);
  };
  n("scripts_written", "scripts");
  n("reels_rendered", "rendered");
  n("posts_published", "published");
  n("questions_asked", "questions");
  const errors = Array.isArray(s.errors) ? (s.errors as string[]) : [];
  const head = parts.length ? parts.join(", ") : "nothing done";
  const first = run.error ?? errors[0];
  const tail = first ? ` — ${String(first).slice(0, 140)}${errors.length > 1 ? ` (+${errors.length - 1} more)` : ""}` : "";
  return `${run.kind} run ${run.status}: ${head}${tail}`;
}

interface RunRow {
  id: number;
  kind: string;
  status: string;
  started_at: string;
  summary: Record<string, unknown>;
  error: string | null;
}
interface TopicRow {
  id: string;
  title: string;
  status: string;
  status_reason: string | null;
  updated_at: string;
  publish_at: string | null;
}

/** Reads the database for everything worth a notification (last 24 h). */
export async function collectAlerts(): Promise<Alert[]> {
  const sb = supabase();
  if (!sb) return [];
  const since = new Date(now().getTime() - 24 * 60 * 60 * 1000).toISOString();
  const alerts: Alert[] = [];

  const { data: runs } = await sb.from("run_logs").select("id,kind,status,started_at,summary,error").in("status", ["failed", "partial"]).gte("started_at", since).order("started_at", { ascending: false }).limit(10);
  for (const r of (runs ?? []) as RunRow[]) {
    alerts.push({
      kind: r.status === "failed" ? "run_failed" : "run_partial",
      key: `run:${r.id}`,
      title: r.status === "failed" ? "Run failed" : "Run finished with errors",
      body: describeRun(r),
    });
  }

  const { data: questions } = await sb.from("topics").select("id,title,status,status_reason,updated_at,publish_at").eq("status", "needs_discussion").gte("updated_at", since);
  for (const t of (questions ?? []) as TopicRow[]) {
    alerts.push({ kind: "question", key: `question:${t.id}:${t.updated_at}`, title: "Claude has a question", body: `"${t.title}" — answer it on the board` });
  }

  const { data: missed } = await sb.from("topics").select("id,title,status,status_reason,updated_at,publish_at").eq("status", "rendered").eq("status_reason", "missed_slot").gte("updated_at", since);
  for (const t of (missed ?? []) as TopicRow[]) {
    alerts.push({ kind: "missed_slot", key: `missed:${t.id}:${t.updated_at}`, title: "Publish slot missed", body: `"${t.title}" was due ${t.publish_at ? new Date(t.publish_at).toLocaleString("en-GB", { hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" }) : ""} — pick a new time on the board` });
  }
  return alerts;
}

/* ---------------------------------------------------------------- channels */

export type WebhookFormat = "ntfy" | "slack" | "discord" | "json";

/** Request for the configured webhook (pure, exported for tests). */
export function webhookRequest(url: string, format: WebhookFormat, a: Alert): { url: string; init: RequestInit } {
  const text = `${a.title}: ${a.body}`;
  switch (format) {
    case "slack":
      return { url, init: { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: `*${a.title}*\n${a.body}` }) } };
    case "discord":
      return { url, init: { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ content: `**${a.title}**\n${a.body}` }) } };
    case "json":
      return { url, init: { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: a.kind, title: a.title, body: a.body, text }) } };
    default: {
      // ntfy: plain text body, title + priority in headers (works with ntfy.sh and self-hosted)
      const priority = a.kind === "run_failed" || a.kind === "runner" ? "high" : "default";
      return { url, init: { method: "POST", headers: { Title: a.title, Priority: priority, Tags: a.kind === "question" ? "question" : a.kind === "test" ? "white_check_mark" : "warning" }, body: a.body } };
    }
  }
}

async function notifyMac(a: Alert): Promise<boolean> {
  if (process.platform !== "darwin") return false;
  const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  try {
    await execFileP("osascript", ["-e", `display notification "${esc(a.body.slice(0, 200))}" with title "Reels Agent" subtitle "${esc(a.title)}" sound name "Submarine"`]);
    return true;
  } catch (err) {
    log.warn("alerts", `macOS notification failed: ${(err as Error).message}`);
    return false;
  }
}

async function notifyWebhook(a: Alert): Promise<boolean> {
  const url = process.env.ALERT_WEBHOOK_URL;
  if (!url) return false;
  const format = (process.env.ALERT_WEBHOOK_FORMAT ?? "ntfy") as WebhookFormat;
  const req = webhookRequest(url, format, a);
  try {
    const res = await fetch(req.url, req.init);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return true;
  } catch (err) {
    log.warn("alerts", `webhook failed: ${(err as Error).message}`);
    return false;
  }
}

export async function deliver(a: Alert, opts: { dryRun?: boolean } = {}): Promise<{ mac: boolean; webhook: boolean }> {
  if (opts.dryRun) {
    log.step("alerts", `[dry-run] ${a.title}: ${a.body}`);
    return { mac: false, webhook: false };
  }
  const [mac, webhook] = await Promise.all([notifyMac(a), notifyWebhook(a)]);
  log.ok("alerts", `${a.title} → ${[mac && "mac", webhook && "webhook"].filter(Boolean).join(", ") || "no channel configured"}`);
  return { mac, webhook };
}

export interface SendResult {
  found: number;
  sent: Alert[];
  channels: { mac: boolean; webhook: boolean };
}

/** The runner calls this after every run; also usable by hand. */
export async function sendAlerts(opts: { dryRun?: boolean; runnerError?: string } = {}): Promise<SendResult> {
  const alerts = await collectAlerts();
  if (opts.runnerError) alerts.unshift({ kind: "runner", key: `runner:${opts.runnerError}:${now().toISOString().slice(0, 13)}`, title: "Scheduler problem", body: opts.runnerError });
  const state = pruneState(await loadState(), now());
  const fresh = pickNew(alerts, state);
  const channels = { mac: false, webhook: false };
  for (const a of fresh) {
    const r = await deliver(a, opts);
    channels.mac ||= r.mac;
    channels.webhook ||= r.webhook;
    if (!opts.dryRun) state.notified[a.key] = now().toISOString();
  }
  if (!opts.dryRun) await saveState(state);
  return { found: alerts.length, sent: fresh, channels };
}

export async function sendTestAlert(): Promise<SendResult> {
  const a: Alert = { kind: "test", key: `test:${now().toISOString()}`, title: "Test alert", body: "Alerts from the Reels Agent reach this device." };
  const r = await deliver(a);
  return { found: 1, sent: [a], channels: r };
}

/* ---------------------------------------------------------------- reaping */

/**
 * Closes run_logs rows left in `running` (Claude crashed or was killed before run:end).
 * `maxAgeMin` 0 = every running row of that kind (used right after the runner's Claude process exits).
 */
export async function reapRuns(opts: { kind?: string; maxAgeMin?: number; reason?: string } = {}): Promise<{ reaped: number[] }> {
  const sb = supabase();
  if (!sb) return { reaped: [] };
  const maxAge = opts.maxAgeMin ?? 120;
  const before = new Date(now().getTime() - maxAge * 60_000).toISOString();
  let q = sb.from("run_logs").select("id,kind,started_at").eq("status", "running").lte("started_at", before);
  if (opts.kind) q = q.eq("kind", opts.kind);
  const { data } = await q;
  const ids = (data ?? []).map((r) => r.id as number);
  if (ids.length) {
    const error = opts.reason ?? `runner: no run:end after ${maxAge} min (Claude crashed or the Mac slept)`;
    await sb.from("run_logs").update({ status: "failed", ended_at: now().toISOString(), error }).in("id", ids);
    log.warn("reap", `${ids.length} running row(s) closed as failed: ${ids.join(", ")}`);
  }
  return { reaped: ids };
}
