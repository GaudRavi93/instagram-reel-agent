/**
 * G4 — daily report (SRS 7.4 / 7.5): one Markdown report per project per day → `daily_reports` row
 * (+ a local copy in projects/<slug>/reports/<date>.md). Built from stored snapshots only — never calls
 * Instagram. The daily-analytics skill may add Claude's observations with `--observations <file>`.
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { projectsDir } from "../config.js";
import { now } from "../lib/clock.js";
import { log } from "../lib/log.js";
import { supabase } from "../lib/supabase.js";
import { localDay } from "../instagram/schedule.js";
import { windowDay } from "../instagram/insights.js";

export interface PostSnap {
  id: string;
  title: string;
  hook: string | null;
  status: string;
  published_at: string;
  permalink: string | null;
  day: number; // window day at report time
  latest: { captured_at: string; views: number | null; reach: number | null; likes: number | null; comments: number | null; shares: number | null; saves: number | null; avg_watch_time_s: number | null } | null;
  first_views: number | null; // 24 h snapshot
  snapshots: number;
}

export interface ReportData {
  project: { slug: string; name: string; timezone: string };
  date: string; // YYYY-MM-DD in project tz
  new_posts: PostSnap[]; // published in the last 24 h
  first_insights: PostSnap[]; // got their 24 h snapshot today
  expired: PostSnap[]; // expired today
  active: PostSnap[]; // every post inside the window with a snapshot
  observations: string[]; // computed heuristics (Claude may add more)
  what_worked: string[]; // candidates for "learned from reports"
}

export interface ReportSummary {
  new_posts: number;
  views_24h: number;
  expired: number;
  active: number;
  what_worked: string[];
}

const fmt = (n: number | null | undefined) => (n === null || n === undefined ? "—" : Intl.NumberFormat("en").format(n));

/* ---------------------------------------------------------------- pure: observations + markdown */

export function computeObservations(active: PostSnap[]): { observations: string[]; what_worked: string[] } {
  const withViews = active.filter((p) => p.latest?.views !== null && p.latest?.views !== undefined);
  if (!withViews.length) return { observations: ["No insights yet — the first snapshot arrives 24 h after a post."], what_worked: [] };
  const byViews = [...withViews].sort((a, b) => (b.latest!.views ?? 0) - (a.latest!.views ?? 0));
  const top = byViews[0];
  const avg = withViews.reduce((a, p) => a + (p.latest!.views ?? 0), 0) / withViews.length;
  const obs: string[] = [];
  const ww: string[] = [];
  obs.push(`Average ${fmt(Math.round(avg))} views across ${withViews.length} post${withViews.length === 1 ? "" : "s"} in the window; best: "${top.title}" (${fmt(top.latest!.views)} views, day ${top.day}).`);
  if (withViews.length >= 2) {
    const bottom = byViews[byViews.length - 1];
    if ((top.latest!.views ?? 0) >= 2 * Math.max(1, bottom.latest!.views ?? 0)) obs.push(`"${top.title}" has ${Math.round((top.latest!.views ?? 0) / Math.max(1, bottom.latest!.views ?? 0))}× the views of "${bottom.title}".`);
  }
  const watch = withViews.filter((p) => p.latest!.avg_watch_time_s !== null);
  if (watch.length) {
    const bestWatch = [...watch].sort((a, b) => (b.latest!.avg_watch_time_s ?? 0) - (a.latest!.avg_watch_time_s ?? 0))[0];
    obs.push(`Longest average watch time: "${bestWatch.title}" (${bestWatch.latest!.avg_watch_time_s} s).`);
  }
  const saves = withViews.filter((p) => (p.latest!.saves ?? 0) > 0).sort((a, b) => (b.latest!.saves ?? 0) - (a.latest!.saves ?? 0))[0];
  if (saves) obs.push(`Most saved: "${saves.title}" (${fmt(saves.latest!.saves)} saves) — save-worthy content signals reference value.`);
  if (top.hook && (top.latest!.views ?? 0) > avg * 1.3) ww.push(`Hook style that outperformed: "${top.hook}" (${fmt(top.latest!.views)} views vs ${fmt(Math.round(avg))} average).`);
  if (saves && saves.id !== top.id && saves.hook) ww.push(`Save-driving angle: "${saves.hook}".`);
  return { observations: obs, what_worked: ww };
}

export function renderReport(d: ReportData, claudeNotes: string[] = []): string {
  const L: string[] = [];
  L.push(`# ${d.project.name} — daily report ${d.date}`);
  L.push("");
  L.push(`New posts (24 h): **${d.new_posts.length}** · First insights today: **${d.first_insights.length}** · Expired today: **${d.expired.length}** · Posts in 7-day window: **${d.active.length}**`);
  L.push("");
  if (d.new_posts.length) {
    L.push("## Published in the last 24 h");
    for (const p of d.new_posts) L.push(`- ${p.title}${p.permalink ? ` — ${p.permalink}` : ""}`);
    L.push("");
  }
  if (d.first_insights.length) {
    L.push("## First 24 h");
    L.push("| Post | Views | Reach | Likes | Comments | Saves | Avg watch |");
    L.push("|---|---:|---:|---:|---:|---:|---:|");
    for (const p of d.first_insights) L.push(`| ${p.title} | ${fmt(p.latest?.views)} | ${fmt(p.latest?.reach)} | ${fmt(p.latest?.likes)} | ${fmt(p.latest?.comments)} | ${fmt(p.latest?.saves)} | ${p.latest?.avg_watch_time_s ?? "—"} s |`);
    L.push("");
  }
  if (d.active.length) {
    L.push("## 7-day window");
    L.push("| Post | Day | Views | Reach | Likes | Comments | Shares | Saves |");
    L.push("|---|---:|---:|---:|---:|---:|---:|---:|");
    for (const p of d.active) L.push(`| ${p.title} | ${Math.min(p.day, 7)}/7 | ${fmt(p.latest?.views)} | ${fmt(p.latest?.reach)} | ${fmt(p.latest?.likes)} | ${fmt(p.latest?.comments)} | ${fmt(p.latest?.shares)} | ${fmt(p.latest?.saves)} |`);
    L.push("");
  }
  if (d.expired.length) {
    L.push("## Expired today (video deleted, stats kept)");
    for (const p of d.expired) L.push(`- ${p.title} — final: ${fmt(p.latest?.views)} views`);
    L.push("");
  }
  L.push("## Observations");
  for (const o of d.observations) L.push(`- ${o}`);
  for (const o of claudeNotes) L.push(`- ${o}`);
  L.push("");
  if (d.what_worked.length) {
    L.push("## What worked (candidates for brand memory)");
    for (const w of d.what_worked) L.push(`- ${w}`);
    L.push("");
  }
  return L.join("\n");
}

/* ---------------------------------------------------------------- data + save */

async function collect(projectSlug: string | undefined, at: Date): Promise<ReportData[]> {
  const sb = supabase();
  if (!sb) throw new Error("Supabase is not configured");
  let pq = sb.from("projects").select("id,slug,name,timezone").neq("status", "archived");
  if (projectSlug) pq = pq.eq("slug", projectSlug);
  const { data: projects } = await pq;
  const out: ReportData[] = [];
  for (const p of projects ?? []) {
    const date = localDay(p.timezone, at);
    const since = new Date(at.getTime() - 9 * 86_400_000).toISOString();
    const { data: posts } = await sb.from("topics").select("id,title,script,status,published_at,permalink,video_deleted_at").eq("project_id", p.id).in("status", ["published", "expired"]).not("published_at", "is", null).gte("published_at", since).order("published_at", { ascending: false });
    const ids = (posts ?? []).map((t) => t.id);
    const { data: snaps } = ids.length ? await sb.from("post_insights").select("topic_id,captured_at,views,reach,likes,comments,shares,saves,avg_watch_time_s").in("topic_id", ids).order("captured_at", { ascending: true }) : { data: [] };
    const byTopic = new Map<string, NonNullable<typeof snaps>>();
    for (const s of snaps ?? []) byTopic.set(s.topic_id, [...(byTopic.get(s.topic_id) ?? []), s]);
    const rows: PostSnap[] = (posts ?? []).map((t) => {
      const list = byTopic.get(t.id) ?? [];
      const latest = list.at(-1) ?? null;
      return {
        id: t.id,
        title: t.title,
        hook: (t.script as { hook?: string } | null)?.hook ?? null,
        status: t.status,
        published_at: t.published_at,
        permalink: t.permalink,
        day: windowDay(t.published_at, at),
        latest: latest ? { captured_at: latest.captured_at, views: latest.views, reach: latest.reach, likes: latest.likes, comments: latest.comments, shares: latest.shares, saves: latest.saves, avg_watch_time_s: latest.avg_watch_time_s === null ? null : Number(latest.avg_watch_time_s) } : null,
        first_views: list[0]?.views ?? null,
        snapshots: list.length,
      };
    });
    const dayAgo = at.getTime() - 86_400_000;
    const todayKey = date;
    const active = rows.filter((r) => r.day >= 1 && r.day <= 7 && r.latest);
    const { observations, what_worked } = computeObservations(active);
    out.push({
      project: { slug: p.slug, name: p.name, timezone: p.timezone },
      date,
      new_posts: rows.filter((r) => new Date(r.published_at).getTime() > dayAgo),
      first_insights: rows.filter((r) => r.snapshots === 1 && r.latest && localDay(p.timezone, new Date(r.latest.captured_at)) === todayKey),
      expired: (posts ?? []).filter((t) => t.video_deleted_at && localDay(p.timezone, new Date(t.video_deleted_at)) === todayKey).map((t) => rows.find((r) => r.id === t.id)!).filter(Boolean),
      active,
      observations,
      what_worked,
    });
  }
  return out;
}

/** Data only (for the skill to read before writing its observations). */
export async function reportData(project?: string): Promise<ReportData[]> {
  return collect(project, now());
}

export interface SaveResult {
  project: string;
  date: string;
  path: string;
  summary: ReportSummary;
}

/** Build + store the report(s). `claudeNotes` are appended under Observations. */
export async function saveDailyReport(opts: { project?: string; claudeNotes?: string[] } = {}): Promise<SaveResult[]> {
  const sb = supabase();
  if (!sb) throw new Error("Supabase is not configured");
  const at = now();
  const results: SaveResult[] = [];
  for (const d of await collect(opts.project, at)) {
    const body = renderReport(d, opts.claudeNotes ?? []);
    const summary: ReportSummary = { new_posts: d.new_posts.length, views_24h: d.first_insights.reduce((a, p) => a + (p.latest?.views ?? 0), 0), expired: d.expired.length, active: d.active.length, what_worked: d.what_worked };
    const { data: proj } = await sb.from("projects").select("id").eq("slug", d.project.slug).single();
    const { error } = await sb.from("daily_reports").upsert({ project_id: proj!.id, report_date: d.date, body_md: body, summary }, { onConflict: "project_id,report_date" });
    if (error) throw new Error(`daily_reports: ${error.message}`);
    const dir = path.join(projectsDir(), d.project.slug, "reports");
    await mkdir(dir, { recursive: true });
    const file = path.join(dir, `${d.date}.md`);
    await writeFile(file, body, "utf8");
    log.ok("report", `${d.project.slug} ${d.date}: ${summary.new_posts} new, ${summary.views_24h} views in first 24 h, ${summary.expired} expired → daily_reports + ${path.relative(process.cwd(), file)}`);
    results.push({ project: d.project.slug, date: d.date, path: file, summary });
  }
  return results;
}
