import { describe, expect, it } from "vitest";
import { decrypt, encrypt } from "../lib/crypto.js";
import { HttpError, withRetry } from "../lib/retry.js";
import { isUuid } from "../render/finalize.js";

describe("retry", () => {
  const noSleep = async () => {};

  it("retries retryable errors up to 3 times with 2s/8s/30s back-off", async () => {
    const delays: number[] = [];
    let calls = 0;
    const r = await withRetry(
      async () => {
        calls++;
        if (calls < 3) throw new HttpError("boom", 503);
        return "ok";
      },
      { sleepFn: noSleep, onRetry: (_e, _a, d) => delays.push(d) },
    );
    expect(r).toBe("ok");
    expect(calls).toBe(3);
    expect(delays).toEqual([2000, 8000]);
  });

  it("gives up after the last attempt", async () => {
    let calls = 0;
    await expect(
      withRetry(async () => {
        calls++;
        throw new HttpError("down", 500);
      }, { sleepFn: noSleep }),
    ).rejects.toThrow("down");
    expect(calls).toBe(3);
  });

  it("does not retry 4xx (except 429) and honours Retry-After", async () => {
    let calls = 0;
    await expect(
      withRetry(async () => {
        calls++;
        throw new HttpError("bad request", 400);
      }, { sleepFn: noSleep }),
    ).rejects.toThrow();
    expect(calls).toBe(1);

    const delays: number[] = [];
    calls = 0;
    await withRetry(
      async () => {
        calls++;
        if (calls === 1) throw new HttpError("slow down", 429, undefined, 12_000);
        return 1;
      },
      { sleepFn: noSleep, onRetry: (_e, _a, d) => delays.push(d) },
    );
    expect(delays).toEqual([12_000]);
  });
});

describe("crypto", () => {
  const key = Buffer.alloc(32, 7).toString("base64");

  it("round-trips and rejects tampering", () => {
    const c = encrypt("IGQVJ-token", key);
    expect(decrypt(c, key)).toBe("IGQVJ-token");
    expect(encrypt("IGQVJ-token", key)).not.toBe(c); // random IV
    const tampered = Buffer.from(c, "base64");
    tampered[tampered.length - 1] ^= 1;
    expect(() => decrypt(tampered.toString("base64"), key)).toThrow();
  });

  it("requires a 32-byte key", () => {
    expect(() => encrypt("x", Buffer.alloc(16).toString("base64"))).toThrow(/32 bytes/);
  });
});

describe("isUuid", () => {
  it("tells DB topic ids from local fixture ids", () => {
    expect(isUuid("3f2b1c8e-9a4d-4e6f-8b1a-2c3d4e5f6a7b")).toBe(true);
    expect(isUuid("skeleton-0001")).toBe(false);
  });
});

describe("redact", () => {
  it("masks tokens and secrets in URLs that end up in error messages", async () => {
    const { redact } = await import("../lib/retry.js");
    expect(redact("https://graph.facebook.com/v26.0/me/accounts?fields=id&access_token=EAAWabc123&limit=50")).toBe("https://graph.facebook.com/v26.0/me/accounts?fields=id&access_token=***&limit=50");
    expect(redact("client_secret=shh&fb_exchange_token=tok")).toBe("client_secret=***&fb_exchange_token=***");
  });
});
