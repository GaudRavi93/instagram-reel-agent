/**
 * H5 — one Reel's whole life on a moving clock: published → first insights at 24 h → one snapshot per
 * day → day-7 cleanup → nothing after. Instagram and the database are faked; the clock is a variable.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSupabase } from "./fake-supabase.js";

process.env.IMA_MOCK = "1";
process.env.IG_USER_ID = "178";
process.env.IG_ACCESS_TOKEN = "mock-token";
process.env.PROJECTS_DIR = "/tmp/ima-test-projects";

let clock = new Date("2026-10-30T04:21:00Z");
vi.mock("../lib/clock.js", () => ({ now: () => clock, hoursBetween: (a: Date, b: Date) => (b.getTime() - a.getTime()) / 3_600_000, addHours: (d: Date, h: number) => new Date(d.getTime() + h * 3_600_000), sleep: async () => {} }));

let fake = fakeSupabase({ projects: [], topics: [], post_insights: [], post_comments: [], daily_reports: [] });
vi.mock("../lib/supabase.js", () => ({ supabase: () => fake }));

let views = 0;
vi.mock("../lib/retry.js", async (orig) => {
  const real = (await orig()) as Record<string, unknown>;
  return {
    ...real,
    withRetry: (fn: () => Promise<unknown>) => fn(),
    fetchJson: async (url: string) => {
      if (url.includes("/insights")) return { data: [{ name: "views", values: [{ value: views }] }, { name: "reach", values: [{ value: Math.round(views * 0.8) }] }, { name: "ig_reels_avg_watch_time", values: [{ value: 7200 }] }] };
      if (url.includes("/comments")) return { data: [{ id: "c1", text: "nice", username: "fan", timestamp: "2026-10-31T01:00:00+0000" }] };
      return { like_count: 3, comments_count: 1 };
    },
  };
});

const { fetchInsights } = await import("../instagram/insights.js");
const { fetchComments } = await import("../instagram/comments.js");
const { cleanupExpired } = await import("../cleanup/expired.js");
const { reportData } = await import("../report/daily.js");

const project = { id: "p1", slug: "demo", name: "Demo", status: "active", timezone: "Asia/Kolkata", keep_local_video: false, ig_user_id: "178", ig_username: "demo", ig_token_ciphertext: null, ig_token_expires_at: null, auto_upload: false, posting_times: ["18:00"], max_posts_per_day: 1 };
const reel = { id: "r1", project_id: "p1", title: "Pitch deck", script: { hook: "You said 3pm" }, status: "published", published_at: "2026-10-30T04:21:00Z", permalink: "https://instagram.com/reel/x/", ig_media_id: "m1", video_storage_path: "demo/r1.mp4", video_local_path: null, video_deleted_at: null, video_url: "u", cover_url: "c" };

beforeEach(() => {
  fake = fakeSupabase({ projects: [{ ...project }], topics: [{ ...reel }], post_insights: [], post_comments: [], daily_reports: [] });
  clock = new Date("2026-10-30T04:21:00Z");
  views = 0;
});

const tick = (iso: string, v: number) => {
  clock = new Date(iso);
  views = v;
};

describe("a Reel's 7-day life on the IMA_NOW clock", () => {
  it("24 h rule → daily snapshots → expiry on day 7 → nothing after", async () => {
    // 10 h after posting: too early
    tick("2026-10-30T14:21:00Z", 50);
    expect((await fetchInsights()).fetched).toHaveLength(0);

    // day 2 morning (IST): first snapshot
    tick("2026-10-31T05:00:00Z", 400);
    let r = await fetchInsights();
    expect(r.fetched).toHaveLength(1);
    expect(fake._db.post_insights).toHaveLength(1);
    expect(fake._db.post_insights[0]).toMatchObject({ views: 400, reach: 320, likes: 3, comments: 1, avg_watch_time_s: 7.2 });

    // same local day, hourly tick again: no duplicate
    tick("2026-10-31T09:00:00Z", 450);
    expect((await fetchInsights()).skipped).toBe(1);
    expect(fake._db.post_insights).toHaveLength(1);

    // comments arrive
    expect((await fetchComments()).upserted).toBe(1);
    expect(fake._db.post_comments[0]).toMatchObject({ ig_comment_id: "c1", username: "fan" });

    // days 3..7: one per day
    for (const [day, v] of [
      ["2026-11-01", 900],
      ["2026-11-02", 1200],
      ["2026-11-03", 1300],
      ["2026-11-04", 1350],
      ["2026-11-05", 1380],
    ] as const) {
      tick(`${day}T03:00:00Z`, v);
      await fetchInsights();
    }
    expect(fake._db.post_insights).toHaveLength(6);

    // the report sees the window data
    const [d] = await reportData("demo");
    expect(d.active[0]).toMatchObject({ title: "Pitch deck", day: 6, snapshots: 6 }); // 5 d 22 h after posting
    expect(d.active[0].latest?.views).toBe(1380);

    // day 7 exactly: cleanup fires once
    tick("2026-11-06T04:21:00Z", 1400);
    const c1 = await cleanupExpired();
    expect(c1.deleted).toHaveLength(1);
    expect(fake._db.topics[0]).toMatchObject({ status: "expired", video_url: null, cover_url: null });
    expect(fake._db.topics[0].video_deleted_at).toBe("2026-11-06T04:21:00.000Z");
    expect((await cleanupExpired()).deleted).toHaveLength(0);

    // day 8: last allowed snapshot (window + 1), day 9: outside
    tick("2026-11-07T03:00:00Z", 1410);
    expect((await fetchInsights()).fetched).toHaveLength(1);
    tick("2026-11-08T03:00:00Z", 1420);
    expect((await fetchInsights()).fetched).toHaveLength(0);
    expect(fake._db.post_insights).toHaveLength(7);
  });
});
