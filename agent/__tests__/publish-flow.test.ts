import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSupabase } from "./fake-supabase.js";

// Phase 0 fallback connection + mock Instagram, and a fixed clock
process.env.IMA_MOCK = "1";
process.env.IG_USER_ID = "178";
process.env.IG_ACCESS_TOKEN = "mock-token";
process.env.IMA_NOW = "2026-10-30T12:00:00Z"; // 17:30 IST

let fake = fakeSupabase({ projects: [], topics: [], run_logs: [] });
vi.mock("../lib/supabase.js", () => ({ supabase: () => fake, uploadFile: async () => ({ path: "x", publicUrl: "mock://x" }) }));

const { publishDue, autoSchedule, setSchedule } = await import("../instagram/publish-due.js");

const project = { id: "p1", slug: "demo", name: "Demo", status: "active", auto_upload: true, posting_times: ["18:00"], timezone: "Asia/Kolkata", max_posts_per_day: 1, ig_user_id: null, ig_username: null, ig_token_ciphertext: null, ig_token_expires_at: null };
const script = { title: "t", hook: "h", scenes: [], caption: "cap", hashtags: ["a"], cta: "c" };
const topic = (over: Record<string, unknown>) => ({ id: "t1", project_id: "p1", title: "Reel one", status: "scheduled", publish_at: null, auto_upload: null, script, caption_final: null, video_url: "mock://v.mp4", cover_url: null, ig_container_id: null, ig_media_id: null, published_at: null, status_reason: null, ...over });

beforeEach(() => {
  fake = fakeSupabase({ projects: [{ ...project }], topics: [], run_logs: [] });
});

describe("post:publish-due state machine (SRS 6.3, R10, R11)", () => {
  it("publishes a post that is due and inside the grace window, storing media id + permalink", async () => {
    fake._db.topics.push(topic({ publish_at: "2026-10-30T11:30:00Z" })); // 30 min late
    const r = await publishDue();
    expect(r.published).toHaveLength(1);
    const t = fake._db.topics[0];
    expect(t.status).toBe("published");
    expect(t.ig_media_id).toMatch(/^mock-media-/);
    expect(t.ig_container_id).toMatch(/^mock-container-/);
    expect(t.published_at).toBe("2026-10-30T12:00:00.000Z");
    expect(t.caption_final).toBe("cap\n\n#a");
  });

  it("sends a post that is more than 3 h late back to rendered with missed_slot (no container created)", async () => {
    fake._db.topics.push(topic({ publish_at: "2026-10-30T08:00:00Z" })); // 4 h late
    const r = await publishDue();
    expect(r.missed).toHaveLength(1);
    expect(fake._db.topics[0]).toMatchObject({ status: "rendered", status_reason: "missed_slot", ig_container_id: null });
  });

  it("leaves future posts alone", async () => {
    fake._db.topics.push(topic({ publish_at: "2026-10-30T13:00:00Z" }));
    const r = await publishDue();
    expect(r).toMatchObject({ published: [], missed: [], waiting: 1 });
    expect(fake._db.topics[0].status).toBe("scheduled");
  });

  it("dry-run finishes the container but never publishes; the post stays scheduled with a note", async () => {
    fake._db.topics.push(topic({ publish_at: "2026-10-30T11:50:00Z" }));
    const r = await publishDue({ dryRun: true });
    expect(r.published[0].dryRun).toBe(true);
    expect(fake._db.topics[0].status).toBe("scheduled");
    expect(String(fake._db.topics[0].status_reason)).toMatch(/^dry-run/);
    expect(fake._db.topics[0].ig_media_id).toBeNull();
  });

  it("resumes a stored container on retry instead of creating a second one (idempotent)", async () => {
    fake._db.topics.push(topic({ status: "publishing", publish_at: "2026-10-30T11:50:00Z", ig_container_id: "mock-container-OLD" }));
    const r = await publishDue();
    expect(r.published).toHaveLength(1);
    expect(fake._db.topics[0].ig_container_id).toBe("mock-container-OLD");
    expect(fake._db.topics[0].status).toBe("published");
  });

  it("stops at the 25 posts / 24 h quota", async () => {
    for (let i = 0; i < 25; i++) fake._db.topics.push(topic({ id: `done${i}`, status: "published", publish_at: "2026-10-30T01:00:00Z", published_at: "2026-10-30T01:00:00Z" }));
    fake._db.topics.push(topic({ id: "late", publish_at: "2026-10-30T11:50:00Z" }));
    const r = await publishDue();
    expect(r.published).toHaveLength(0);
    expect(r.errors[0]).toMatch(/quota/);
    expect(fake._db.topics.find((t) => t.id === "late")!.status).toBe("scheduled");
  });
});

describe("auto-schedule after a render (SRS 6.2)", () => {
  it("auto-upload on → next free default slot (18:00 IST today is still ahead at 17:30)", async () => {
    fake._db.topics.push(topic({ status: "rendered" }));
    const r = await autoSchedule("t1");
    expect(r).toMatchObject({ status: "scheduled", reason: "next_free_slot", publish_at: "2026-10-30T12:30:00.000Z" });
  });

  it("keeps the topic's own publish_at when it is still ahead", async () => {
    fake._db.topics.push(topic({ status: "rendered", publish_at: "2026-11-02T04:00:00Z" }));
    const r = await autoSchedule("t1");
    expect(r).toMatchObject({ status: "scheduled", reason: "topic_publish_at", publish_at: "2026-11-02T04:00:00.000Z" });
  });

  it("topic override off → stays rendered for the operator", async () => {
    fake._db.topics.push(topic({ status: "rendered", auto_upload: false }));
    const r = await autoSchedule("t1");
    expect(r.status).toBe("rendered");
    expect(fake._db.topics[0].status).toBe("rendered");
  });

  it("skips a slot already taken by another scheduled post (max 1 / day)", async () => {
    fake._db.topics.push(topic({ id: "other", status: "scheduled", publish_at: "2026-10-30T12:30:00Z" }));
    fake._db.topics.push(topic({ status: "rendered" }));
    const r = await autoSchedule("t1");
    expect(r.publish_at).toBe("2026-10-31T12:30:00.000Z");
  });
});

describe("operator scheduling (6.2a)", () => {
  it("publish now / at a time / unschedule", async () => {
    fake._db.topics.push(topic({ status: "rendered" }));
    expect((await setSchedule("t1", "now")).publish_at).toBe("2026-10-30T12:00:00.000Z");
    expect((await setSchedule("t1", "2026-11-01T10:00:00Z")).reason).toBe("operator_time");
    expect((await setSchedule("t1", null, { clear: true })).status).toBe("rendered");
    await expect(setSchedule("t1", "nonsense")).rejects.toThrow(/bad time/);
  });
});
