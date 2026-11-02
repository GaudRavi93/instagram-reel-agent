/**
 * B5a / E1 — server-only Instagram connect for the dashboard (OAuth dialog → long-lived token → stored
 * encrypted on the project). Mirrors agent/instagram/auth.ts without pulling the agent's deps into Next.js.
 * Two login paths, auto-detected like the agent: "facebook" when FB_PAGE_ID / FB_APP_ID is set, else "instagram".
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export type AuthMode = "facebook" | "instagram";

const e = (k: string) => {
  const v = process.env[k];
  return v && v.trim() ? v.trim() : undefined;
};

export function authMode(): AuthMode {
  const m = e("IG_AUTH_MODE");
  if (m === "facebook" || m === "instagram") return m;
  return e("FB_PAGE_ID") || e("FB_APP_ID") ? "facebook" : "instagram";
}
const appId = () => e("IG_APP_ID") ?? e("FB_APP_ID");
const appSecret = () => e("IG_APP_SECRET") ?? e("FB_APP_SECRET");
const version = () => e("IG_GRAPH_VERSION") ?? e("GRAPH_API_VERSION") ?? "v22.0";
export const redirectUri = () => e("IG_REDIRECT_URI") ?? "http://localhost:3000/api/instagram/callback";

/** What the Settings card needs to decide whether "Connect" can work. */
export function connectConfig(): { ok: boolean; mode: AuthMode; missing: string[]; redirectUri: string } {
  const missing: string[] = [];
  if (!appId()) missing.push("IG_APP_ID (or FB_APP_ID)");
  if (!appSecret()) missing.push("IG_APP_SECRET (or FB_APP_SECRET)");
  if (!e("IG_TOKEN_KEY")) missing.push("IG_TOKEN_KEY");
  return { ok: missing.length === 0, mode: authMode(), missing, redirectUri: redirectUri() };
}

const IG_SCOPES = ["instagram_business_basic", "instagram_business_content_publish", "instagram_business_manage_comments", "instagram_business_manage_insights", "instagram_business_manage_messages"];
const FB_SCOPES = ["instagram_basic", "instagram_content_publish", "instagram_manage_insights", "instagram_manage_comments", "instagram_manage_messages", "pages_messaging", "pages_manage_metadata", "pages_show_list", "pages_read_engagement", "business_management"];

export function loginUrl(state: string): string {
  if (authMode() === "facebook") {
    const u = new URL(`https://www.facebook.com/${version()}/dialog/oauth`);
    u.searchParams.set("client_id", appId()!);
    u.searchParams.set("redirect_uri", redirectUri());
    u.searchParams.set("response_type", "code");
    u.searchParams.set("scope", FB_SCOPES.join(","));
    u.searchParams.set("state", state);
    return u.toString();
  }
  const u = new URL("https://www.instagram.com/oauth/authorize");
  u.searchParams.set("client_id", appId()!);
  u.searchParams.set("redirect_uri", redirectUri());
  u.searchParams.set("response_type", "code");
  u.searchParams.set("scope", IG_SCOPES.join(","));
  u.searchParams.set("state", state);
  return u.toString();
}

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const text = await res.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  if (!res.ok) {
    const msg = typeof body === "object" && body && "error" in body ? JSON.stringify((body as { error: unknown }).error) : String(body).slice(0, 300);
    throw new Error(`HTTP ${res.status}: ${msg}`);
  }
  return body as T;
}

export interface Connected {
  igUserId: string;
  username: string;
  pageName?: string;
  accessToken: string;
  expiresAt: Date;
}

/** code → short token → long-lived token → the Instagram account it controls. */
export async function completeLogin(code: string): Promise<Connected> {
  const clean = code.replace(/#_$/, "");
  const v = version();
  if (authMode() === "facebook") {
    const x = new URL(`https://graph.facebook.com/${v}/oauth/access_token`);
    x.searchParams.set("client_id", appId()!);
    x.searchParams.set("client_secret", appSecret()!);
    x.searchParams.set("redirect_uri", redirectUri());
    x.searchParams.set("code", clean);
    const short = await getJson<{ access_token: string }>(x.toString());
    const l = new URL(`https://graph.facebook.com/${v}/oauth/access_token`);
    l.searchParams.set("grant_type", "fb_exchange_token");
    l.searchParams.set("client_id", appId()!);
    l.searchParams.set("client_secret", appSecret()!);
    l.searchParams.set("fb_exchange_token", short.access_token);
    const long = await getJson<{ access_token: string; expires_in?: number }>(l.toString());
    const expiresAt = new Date(Date.now() + (long.expires_in ?? 60 * 86400) * 1000);
    const a = new URL(`https://graph.facebook.com/${v}/me/accounts`);
    a.searchParams.set("fields", "id,name,instagram_business_account{id,username}");
    a.searchParams.set("limit", "50");
    a.searchParams.set("access_token", long.access_token);
    const pages = (await getJson<{ data: { id: string; name: string; instagram_business_account?: { id: string; username: string } }[] }>(a.toString())).data ?? [];
    const wanted = e("FB_PAGE_ID");
    const page = wanted ? pages.find((p) => p.id === wanted) : pages.find((p) => p.instagram_business_account);
    if (!page) throw new Error(wanted ? `Page ${wanted} is not among the ${pages.length} page(s) this login can see` : "no Facebook Page was granted — tick your Page in the dialog");
    if (!page.instagram_business_account) throw new Error(`Page "${page.name}" has no Instagram professional account linked`);
    return { igUserId: page.instagram_business_account.id, username: page.instagram_business_account.username, pageName: page.name, accessToken: long.access_token, expiresAt };
  }
  const short = await getJson<{ access_token: string; user_id: number | string }>("https://api.instagram.com/oauth/access_token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: appId()!, client_secret: appSecret()!, grant_type: "authorization_code", redirect_uri: redirectUri(), code: clean }),
  });
  const l = new URL("https://graph.instagram.com/access_token");
  l.searchParams.set("grant_type", "ig_exchange_token");
  l.searchParams.set("client_secret", appSecret()!);
  l.searchParams.set("access_token", short.access_token);
  const long = await getJson<{ access_token: string; expires_in: number }>(l.toString());
  const m = new URL(`https://graph.instagram.com/${v}/me`);
  m.searchParams.set("fields", "id,username");
  m.searchParams.set("access_token", long.access_token);
  const me = await getJson<{ id: string; username: string }>(m.toString());
  return { igUserId: me.id, username: me.username, accessToken: long.access_token, expiresAt: new Date(Date.now() + long.expires_in * 1000) };
}

/** Graph base for content calls made by the dashboard (comments reply / hide). */
export function graphBase(): string {
  return authMode() === "facebook" ? `https://graph.facebook.com/${version()}` : `https://graph.instagram.com/${version()}`;
}

export function decryptToken(cipherB64: string): string {
  const key = Buffer.from(e("IG_TOKEN_KEY") ?? "", "base64");
  if (key.length !== 32) throw new Error("IG_TOKEN_KEY must be 32 bytes base64");
  const buf = Buffer.from(cipherB64, "base64");
  const decipher = createDecipheriv("aes-256-gcm", key, buf.subarray(0, 12));
  decipher.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString("utf8");
}

/** Same AES-256-GCM format as agent/lib/crypto.ts: base64( iv[12] | tag[16] | data ). */
export function encryptToken(plain: string): string {
  const key = Buffer.from(e("IG_TOKEN_KEY") ?? "", "base64");
  if (key.length !== 32) throw new Error("IG_TOKEN_KEY must be 32 bytes base64 (openssl rand -base64 32)");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
}
