import { describe, expect, it } from "vitest";
import { describeRun, pickNew, pruneState, webhookRequest, type Alert } from "../alerts.js";

const a = (key: string): Alert => ({ kind: "run_failed", key, title: "Run failed", body: "x" });

describe("alerts (G5)", () => {
  it("delivers each alert once — keys already notified are skipped", () => {
    const state = { notified: { "run:1": "2026-10-29T06:00:00Z" } };
    expect(pickNew([a("run:1"), a("run:2")], state).map((x) => x.key)).toEqual(["run:2"]);
  });

  it("forgets keys after 7 days so a re-raised problem alerts again", () => {
    const at = new Date("2026-10-29T12:00:00Z");
    const state = { notified: { old: "2026-10-20T12:00:00Z", recent: "2026-10-28T12:00:00Z" } };
    expect(Object.keys(pruneState(state, at).notified)).toEqual(["recent"]);
  });

  it("describes a run from its summary and first error", () => {
    expect(describeRun({ kind: "hourly", status: "partial", summary: { scripts_written: 2, reels_rendered: 1, errors: ["render: topic A lint", "render: topic B"] } })).toBe("hourly run partial: 2 scripts, 1 rendered — render: topic A lint (+1 more)");
    expect(describeRun({ kind: "hourly", status: "failed", summary: {}, error: "database unreachable" })).toBe("hourly run failed: nothing done — database unreachable");
  });

  it("formats the webhook per channel", () => {
    const alert: Alert = { kind: "question", key: "q", title: "Claude has a question", body: "about X" };
    const ntfy = webhookRequest("https://ntfy.sh/t", "ntfy", alert);
    expect(ntfy.init.body).toBe("about X");
    expect((ntfy.init.headers as Record<string, string>).Title).toBe("Claude has a question");
    const slack = webhookRequest("https://hooks.slack.com/x", "slack", alert);
    expect(JSON.parse(slack.init.body as string)).toEqual({ text: "*Claude has a question*\nabout X" });
    const discord = webhookRequest("https://discord.com/api/webhooks/x", "discord", alert);
    expect(JSON.parse(discord.init.body as string).content).toContain("about X");
    const json = webhookRequest("https://example.com/hook", "json", alert);
    expect(JSON.parse(json.init.body as string).kind).toBe("question");
  });

  it("marks failed runs and scheduler problems as high priority on ntfy", () => {
    const h = webhookRequest("https://ntfy.sh/t", "ntfy", a("k")).init.headers as Record<string, string>;
    expect(h.Priority).toBe("high");
    const q = webhookRequest("https://ntfy.sh/t", "ntfy", { kind: "question", key: "q", title: "t", body: "b" }).init.headers as Record<string, string>;
    expect(q.Priority).toBe("default");
  });
});
