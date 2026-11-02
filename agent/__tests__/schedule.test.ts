import { describe, expect, it } from "vitest";
import { decideDue, localDay, nextFreeSlot, planPublish, quotaLeft, tzOffsetMinutes, zonedInstant } from "../instagram/schedule.js";
import { publishReel } from "../instagram/publish.js";

const IST = "Asia/Kolkata";
const project = { posting_times: ["18:00"], timezone: IST, max_posts_per_day: 1 };

describe("timezone helpers", () => {
  it("knows IST is UTC+5:30 and converts local slots to instants", () => {
    const d = new Date("2026-10-29T06:00:00Z");
    expect(tzOffsetMinutes(IST, d)).toBe(330);
    expect(localDay(IST, d)).toBe("2026-10-29");
    expect(zonedInstant(IST, "2026-10-29", "18:00").toISOString()).toBe("2026-10-29T12:30:00.000Z");
    // 00:30 IST on the 30th is still the 29th in UTC
    expect(localDay(IST, new Date("2026-10-29T19:00:00Z"))).toBe("2026-10-30");
  });
});

describe("nextFreeSlot (E5)", () => {
  it("picks today's default slot when it is still ahead", () => {
    const at = new Date("2026-10-29T06:00:00Z"); // 11:30 IST
    expect(nextFreeSlot(project, [], at)!.toISOString()).toBe("2026-10-29T12:30:00.000Z");
  });

  it("moves to tomorrow once today's slot has passed", () => {
    const at = new Date("2026-10-29T13:00:00Z"); // 18:30 IST
    expect(nextFreeSlot(project, [], at)!.toISOString()).toBe("2026-10-30T12:30:00.000Z");
  });

  it("skips days that already have max_posts_per_day posts", () => {
    const at = new Date("2026-10-29T06:00:00Z");
    const occupied = [{ publish_at: "2026-10-29T12:30:00.000Z" }];
    expect(nextFreeSlot(project, occupied, at)!.toISOString()).toBe("2026-10-30T12:30:00.000Z");
  });

  it("uses the second posting time when max/day allows it", () => {
    const at = new Date("2026-10-29T06:00:00Z");
    const two = { ...project, posting_times: ["18:00", "09:30"], max_posts_per_day: 2 };
    const occupied = [{ publish_at: "2026-10-29T12:30:00.000Z" }];
    // 09:30 IST already passed (it is 11:30), 18:00 taken → tomorrow 09:30
    expect(nextFreeSlot(two, occupied, at)!.toISOString()).toBe("2026-10-30T04:00:00.000Z");
  });

  it("respects the 25 posts / 24 h API quota", () => {
    const at = new Date("2026-10-29T06:00:00Z");
    const many = { ...project, posting_times: ["17:00", "18:00"], max_posts_per_day: 25 };
    const occupied = Array.from({ length: 25 }, (_, i) => ({ publish_at: new Date(Date.UTC(2026, 9, 29, 0, i)).toISOString() }));
    const slot = nextFreeSlot(many, occupied, at)!;
    // every slot before 00:24 + 24 h is blocked; first free one is the next day 17:00 IST
    expect(slot.toISOString()).toBe("2026-10-30T11:30:00.000Z");
  });
});

describe("planPublish / decideDue (R10)", () => {
  it("keeps the topic's own publish_at when it is in the future", () => {
    const at = new Date("2026-10-29T06:00:00Z");
    const plan = planPublish(project, "2026-10-31T04:02:00Z", [], at)!;
    expect(plan.reason).toBe("topic_publish_at");
    expect(plan.publishAt.toISOString()).toBe("2026-10-31T04:02:00.000Z");
  });

  it("falls back to the next free slot when the topic's time is more than 3 h gone", () => {
    const at = new Date("2026-10-29T06:00:00Z");
    const plan = planPublish(project, "2026-10-29T01:00:00Z", [], at)!;
    expect(plan.reason).toBe("next_free_slot");
  });

  it("publishes inside the grace window and marks missed_slot after it", () => {
    const due = "2026-10-29T12:30:00Z";
    expect(decideDue(due, new Date("2026-10-29T12:00:00Z"))).toEqual({ action: "wait" });
    expect(decideDue(due, new Date("2026-10-29T14:30:00Z"))).toEqual({ action: "publish", lateMinutes: 120 });
    expect(decideDue(due, new Date("2026-10-29T16:00:00Z"))).toEqual({ action: "missed", lateHours: 3.5 });
  });

  it("counts the quota over a rolling 24 h", () => {
    const at = new Date("2026-10-29T12:00:00Z");
    const posts = [...Array.from({ length: 24 }, () => "2026-10-29T11:00:00Z"), "2026-10-28T11:00:00Z"];
    expect(quotaLeft(posts, at)).toBe(1);
  });
});

describe("publishReel idempotency (H3, mock)", () => {
  it("resumes the stored container instead of creating a second one", async () => {
    process.env.IMA_MOCK = "1";
    const seen: string[] = [];
    const first = await publishReel({ igUserId: "x", accessToken: "x", videoUrl: "mock://v", caption: "c", dryRun: true, onContainer: (id) => void seen.push(id) });
    expect(first.dryRun).toBe(true);
    expect(first.mediaId).toBeNull();
    const retry = await publishReel({ igUserId: "x", accessToken: "x", videoUrl: "mock://v", caption: "c", resumeContainerId: first.containerId, onContainer: (id) => void seen.push(id) });
    expect(retry.containerId).toBe(first.containerId);
    expect(seen).toEqual([first.containerId, first.containerId]);
    expect(retry.mediaId).toMatch(/^mock-media-/);
    delete process.env.IMA_MOCK;
  });
});
