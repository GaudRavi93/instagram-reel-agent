/**
 * E1 — Instagram auth, two login paths (IG_AUTH_MODE, auto-detected):
 *   • "facebook"  — Facebook Login for a Page-linked Instagram professional account
 *                   (graph.facebook.com; app has Facebook Login + Instagram Graph API). Tokens are
 *                   60-day user tokens, renewed by exchanging them again (fb_exchange_token).
 *   • "instagram" — Instagram API with Instagram Login (no Page; api/graph.instagram.com).
 *                   Tokens are 60-day tokens renewed with ig_refresh_token.
 *   1. loginUrl()            → operator opens it, approves, is redirected with ?code=
 *   2. exchangeCode(code)    → short-lived token (+ user id in instagram mode)
 *   3. longLivedToken(short) → 60-day token
 *   4. resolveAccount(token) → { igUserId, username } (facebook mode walks /me/accounts)
 *   5. refreshToken(long)    → new 60-day token
 * Tokens are encrypted with lib/crypto before they are stored (E1 / SCHEMA security).
 */
import { env, require as requireEnv } from "../config.js";
import { decrypt, encrypt } from "../lib/crypto.js";
import { now } from "../lib/clock.js";
import { log } from "../lib/log.js";
import { fetchJson, HttpError, withRetry } from "../lib/retry.js";
import { supabase } from "../lib/supabase.js";

export type AuthMode = "facebook" | "instagram";

export function authMode(): AuthMode {
  const e = env();
  if (e.IG_AUTH_MODE) return e.IG_AUTH_MODE;
  return e.FB_PAGE_ID || e.FB_APP_ID ? "facebook" : "instagram";
}

export const IG_SCOPES = ["instagram_business_basic", "instagram_business_content_publish", "instagram_business_manage_comments", "instagram_business_manage_insights", "instagram_business_manage_messages"];
export const FB_SCOPES = ["instagram_basic", "instagram_content_publish", "instagram_manage_insights", "instagram_manage_comments", "instagram_manage_messages", "pages_messaging", "pages_manage_metadata", "pages_show_list", "pages_read_engagement", "business_management"];

/** Graph API base for content/insights calls (same endpoint shapes on both hosts). */
export function graphBase(): string {
  const v = env().IG_GRAPH_VERSION;
  return authMode() === "facebook" ? `https://graph.facebook.com/${v}` : `https://graph.instagram.com/${v}`;
}

function appId(): string {
  requireEnv(["IG_APP_ID"], "Instagram app id");
  return env().IG_APP_ID!;
}
function appSecret(): string {
  requireEnv(["IG_APP_SECRET"], "Instagram app secret");
  return env().IG_APP_SECRET!;
}

export function loginUrl(state = "ima"): string {
  const e = env();
  if (authMode() === "facebook") {
    const u = new URL(`https://www.facebook.com/${e.IG_GRAPH_VERSION}/dialog/oauth`);
    u.searchParams.set("client_id", appId());
    u.searchParams.set("redirect_uri", e.IG_REDIRECT_URI);
    u.searchParams.set("response_type", "code");
    u.searchParams.set("scope", FB_SCOPES.join(","));
    u.searchParams.set("state", state);
    return u.toString();
  }
  const u = new URL("https://www.instagram.com/oauth/authorize");
  u.searchParams.set("client_id", appId());
  u.searchParams.set("redirect_uri", e.IG_REDIRECT_URI);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("scope", IG_SCOPES.join(","));
  u.searchParams.set("state", state);
  return u.toString();
}

export interface ShortLivedToken {
  access_token: string;
  /** instagram mode only — facebook mode resolves the account afterwards */
  user_id?: string;
  permissions?: string[];
}

export async function exchangeCode(code: string): Promise<ShortLivedToken> {
  const e = env();
  const clean = code.replace(/#_$/, ""); // Instagram appends #_ to the code in the redirect
  if (authMode() === "facebook") {
    const u = new URL(`https://graph.facebook.com/${e.IG_GRAPH_VERSION}/oauth/access_token`);
    u.searchParams.set("client_id", appId());
    u.searchParams.set("client_secret", appSecret());
    u.searchParams.set("redirect_uri", e.IG_REDIRECT_URI);
    u.searchParams.set("code", clean);
    const res = await fetchJson<{ access_token: string }>(u.toString());
    return { access_token: res.access_token };
  }
  const body = new URLSearchParams({ client_id: appId(), client_secret: appSecret(), grant_type: "authorization_code", redirect_uri: e.IG_REDIRECT_URI, code: clean });
  const res = await fetchJson<{ access_token: string; user_id: number | string; permissions?: string[] | string }>("https://api.instagram.com/oauth/access_token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  return { access_token: res.access_token, user_id: String(res.user_id), permissions: Array.isArray(res.permissions) ? res.permissions : res.permissions?.split(",") };
}

export interface LongLivedToken {
  access_token: string;
  token_type: string;
  /** seconds */
  expires_in: number;
  expiresAt: Date;
}

const SIXTY_DAYS_S = 60 * 24 * 3600;

export async function longLivedToken(shortToken: string): Promise<LongLivedToken> {
  if (authMode() === "facebook") {
    const u = new URL(`https://graph.facebook.com/${env().IG_GRAPH_VERSION}/oauth/access_token`);
    u.searchParams.set("grant_type", "fb_exchange_token");
    u.searchParams.set("client_id", appId());
    u.searchParams.set("client_secret", appSecret());
    u.searchParams.set("fb_exchange_token", shortToken);
    const res = await withRetry(() => fetchJson<{ access_token: string; token_type?: string; expires_in?: number }>(u.toString()));
    const expires_in = res.expires_in ?? SIXTY_DAYS_S;
    return { access_token: res.access_token, token_type: res.token_type ?? "bearer", expires_in, expiresAt: new Date(now().getTime() + expires_in * 1000) };
  }
  const u = new URL("https://graph.instagram.com/access_token");
  u.searchParams.set("grant_type", "ig_exchange_token");
  u.searchParams.set("client_secret", appSecret());
  u.searchParams.set("access_token", shortToken);
  const res = await withRetry(() => fetchJson<{ access_token: string; token_type: string; expires_in: number }>(u.toString()));
  return { ...res, expiresAt: new Date(now().getTime() + res.expires_in * 1000) };
}

/** New 60-day token. Facebook: exchange the (still valid) long-lived token again; Instagram: refresh endpoint. */
export async function refreshToken(longToken: string): Promise<LongLivedToken> {
  if (authMode() === "facebook") return longLivedToken(longToken);
  const u = new URL("https://graph.instagram.com/refresh_access_token");
  u.searchParams.set("grant_type", "ig_refresh_token");
  u.searchParams.set("access_token", longToken);
  const res = await withRetry(() => fetchJson<{ access_token: string; token_type: string; expires_in: number }>(u.toString()));
  return { ...res, expiresAt: new Date(now().getTime() + res.expires_in * 1000) };
}

export interface IgProfile {
  id: string;
  username: string;
  account_type?: string;
}

/** Profile of an IG user id (facebook mode) or of the token owner (instagram mode). */
export async function me(token: string, igUserId?: string): Promise<IgProfile> {
  const u = new URL(`${graphBase()}/${authMode() === "facebook" ? (igUserId ?? env().IG_USER_ID ?? "me") : "me"}`);
  u.searchParams.set("fields", authMode() === "facebook" ? "id,username" : "id,username,account_type");
  u.searchParams.set("access_token", token);
  return withRetry(() => fetchJson<IgProfile>(u.toString()));
}

export interface ResolvedAccount {
  igUserId: string;
  username: string;
  pageId?: string;
  pageName?: string;
}

/**
 * Which Instagram account does this token control?
 *   facebook mode: /me/accounts → the Page (FB_PAGE_ID when set, else the first with an IG account) → instagram_business_account
 *   instagram mode: /me
 */
export async function resolveAccount(token: string, pageId = env().FB_PAGE_ID): Promise<ResolvedAccount> {
  if (authMode() !== "facebook") {
    const p = await me(token);
    return { igUserId: p.id, username: p.username };
  }
  type PageRow = { id: string; name: string; instagram_business_account?: { id: string; username: string } };
  const u = new URL(`${graphBase()}/me/accounts`);
  u.searchParams.set("fields", "id,name,instagram_business_account{id,username}");
  u.searchParams.set("limit", "50");
  u.searchParams.set("access_token", token);
  let pages: PageRow[];
  try {
    pages = (await withRetry(() => fetchJson<{ data: PageRow[] }>(u.toString()))).data ?? [];
  } catch (err) {
    // A *Page* token (Graph API Explorer → "Page access token") has no /me/accounts: /me is the Page itself.
    if (err instanceof HttpError && /nonexisting field \(accounts\)/.test(err.message)) {
      const p = new URL(`${graphBase()}/me`);
      p.searchParams.set("fields", "id,name,instagram_business_account{id,username}");
      p.searchParams.set("access_token", token);
      const page = await withRetry(() => fetchJson<PageRow>(p.toString()));
      log.step("ig", `page token for "${page.name}" (${page.id})`);
      pages = [page];
      pageId = undefined; // the token already pins the Page
    } else throw err;
  }
  const page = pageId ? pages.find((p) => p.id === pageId) : pages.find((p) => p.instagram_business_account);
  if (!page) throw new Error(pageId ? `Page ${pageId} is not among the ${pages.length} page(s) this token can see` : "this token sees no Facebook Page — grant pages_show_list and pick the Page in the dialog");
  if (!page.instagram_business_account) throw new Error(`Page "${page.name}" has no Instagram professional account linked (Page settings → Linked accounts → Instagram)`);
  return { igUserId: page.instagram_business_account.id, username: page.instagram_business_account.username, pageId: page.id, pageName: page.name };
}

/* ---------------------------------------------------------------- token store (projects row) */

export interface Connection {
  igUserId: string;
  username: string | null;
  accessToken: string;
  expiresAt: Date | null;
}

function tokenKey(): string {
  requireEnv(["IG_TOKEN_KEY"], "Instagram token storage");
  return env().IG_TOKEN_KEY!;
}

/** Store a long-lived token on the project (encrypted). */
export async function saveConnection(projectId: string, c: { igUserId: string; username: string; accessToken: string; expiresAt: Date }): Promise<void> {
  const sb = supabase();
  if (!sb) throw new Error("Supabase is not configured");
  const { error } = await sb
    .from("projects")
    .update({ ig_user_id: c.igUserId, ig_username: c.username, ig_token_ciphertext: encrypt(c.accessToken, tokenKey()), ig_token_expires_at: c.expiresAt.toISOString(), ig_connected_at: now().toISOString() })
    .eq("id", projectId);
  if (error) throw new Error(`projects update: ${error.message}`);
  log.ok("ig", `connected @${c.username} (${c.igUserId}) — token until ${c.expiresAt.toISOString().slice(0, 10)}`);
}

export async function clearConnection(projectId: string): Promise<void> {
  const sb = supabase();
  if (!sb) throw new Error("Supabase is not configured");
  const { error } = await sb.from("projects").update({ ig_user_id: null, ig_username: null, ig_token_ciphertext: null, ig_token_expires_at: null, ig_connected_at: null }).eq("id", projectId);
  if (error) throw new Error(`projects update: ${error.message}`);
}

/**
 * Connection for a project: the stored encrypted token, else the .env IG_USER_ID / IG_ACCESS_TOKEN pair
 * (Phase 0 fallback). Null when nothing is connected.
 */
export async function loadConnection(project: { id: string; ig_user_id: string | null; ig_username: string | null; ig_token_ciphertext: string | null; ig_token_expires_at: string | null }): Promise<Connection | null> {
  if (project.ig_user_id && project.ig_token_ciphertext) {
    return { igUserId: project.ig_user_id, username: project.ig_username, accessToken: decrypt(project.ig_token_ciphertext, tokenKey()), expiresAt: project.ig_token_expires_at ? new Date(project.ig_token_expires_at) : null };
  }
  const e = env();
  if (e.IG_USER_ID && e.IG_ACCESS_TOKEN) return { igUserId: e.IG_USER_ID, username: null, accessToken: e.IG_ACCESS_TOKEN, expiresAt: null };
  return null;
}

export const REFRESH_BEFORE_DAYS = 7;

/** Refresh the stored token when it expires within 7 days (E1). Returns true when refreshed. */
export async function ensureFreshToken(project: { id: string; slug: string; ig_user_id: string | null; ig_username: string | null; ig_token_ciphertext: string | null; ig_token_expires_at: string | null }, force = false): Promise<boolean> {
  if (!project.ig_user_id || !project.ig_token_ciphertext) return false;
  const expiresAt = project.ig_token_expires_at ? new Date(project.ig_token_expires_at) : null;
  const daysLeft = expiresAt ? (expiresAt.getTime() - now().getTime()) / 86_400_000 : Infinity;
  if (!force && daysLeft > REFRESH_BEFORE_DAYS) return false;
  const token = decrypt(project.ig_token_ciphertext, tokenKey());
  const fresh = await refreshToken(token);
  const sb = supabase();
  if (!sb) throw new Error("Supabase is not configured");
  const { error } = await sb.from("projects").update({ ig_token_ciphertext: encrypt(fresh.access_token, tokenKey()), ig_token_expires_at: fresh.expiresAt.toISOString() }).eq("id", project.id);
  if (error) throw new Error(`projects update: ${error.message}`);
  log.ok("ig", `${project.slug}: token refreshed (was ${daysLeft === Infinity ? "unknown" : `${daysLeft.toFixed(1)} days`} left) → ${fresh.expiresAt.toISOString().slice(0, 10)}`);
  return true;
}
