/**
 * C15 — retry helper (R6): 3 attempts, back-off 2 s · 8 s · 30 s, honours Retry-After.
 * Only retries errors flagged `retryable` (network, 429, 5xx). 4xx other than 429 fail at once.
 */
import { sleep } from "./clock.js";

export class HttpError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly body?: unknown,
    public readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "HttpError";
  }
  get retryable(): boolean {
    return this.status === 429 || this.status >= 500;
  }
}

export interface RetryOptions {
  attempts?: number;
  /** back-off per attempt in ms; last value repeats */
  delaysMs?: number[];
  label?: string;
  onRetry?: (err: unknown, attempt: number, delayMs: number) => void;
  /** test hook */
  sleepFn?: (ms: number) => Promise<void>;
}

export const DEFAULT_DELAYS = [2_000, 8_000, 30_000];

export function isRetryable(err: unknown): boolean {
  if (err instanceof HttpError) return err.retryable;
  if (err && typeof err === "object" && "code" in err) {
    const code = String((err as { code: unknown }).code);
    return ["ECONNRESET", "ETIMEDOUT", "ECONNREFUSED", "EAI_AGAIN", "UND_ERR_SOCKET", "UND_ERR_CONNECT_TIMEOUT"].includes(code);
  }
  if (err instanceof TypeError && /fetch failed/i.test(err.message)) return true;
  return false;
}

export async function withRetry<T>(fn: () => Promise<T>, opts: RetryOptions = {}): Promise<T> {
  const attempts = opts.attempts ?? 3;
  const delays = opts.delaysMs ?? DEFAULT_DELAYS;
  const doSleep = opts.sleepFn ?? sleep;
  let lastErr: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt === attempts || !isRetryable(err)) break;
      let delay = delays[Math.min(attempt - 1, delays.length - 1)];
      if (err instanceof HttpError && err.retryAfterMs) delay = Math.max(delay, err.retryAfterMs);
      opts.onRetry?.(err, attempt, delay);
      await doSleep(delay);
    }
  }
  throw lastErr;
}

/** Never let tokens/secrets reach logs or run_logs through an error message. */
export function redact(s: string): string {
  return s.replace(/((?:access_token|client_secret|fb_exchange_token|xi-api-key)=)[^&\s"']+/gi, "$1***");
}

/** fetch wrapper that turns non-2xx into HttpError (with Retry-After) so withRetry can decide. */
export async function fetchJson<T = unknown>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const text = await res.text();
  let body: unknown = text;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    /* keep text */
  }
  if (!res.ok) {
    const ra = res.headers.get("retry-after");
    const retryAfterMs = ra ? (Number.isNaN(Number(ra)) ? undefined : Number(ra) * 1000) : undefined;
    throw new HttpError(`${init?.method ?? "GET"} ${redact(url)} → ${res.status}: ${text.slice(0, 300)}`, res.status, body, retryAfterMs);
  }
  return body as T;
}
