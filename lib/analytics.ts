/**
 * Pure analytics helpers shared by the Report page, the Overview chart and the published-Reel popup.
 * Snapshots are cumulative totals per post; "daily views" = the increase between consecutive snapshots,
 * bucketed by the day the later snapshot was taken.
 */
import type { PostInsight, Topic } from "@/lib/supabase/types";

export const METRICS = ["views", "reach", "likes", "comments", "shares", "saves"] as const;
export type Metric = (typeof METRICS)[number];

export function latestByTopic(snapshots: PostInsight[]): Map<string, PostInsight> {
  const m = new Map<string, PostInsight>();
  for (const s of snapshots) m.set(s.topic_id, s); // snapshots are oldest → newest
  return m;
}

export function windowDay(publishedAt: string, at = new Date()): number {
  return Math.floor((at.getTime() - new Date(publishedAt).getTime()) / 86_400_000) + 1;
}

/** Sum of a metric over the latest snapshot of posts published inside [from, to). */
export function periodTotals(posts: Topic[], latest: Map<string, PostInsight>, from: Date, to: Date): Record<Metric | "posts", number> {
  const out = { posts: 0, views: 0, reach: 0, likes: 0, comments: 0, shares: 0, saves: 0 };
  for (const p of posts) {
    const t = new Date(p.published_at!).getTime();
    if (t < from.getTime() || t >= to.getTime()) continue;
    out.posts++;
    const s = latest.get(p.id);
    if (!s) continue;
    for (const k of METRICS) out[k] += s[k] ?? 0;
  }
  return out;
}

export function delta(cur: number, prev: number): { pct: number | null; up: boolean } {
  if (!prev) return { pct: cur ? null : 0, up: cur >= prev };
  const pct = Math.round(((cur - prev) / prev) * 100);
  return { pct, up: pct >= 0 };
}

/** Daily new views across all posts for the last `days` local days (YYYY-MM-DD keys in `tz`). */
export function dailySeries(snapshots: PostInsight[], days: number, tz: string, metric: Metric = "views", at = new Date()): { day: string; value: number }[] {
  const dayKey = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const buckets = new Map<string, number>();
  const prev = new Map<string, number>();
  for (const s of snapshots) {
    const v = s[metric] ?? 0;
    const inc = Math.max(0, v - (prev.get(s.topic_id) ?? 0));
    prev.set(s.topic_id, v);
    const k = dayKey(new Date(s.captured_at));
    buckets.set(k, (buckets.get(k) ?? 0) + inc);
  }
  const out: { day: string; value: number }[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const k = dayKey(new Date(at.getTime() - i * 86_400_000));
    out.push({ day: k, value: buckets.get(k) ?? 0 });
  }
  return out;
}

export function fmtNum(n: number | null | undefined): string {
  if (n === null || n === undefined) return "—";
  return Intl.NumberFormat("en", { notation: n >= 10_000 ? "compact" : "standard", maximumFractionDigits: 1 }).format(n);
}

export function toCsv(rows: Record<string, string | number | null>[]): string {
  if (!rows.length) return "";
  const cols = Object.keys(rows[0]);
  const esc = (v: string | number | null) => (v === null ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  return [cols.join(","), ...rows.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\n");
}
