import { describe, expect, it } from "vitest";
import { cycleDue, normalizeInterval } from "../lib/cycle-due.js";

const at = new Date("2026-11-02T10:00:00Z");

describe("cycle interval (G1b) — is this 5-minute tick due?", () => {
  it("runs when nothing ran yet or Run now queued a request", () => {
    expect(cycleDue({ intervalMin: 60, lastStartedAt: null, queuedRequests: 0, duePublishes: 0, at }).reason).toBe("never_ran");
    expect(cycleDue({ intervalMin: 60, lastStartedAt: new Date("2026-11-02T09:58:00Z"), queuedRequests: 1, duePublishes: 0, at })).toMatchObject({ due: true, reason: "queued_request" });
  });

  it("waits until the interval elapsed, with 30 s tolerance for launchd drift", () => {
    expect(cycleDue({ intervalMin: 15, lastStartedAt: new Date("2026-11-02T09:50:00Z"), queuedRequests: 0, duePublishes: 0, at })).toMatchObject({ due: false, reason: "too_soon", next_at: "2026-11-02T10:05:00.000Z" });
    expect(cycleDue({ intervalMin: 15, lastStartedAt: new Date("2026-11-02T09:45:20Z"), queuedRequests: 0, duePublishes: 0, at }).due).toBe(true);
    expect(cycleDue({ intervalMin: 60, lastStartedAt: new Date("2026-11-02T09:00:00Z"), queuedRequests: 0, duePublishes: 0, at })).toMatchObject({ due: true, reason: "interval_elapsed" });
  });

  it("a scheduled Reel whose time has come wakes the cycle regardless of the interval", () => {
    expect(cycleDue({ intervalMin: 60, lastStartedAt: new Date("2026-11-02T09:55:00Z"), queuedRequests: 0, duePublishes: 1, at })).toMatchObject({ due: true, reason: "publish_due" });
  });

  it("only accepts the offered intervals, else 60", () => {
    expect(normalizeInterval(15)).toBe(15);
    expect(normalizeInterval("30")).toBe(30);
    expect(normalizeInterval(7)).toBe(60);
    expect(normalizeInterval(undefined)).toBe(60);
  });
});
