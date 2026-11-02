import { describe, expect, it } from "vitest";
import { AUTOMATION_DEFAULTS, describeAutomation, parseAutomation, planActions, renderTemplate, validateAutomation, type CommentAutomation } from "../instagram/auto-reply-rules.js";

const base: CommentAutomation = { ...AUTOMATION_DEFAULTS, enabled: true, reply_text: "Thanks {username}!", dm_text: "Link for {username}: https://x.y", dm_public_reply: "Sent you a DM 📩", follow_text: "Follow first, {username}", follow_reminder_text: "Still not following, {username}" };
const comment = { username: "maya", text: "link please" };

describe("comment automation (E8) — settings", () => {
  it("parses the jsonb column with defaults and treats {} as off", () => {
    expect(parseAutomation({}).enabled).toBe(false);
    expect(parseAutomation(null).mode).toBe("reply");
    expect(parseAutomation({ enabled: true, mode: "dm", require_follow: true })).toMatchObject({ enabled: true, mode: "dm", require_follow: true, dm_text: AUTOMATION_DEFAULTS.dm_text });
    expect(parseAutomation({ mode: "sms" }).mode).toBe("reply");
  });

  it("validates only what the chosen mode needs", () => {
    expect(validateAutomation({ ...base, enabled: false, reply_text: "" })).toBeNull();
    expect(validateAutomation({ ...base, reply_text: " " })).toMatch(/Reply text/);
    expect(validateAutomation({ ...base, mode: "dm", dm_text: "" })).toMatch(/DM text/);
    expect(validateAutomation({ ...base, mode: "dm", require_follow: true, follow_text: "" })).toMatch(/Follow first/);
    expect(validateAutomation({ ...base, mode: "dm", require_follow: false, follow_text: "" })).toBeNull();
    expect(validateAutomation({ ...base, reply_text: "x".repeat(1001) })).toMatch(/1000/);
    expect(validateAutomation({ ...base, mode: "dm", require_follow: true, follow_reminder_text: "" })).toBeNull(); // blank reminder = silent, allowed
  });

  it("fills {username} and falls back when the commenter has none", () => {
    expect(renderTemplate("Hi {username}, {username}!", { username: "maya" })).toBe("Hi maya, maya!");
    expect(renderTemplate("Hi {username}", { username: null })).toBe("Hi there");
  });
});

describe("comment automation — decision per comment", () => {
  it("replies publicly in reply mode", () => {
    expect(planActions(base, comment, "brand", "unknown")).toEqual([{ type: "reply", text: "Thanks maya!" }]);
  });

  it("never answers the account's own comments, empty comments, or when disabled", () => {
    expect(planActions(base, { username: "Brand", text: "thanks all" }, "brand", "unknown")).toEqual([{ type: "skip", reason: "own_comment" }]);
    expect(planActions(base, { username: "x", text: " " }, "brand", "unknown")).toEqual([{ type: "skip", reason: "empty" }]);
    expect(planActions({ ...base, enabled: false }, comment, "brand", "unknown")).toEqual([{ type: "skip", reason: "disabled" }]);
  });

  it("DM mode sends the DM first, then the public note; no note when blank", () => {
    expect(planActions({ ...base, mode: "dm" }, comment, "brand", "unknown")).toEqual([
      { type: "private_reply", text: "Link for maya: https://x.y", dm_status: "sent" },
      { type: "reply", text: "Sent you a DM 📩" },
    ]);
    expect(planActions({ ...base, mode: "dm", dm_public_reply: "  " }, comment, "brand", "unknown")).toHaveLength(1);
  });

  it("follow gate: followers get the DM, everyone else (incl. unknown) gets the follow-first message", () => {
    const gated = { ...base, mode: "dm" as const, require_follow: true };
    expect(planActions(gated, comment, "brand", "following")[0]).toEqual({ type: "private_reply", text: "Link for maya: https://x.y", dm_status: "sent" });
    expect(planActions(gated, comment, "brand", "not_following")[0]).toEqual({ type: "private_reply", text: "Follow first, maya", dm_status: "follow_pending" });
    expect(planActions(gated, comment, "brand", "unknown")[0]).toMatchObject({ dm_status: "follow_pending" });
  });

  it("describes the mode for the popup", () => {
    expect(describeAutomation({ ...base, enabled: false })).toBe("Off");
    expect(describeAutomation(base)).toBe("Auto-reply publicly");
    expect(describeAutomation({ ...base, mode: "dm", require_follow: true })).toMatch(/follow first/);
  });
});
