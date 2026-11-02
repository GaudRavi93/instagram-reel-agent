import { describe, expect, it } from "vitest";
import { parseInsights, snapshotDue, windowDay } from "../instagram/insights.js";
import { expiryDue } from "../cleanup/expired.js";
import { computeObservations, renderReport, type PostSnap } from "../report/daily.js";

const IST = "Asia/Kolkata";
const published = "2026-10-30T04:21:00Z"; // 09:51 IST

describe("insights timing (7.1 / 7.2) — driven by the clock, as IMA_NOW would", () => {
  it("waits 24 h for the first snapshot, then one per local day, then stops after the window", () => {
    expect(snapshotDue(published, null, new Date("2026-10-30T20:00:00Z"), IST).due).toBe(false); // 15.6 h old
    const d1 = snapshotDue(published, null, new Date("2026-10-31T05:00:00Z"), IST); // 24.6 h
    expect(d1).toEqual({ due: true, reason: "first snapshot (24 h)" });
    // same local day again → no
    expect(snapshotDue(published, "2026-10-31T05:00:00Z", new Date("2026-10-31T12:00:00Z"), IST).due).toBe(false);
    // next local day → daily refresh (00:30 IST on 1 Nov is 19:00Z on 31 Oct)
    expect(snapshotDue(published, "2026-10-31T05:00:00Z", new Date("2026-10-31T19:00:00Z"), IST)).toEqual({ due: true, reason: "daily refresh" });
    // day 9 → outside
    expect(snapshotDue(published, "2026-11-06T05:00:00Z", new Date("2026-11-08T10:00:00Z"), IST).due).toBe(false);
  });

  it("numbers the window days 1…7", () => {
    expect(windowDay(published, new Date("2026-10-30T10:00:00Z"))).toBe(1);
    expect(windowDay(published, new Date("2026-10-31T05:00:00Z"))).toBe(2);
    expect(windowDay(published, new Date("2026-11-05T05:00:00Z"))).toBe(7);
  });

  it("parses Graph insights, converts watch time ms → s and stores null for missing metrics (R7)", () => {
    const snap = parseInsights({
      data: [
        { name: "views", values: [{ value: 1200 }] },
        { name: "reach", total_value: { value: 900 } },
        { name: "saved", values: [{ value: 7 }] },
        { name: "ig_reels_avg_watch_time", values: [{ value: 8450 }] },
      ],
    });
    expect(snap).toMatchObject({ views: 1200, reach: 900, saves: 7, avg_watch_time_s: 8.45, likes: null, comments: null, total_watch_time_s: null });
  });
});

describe("day-7 cleanup (6.5)", () => {
  it("expires exactly from day 7 and never twice", () => {
    expect(expiryDue(published, null, new Date("2026-11-05T04:00:00Z"))).toBe(false); // 6 d 23.6 h
    expect(expiryDue(published, null, new Date("2026-11-06T04:21:00Z"))).toBe(true); // 7 d
    expect(expiryDue(published, "2026-11-06T04:21:00Z", new Date("2026-11-10T00:00:00Z"))).toBe(false);
    expect(expiryDue(null, null, new Date())).toBe(false);
  });
});

describe("daily report (7.4 / 7.5)", () => {
  const post = (id: string, title: string, views: number, extra: Partial<PostSnap["latest"]> = {}, hook = `${title} hook`): PostSnap => ({
    id,
    title,
    hook,
    status: "published",
    published_at: published,
    permalink: `https://instagram.com/reel/${id}/`,
    day: 2,
    latest: { captured_at: "2026-10-31T05:00:00Z", views, reach: views - 100, likes: 10, comments: 1, shares: 0, saves: 0, avg_watch_time_s: 6, ...extra },
    first_views: views,
    snapshots: 1,
  });

  it("derives observations and what-worked candidates from the snapshots", () => {
    const { observations, what_worked } = computeObservations([post("a", "Pitch deck", 3000, { saves: 12 }), post("b", "AI Canvas", 600), post("c", "Undo", 800, { avg_watch_time_s: 11 })]);
    expect(observations.join(" ")).toContain('best: "Pitch deck" (3,000 views');
    expect(observations.join(" ")).toContain("Longest average watch time: \"Undo\" (11 s)");
    expect(observations.join(" ")).toContain("Most saved: \"Pitch deck\"");
    expect(what_worked[0]).toContain("Pitch deck hook");
  });

  it("renders a markdown body with the sections the Report page shows", () => {
    const active = [post("a", "Pitch deck", 3000)];
    const md = renderReport({ project: { slug: "x", name: "ByDesign", timezone: IST }, date: "2026-10-31", new_posts: [], first_insights: active, expired: [], active, observations: ["obs"], what_worked: ["ww"] }, ["Claude says hi"]);
    expect(md).toContain("# ByDesign — daily report 2026-10-31");
    expect(md).toContain("## First 24 h");
    expect(md).toContain("| Pitch deck | 3,000 |");
    expect(md).toContain("- Claude says hi");
    expect(md).toContain("## What worked");
  });
});
