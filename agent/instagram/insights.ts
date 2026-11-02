/**
 * E3 — Reel insights (SRS 7.1 / 7.2, R7).
 *   First snapshot 24 h after publishing, then one per local day while the video exists (≤ 7 days).
 *   Missing metrics are stored as null; a failing post never fails the run.
 * Graph API (v22+): /{media-id}/insights?metric=views,reach,likes,comments,shares,saved,total_interactions,
 * ig_reels_avg_watch_time,ig_reels_video_view_total_time  (watch times come back in milliseconds).
 */
import { now } from "../lib/clock.js";
import { errorMessage, log } from "../lib/log.js";
import { fetchJson, withRetry } from "../lib/retry.js";
import { supabase } from "../lib/supabase.js";
import { graphBase, loadConnection } from "./auth.js";
import { localDay } from "./schedule.js";

export const FIRST_FETCH_HOURS = 24;
export const WINDOW_DAYS = 7;
export const REEL_METRICS = ["views", "reach", "likes", "comments", "shares", "saved", "total_interactions", "ig_reels_avg_watch_time", "ig_reels_video_view_total_time"] as const;

export interface Snapshot {
  views: number | null;
  reach: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
  total_interactions: number | null;
  avg_watch_time_s: number | null;
  total_watch_time_s: number | null;
}

/* ---------------------------------------------------------------- pure rules */

/** Window day 1…7 (or 0 before 24 h, >7 after the window). */
export function windowDay(publishedAt: string | Date, at: Date): number {
  const h = (at.getTime() - new Date(publishedAt).getTime()) / 3_600_000;
  return Math.floor(h / 24) + 1;
}

/**
 * Should we take a snapshot now? Yes when the post is ≥ 24 h old, still inside the 7-day window
 * (a last snapshot on day 8 is allowed so day 7 is captured), and no snapshot exists for today in `tz`.
 */
export function snapshotDue(publishedAt: string, lastCapturedAt: string | null, at: Date, tz: string): { due: boolean; reason: string } {
  const ageH = (at.getTime() - new Date(publishedAt).getTime()) / 3_600_000;
  if (ageH < FIRST_FETCH_HOURS) return { due: false, reason: `only ${ageH.toFixed(1)} h old (first fetch at 24 h)` };
  if (ageH > (WINDOW_DAYS + 1) * 24) return { due: false, reason: "outside the 7-day window" };
  if (lastCapturedAt && localDay(tz, new Date(lastCapturedAt)) === localDay(tz, at)) return { due: false, reason: "already captured today" };
  return { due: true, reason: lastCapturedAt ? "daily refresh" : "first snapshot (24 h)" };
}

/** Graph insights payload → one row. Unknown / missing metrics → null (R7). */
export function parseInsights(payload: { data?: { name: string; values?: { value: number }[]; total_value?: { value: number } }[] }): Snapshot {
  const get = (name: string): number | null => {
    const m = payload.data?.find((d) => d.name === name);
    const v = m?.total_value?.value ?? m?.values?.[0]?.value;
    return typeof v === "number" && Number.isFinite(v) ? v : null;
  };
  const ms = (v: number | null) => (v === null ? null : Math.round(v / 10) / 100); // ms → s, 2 dp
  return {
    views: get("views") ?? get("plays"),
    reach: get("reach"),
    likes: get("likes"),
    comments: get("comments"),
    shares: get("shares"),
    saves: get("saved"),
    total_interactions: get("total_interactions"),
    avg_watch_time_s: ms(get("ig_reels_avg_watch_time")),
    total_watch_time_s: ms(get("ig_reels_video_view_total_time")),
  };
}

/* ---------------------------------------------------------------- fetch + store */

interface PostRow {
  id: string;
  title: string;
  ig_media_id: string;
  published_at: string;
  status: string;
}

export interface FetchResult {
  fetched: { topic: string; title: string; day: number; views: number | null }[];
  skipped: number;
  errors: string[];
}

export async function fetchInsights(opts: { project?: string; topic?: string; force?: boolean } = {}): Promise<FetchResult> {
  const sb = supabase();
  if (!sb) throw new Error("Supabase is not configured");
  const at = now();
  const out: FetchResult = { fetched: [], skipped: 0, errors: [] };

  let pq = sb.from("projects").select("id,slug,timezone,ig_user_id,ig_username,ig_token_ciphertext,ig_token_expires_at").neq("status", "archived").not("ig_user_id", "is", null);
  if (opts.project) pq = pq.eq("slug", opts.project);
  const { data: projects } = await pq;

  for (const p of projects ?? []) {
    const conn = await loadConnection(p).catch((err) => {
      out.errors.push(`${p.slug}: ${errorMessage(err)}`);
      return null;
    });
    if (!conn) continue;
    let tq = sb.from("topics").select("id,title,ig_media_id,published_at,status").eq("project_id", p.id).in("status", ["published", "expired"]).not("ig_media_id", "is", null).not("published_at", "is", null);
    if (opts.topic) tq = tq.eq("id", opts.topic);
    const { data: posts } = await tq;
    for (const t of (posts ?? []) as PostRow[]) {
      const { data: last } = await sb.from("post_insights").select("captured_at").eq("topic_id", t.id).order("captured_at", { ascending: false }).limit(1).maybeSingle();
      const due = opts.force ? { due: true, reason: "forced" } : snapshotDue(t.published_at, last?.captured_at ?? null, at, p.timezone);
      if (!due.due) {
        out.skipped++;
        continue;
      }
      try {
        const u = new URL(`${graphBase()}/${t.ig_media_id}/insights`);
        u.searchParams.set("metric", REEL_METRICS.join(","));
        u.searchParams.set("access_token", conn.accessToken);
        const raw = await withRetry(() => fetchJson<{ data?: { name: string; values?: { value: number }[]; total_value?: { value: number } }[] }>(u.toString()));
        const snap = parseInsights(raw);
        // likes / comments are also on the media object — fill gaps when the insights edge omits them
        if (snap.likes === null || snap.comments === null) {
          const m = new URL(`${graphBase()}/${t.ig_media_id}`);
          m.searchParams.set("fields", "like_count,comments_count");
          m.searchParams.set("access_token", conn.accessToken);
          const media = await fetchJson<{ like_count?: number; comments_count?: number }>(m.toString()).catch(() => ({}) as { like_count?: number; comments_count?: number });
          snap.likes ??= media.like_count ?? null;
          snap.comments ??= media.comments_count ?? null;
        }
        const { error } = await sb.from("post_insights").insert({ topic_id: t.id, captured_at: at.toISOString(), ...snap, raw });
        if (error) throw new Error(error.message);
        const day = windowDay(t.published_at, at);
        log.ok("insights", `"${t.title}" day ${day}: ${snap.views ?? "?"} views, ${snap.reach ?? "?"} reach (${due.reason})`);
        out.fetched.push({ topic: t.id, title: t.title, day, views: snap.views });
      } catch (err) {
        const msg = errorMessage(err);
        log.warn("insights", `"${t.title}": ${msg}`);
        out.errors.push(`insights "${t.title}": ${msg.slice(0, 200)}`);
      }
    }
  }
  return out;
}
