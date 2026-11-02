import { describe, expect, it } from "vitest";
import { shouldKick, type WorkSnapshot } from "../watch.js";

const idle: WorkSnapshot = { open_requests: 0, pending: 0, approved: 0, publish_due: 0, next_publish_at: null, running: false };

describe("watcher (G1c) — when to start a cycle", () => {
  it("starts for a run request, a due publish, an approved topic or a pending topic", () => {
    expect(shouldKick({ ...idle, open_requests: 1 }).kick).toBe(true);
    expect(shouldKick({ ...idle, publish_due: 1 }).why).toMatch(/due to publish/);
    expect(shouldKick({ ...idle, approved: 2 }).why).toMatch(/render/);
    expect(shouldKick({ ...idle, pending: 3 }).why).toMatch(/scripts/);
  });
  it("stays quiet when nothing is waiting or a cycle is already running", () => {
    expect(shouldKick(idle).kick).toBe(false);
    expect(shouldKick({ ...idle, pending: 3, running: true })).toMatchObject({ kick: false, why: expect.stringMatching(/running/) });
  });
});
