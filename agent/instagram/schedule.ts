/**
 * E5 — when does a rendered Reel go out? (SRS 6.2 / 6.3, R3, R10)
 *   planPublish()   — after a render with auto-upload on: the topic's own publish_at, else the next free
 *                     default slot (project posting_times in its timezone, max_posts_per_day, 25 posts / 24 h,
 *                     slots already taken by scheduled posts).
 *   decideDue()     — at the hourly tick: publish if due and < graceHours late, else missed_slot.
 * All functions are pure (clock passed in) so the tests can move time with IMA_NOW.
 */
// Dependency-free on purpose: the dashboard imports this file too (lib/actions.ts). Keep in sync with config.INSTAGRAM.
const INSTAGRAM = { postsPer24h: 25, graceHours: 3 } as const;

export interface SlotProject {
  posting_times: string[]; // ["18:00", "09:30"]
  timezone: string; // IANA
  max_posts_per_day: number;
}

export interface Occupied {
  /** ISO publish_at of posts already scheduled or published */
  publish_at: string;
}

/* ---------------------------------------------------------------- timezone helpers */

/** Offset of `tz` from UTC at instant `d`, in minutes (IST → 330). */
export function tzOffsetMinutes(tz: string, d: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(d);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return Math.round((asUtc - d.getTime()) / 60_000);
}

/** Calendar day (YYYY-MM-DD) of instant `d` in `tz`. */
export function localDay(tz: string, d: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Instant of `day` (YYYY-MM-DD) at `hhmm` in `tz`. */
export function zonedInstant(tz: string, day: string, hhmm: string): Date {
  const [y, m, dd] = day.split("-").map(Number);
  const [h, mi] = hhmm.split(":").map(Number);
  const guess = new Date(Date.UTC(y, m - 1, dd, h, mi, 0));
  const off1 = tzOffsetMinutes(tz, guess);
  const d = new Date(guess.getTime() - off1 * 60_000);
  const off2 = tzOffsetMinutes(tz, d); // DST edge: recompute once
  return off1 === off2 ? d : new Date(guess.getTime() - off2 * 60_000);
}

function addDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/* ---------------------------------------------------------------- slot planning */

export interface SlotPlan {
  publishAt: Date;
  reason: "topic_publish_at" | "next_free_slot";
}

/**
 * Next free default slot strictly after `from`, honouring max_posts_per_day (per local day) and the
 * 25 / 24 h API quota against the already occupied times. Looks up to 60 days ahead.
 */
export function nextFreeSlot(project: SlotProject, occupied: Occupied[], from: Date, opts: { minLeadMinutes?: number } = {}): Date | null {
  const times = (project.posting_times?.length ? project.posting_times : ["18:00"]).slice().sort();
  const tz = project.timezone || "Asia/Kolkata";
  const taken = occupied.map((o) => new Date(o.publish_at).getTime()).filter((t) => !Number.isNaN(t));
  const earliest = from.getTime() + (opts.minLeadMinutes ?? 0) * 60_000;
  const perDay = Math.max(1, project.max_posts_per_day || 1);
  let day = localDay(tz, from);
  for (let i = 0; i < 60; i++, day = addDays(day, 1)) {
    const dayStart = zonedInstant(tz, day, "00:00").getTime();
    const dayEnd = dayStart + 86_400_000;
    const onDay = taken.filter((t) => t >= dayStart && t < dayEnd).length;
    if (onDay >= perDay) continue;
    for (const hhmm of times) {
      const slot = zonedInstant(tz, day, hhmm);
      const t = slot.getTime();
      if (t < earliest) continue;
      if (taken.some((x) => Math.abs(x - t) < 60_000)) continue; // already a post at this slot
      const in24h = taken.filter((x) => x > t - 86_400_000 && x <= t).length;
      if (in24h >= INSTAGRAM.postsPer24h) continue;
      return slot;
    }
  }
  return null;
}

/**
 * After a render with auto-upload on. The topic's own publish_at wins when it is still in the future
 * (or within the grace window); otherwise the next free default slot.
 */
export function planPublish(project: SlotProject, topicPublishAt: string | null, occupied: Occupied[], at: Date): SlotPlan | null {
  if (topicPublishAt) {
    const want = new Date(topicPublishAt);
    const lateMs = at.getTime() - want.getTime();
    if (lateMs <= INSTAGRAM.graceHours * 3_600_000) return { publishAt: want, reason: "topic_publish_at" };
  }
  const slot = nextFreeSlot(project, occupied, at);
  return slot ? { publishAt: slot, reason: "next_free_slot" } : null;
}

/* ---------------------------------------------------------------- due decisions (hourly tick) */

export type DueDecision = { action: "wait" } | { action: "publish"; lateMinutes: number } | { action: "missed"; lateHours: number };

/** R10: publish when due and at most graceHours late; later than that → missed_slot for the operator. */
export function decideDue(publishAt: string | Date, at: Date, graceHours: number = INSTAGRAM.graceHours): DueDecision {
  const t = new Date(publishAt).getTime();
  const late = at.getTime() - t;
  if (late < 0) return { action: "wait" };
  if (late > graceHours * 3_600_000) return { action: "missed", lateHours: Math.round((late / 3_600_000) * 10) / 10 };
  return { action: "publish", lateMinutes: Math.round(late / 60_000) };
}

/** R3: how many posts may still go out in the 24 h before `at`. */
export function quotaLeft(publishedAt: string[], at: Date): number {
  const since = at.getTime() - 86_400_000;
  const used = publishedAt.filter((p) => new Date(p).getTime() > since).length;
  return Math.max(0, INSTAGRAM.postsPer24h - used);
}
