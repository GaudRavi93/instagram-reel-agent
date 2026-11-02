import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { describePayload, verifySignature } from "../instagram/webhook.js";

describe("Meta webhook receiver (E9)", () => {
  const secret = "app-secret";
  const body = JSON.stringify({ object: "instagram", entry: [{ id: "178", changes: [{ field: "comments", value: { id: "c1", media: { id: "m1" } } }] }] });

  it("accepts only a correct sha256 signature", () => {
    const good = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
    expect(verifySignature(body, good, secret)).toBe(true);
    expect(verifySignature(body + " ", good, secret)).toBe(false);
    expect(verifySignature(body, "sha256=00", secret)).toBe(false);
    expect(verifySignature(body, null, secret)).toBe(false);
  });

  it("summarises comment and message deliveries", () => {
    expect(describePayload(JSON.parse(body))).toEqual({ field: "comments", entry_id: "178" });
    expect(describePayload({ object: "instagram", entry: [{ id: "178", messaging: [{ sender: { id: "9" }, message: { text: "done" } }] }] })).toEqual({ field: "messages", entry_id: "178" });
    expect(describePayload({})).toEqual({ field: null, entry_id: null });
  });
});
