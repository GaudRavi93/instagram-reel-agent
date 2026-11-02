/**
 * E8 — comment automation runner (`ima comments:auto-reply`, hourly step 2c). For every published post
 * whose `comment_automation.enabled` is on: fetch the latest comments, then handle each comment the agent
 * has not touched yet — public reply, or a private reply (DM) via the Messaging API, with an optional
 * follow gate. Follow-gated commenters get the "follow first" DM; once a later run sees they follow the
 * account (and they have replied, which opens the messaging window) the real DM goes out.
 *
 * Instagram specifics:
 *   • Private reply: POST /{ig-user-id|page-id}/messages {recipient:{comment_id}, message:{text}} — one per
 *     comment, within 7 days of the comment. Needs instagram_(business_)manage_messages.
 *   • Follow check: the commenter's messaging-scoped id (IGSID) comes from /conversations; then
 *     GET /{igsid}?fields=is_user_follow_business. Before any conversation exists the status is "unknown",
 *     which the follow gate treats like "not following".
 *   • Facebook Login: /{page-id}/messages and /conversations only accept a *Page* access token, so the
 *     stored user token is exchanged for the Page token once per run (GET /{page-id}?fields=access_token).
 *   • A connection made before the messaging scope was requested has no instagram_manage_messages: Meta
 *     then answers the Send API with a bare "500 code 1 unknown error". The runner checks the granted
 *     permissions first and records a plain "reconnect Instagram" reason instead; failed DMs are retried on
 *     later runs for 7 days, so reconnecting is enough to get them sent.
 */
import { env } from "../config.js";
import { now } from "../lib/clock.js";
import { errorMessage, log } from "../lib/log.js";
import { fetchJson, withRetry } from "../lib/retry.js";
import { supabase } from "../lib/supabase.js";
import { authMode, graphBase, loadConnection, type Connection } from "./auth.js";
import { fetchComments, replyToComment } from "./comments.js";
import { WINDOW_DAYS } from "./insights.js";
import { parseAutomation, planActions, renderTemplate, validateAutomation, type CommentAutomation, type FollowStatus } from "./auto-reply-rules.js";

export interface AutoReplyResult {
  posts: number;
  replied: number;
  dms_sent: number;
  follow_gated: number;
  follow_ups_sent: number;
  skipped: number;
  errors: string[];
}

export interface AutoReplyOptions {
  project?: string;
  topic?: string;
  /** plan and log, send nothing, write nothing */
  dryRun?: boolean;
}

const FOLLOW_PENDING_DAYS = 7;
/** Failed DMs / replies are retried on later runs this long (reconnect → next hourly run sends them). */
const RETRY_FAILED_DAYS = 7;

export const MESSAGING_SCOPE = { facebook: "instagram_manage_messages", instagram: "instagram_business_manage_messages" } as const;
/** Facebook Login also needs these on the user token for /{page-id}/messages (Meta error #230 otherwise). */
export const FB_MESSAGING_SCOPES = ["instagram_manage_messages", "pages_messaging", "pages_manage_metadata"] as const;
export const RECONNECT_HINT = "reconnect Instagram (dashboard Settings → Instagram → Connect, or `ima ig:connect`) so the token carries the messaging permission";

/**
 * Can this connection send DMs? Facebook Login lists granted scopes on /me/permissions; Instagram Login has
 * no such endpoint, so the check only runs in facebook mode. Null = ok, else the reason to record.
 */
export async function messagingProblem(conn: Connection): Promise<string | null> {
  if (authMode() !== "facebook") return null;
  const u = new URL(`${graphBase()}/me/permissions`);
  u.searchParams.set("access_token", conn.accessToken);
  try {
    const res = await withRetry(() => fetchJson<{ data?: { permission: string; status: string }[] }>(u.toString()));
    const granted = (res.data ?? []).filter((p) => p.status === "granted").map((p) => p.permission);
    const missing = FB_MESSAGING_SCOPES.filter((sc) => !granted.includes(sc));
    if (missing.length) return `Instagram connection is missing ${missing.join(", ")} — ${RECONNECT_HINT}`;
    return null;
  } catch (err) {
    // a Page token has no /me/permissions — let the send itself decide
    log.warn("auto-reply", `permission check skipped: ${errorMessage(err)}`);
    return null;
  }
}

const pageTokens = new Map<string, string>();

/** Token for the Messaging API: the Page token in facebook mode (fetched once per run), else the IG token. */
export async function messagingToken(conn: Connection): Promise<string> {
  if (authMode() !== "facebook") return conn.accessToken;
  const page = env().FB_PAGE_ID;
  if (!page) throw new Error("FB_PAGE_ID is needed in .env to send Instagram DMs with Facebook Login");
  const cached = pageTokens.get(`${page}:${conn.accessToken.slice(-12)}`);
  if (cached) return cached;
  const u = new URL(`${graphBase()}/${page}`);
  u.searchParams.set("fields", "access_token");
  u.searchParams.set("access_token", conn.accessToken);
  const res = await withRetry(() => fetchJson<{ access_token?: string }>(u.toString()));
  if (!res.access_token) throw new Error(`Page ${page} returned no access token — the connected user needs a role on the Page (pages_show_list / pages_manage_metadata)`);
  pageTokens.set(`${page}:${conn.accessToken.slice(-12)}`, res.access_token);
  return res.access_token;
}

/** Messaging endpoint: Instagram Login talks to the IG user, Facebook Login to the linked Page. */
export function messagesEndpoint(conn: Connection): string {
  if (authMode() === "facebook") {
    const page = env().FB_PAGE_ID;
    if (!page) throw new Error("FB_PAGE_ID is needed in .env to send Instagram DMs with Facebook Login");
    return `${graphBase()}/${page}/messages`;
  }
  return `${graphBase()}/${conn.igUserId}/messages`;
}

function conversationsEndpoint(conn: Connection): string {
  const owner = authMode() === "facebook" ? env().FB_PAGE_ID : conn.igUserId;
  return `${graphBase()}/${owner}/conversations`;
}

export const QUICK_REPLY_DONE = "FOLLOW_DONE";

/**
 * Send a DM. `extras.quickReplies` adds tappable chips under the text (they send their title back as a message
 * with our payload); `extras.linkButton` turns the message into a button template whose button opens a URL —
 * Instagram has no native "Follow" action, so the button opens the profile where Follow is one tap away.
 */
async function sendMessage(conn: Connection, recipient: { comment_id: string } | { id: string }, text: string, extras: { quickReplies?: { title: string; payload: string }[]; linkButton?: { title: string; url: string } } = {}): Promise<{ message_id?: string; recipient_id?: string }> {
  const url = new URL(messagesEndpoint(conn));
  url.searchParams.set("access_token", await messagingToken(conn));
  const message: Record<string, unknown> = extras.linkButton
    ? { attachment: { type: "template", payload: { template_type: "button", text, buttons: [{ type: "web_url", url: extras.linkButton.url, title: extras.linkButton.title.slice(0, 20) }] } } }
    : { text };
  if (extras.quickReplies?.length) message.quick_replies = extras.quickReplies.slice(0, 13).map((q) => ({ content_type: "text", title: q.title.slice(0, 20), payload: q.payload }));
  return fetchJson<{ message_id?: string; recipient_id?: string }>(url.toString(), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ recipient, message }),
  });
}

/** Follow-gate DM with a "Follow @account" button + a "Done ✅" chip; falls back to plain text if Meta rejects the template. */
async function sendFollowGate(conn: Connection, recipient: { comment_id: string } | { id: string }, text: string): Promise<{ message_id?: string; recipient_id?: string; rich: boolean }> {
  const profile = conn.username ? `https://www.instagram.com/${conn.username}/` : null;
  const chips = [{ title: "Done ✅", payload: QUICK_REPLY_DONE }];
  if (profile) {
    try {
      const r = await sendMessage(conn, recipient, text, { linkButton: { title: `Follow @${conn.username}`, url: profile }, quickReplies: chips });
      return { ...r, rich: true };
    } catch (err) {
      log.warn("auto-reply", `rich follow-gate message refused (${errorMessage(err).slice(0, 120)}) — sending plain text`);
    }
  }
  try {
    const r = await sendMessage(conn, recipient, text, { quickReplies: chips });
    return { ...r, rich: true };
  } catch {
    const r = await sendMessage(conn, recipient, text);
    return { ...r, rich: false };
  }
}

interface Participant {
  id: string;
  username?: string;
}

/** Finds the commenter's messaging-scoped id by username among recent conversations (null when none yet). */
export async function findIgsid(conn: Connection, username: string, pages = 4): Promise<string | null> {
  const token = await messagingToken(conn);
  let url: string | null = (() => {
    const u = new URL(conversationsEndpoint(conn));
    u.searchParams.set("platform", "instagram");
    u.searchParams.set("fields", "participants{id,username}");
    u.searchParams.set("limit", "50");
    u.searchParams.set("access_token", token);
    return u.toString();
  })();
  const want = username.toLowerCase();
  for (let i = 0; i < pages && url; i++) {
    const res: { data?: { participants?: { data?: Participant[] } }[]; paging?: { next?: string } } = await withRetry(() => fetchJson(url!));
    for (const c of res.data ?? []) {
      const hit = (c.participants?.data ?? []).find((p) => p.username?.toLowerCase() === want && p.id !== conn.igUserId);
      if (hit) return hit.id;
    }
    url = res.paging?.next ?? null;
  }
  return null;
}

/**
 * Does this person follow the account? `id` is the commenter's Instagram-scoped id (comments `from.id`) or a
 * messaging-scoped id — the same user-profile endpoint answers both. "unknown" when Instagram refuses, e.g.
 * "(#200) … recipient user does not have role on app" while the app lacks Advanced Access to messaging.
 */
export async function followStatus(conn: Connection, id: string): Promise<FollowStatus> {
  const u = new URL(`${graphBase()}/${id}`);
  u.searchParams.set("fields", "is_user_follow_business");
  try {
    u.searchParams.set("access_token", await messagingToken(conn));
    const res = await fetchJson<{ is_user_follow_business?: boolean }>(u.toString());
    if (typeof res.is_user_follow_business !== "boolean") return "unknown";
    return res.is_user_follow_business ? "following" : "not_following";
  } catch (err) {
    const msg = errorMessage(err);
    log.warn("auto-reply", `follow check for ${id}: ${/role on app/.test(msg) ? "Instagram will not say — the commenter needs a role on the app until instagram_manage_messages has Advanced Access (App Review)" : msg}`);
    return "unknown";
  }
}

/** The id to message / look up for a comment row: stored IGSID, else the commenter's id, else a conversation search. */
async function commenterId(conn: Connection, c: CommentRow): Promise<string | null> {
  if (c.dm_igsid) return c.dm_igsid;
  if (c.ig_user_id) return c.ig_user_id;
  return c.username ? findIgsid(conn, c.username).catch(() => null) : null;
}

interface CommentRow {
  id: number;
  topic_id: string;
  ig_comment_id: string;
  username: string | null;
  ig_user_id?: string | null;
  text: string | null;
  commented_at: string | null;
  replied: boolean;
  auto_action: string | null;
  dm_status: string | null;
  dm_igsid: string | null;
  auto_at: string | null;
}

export async function autoReplyComments(opts: AutoReplyOptions = {}): Promise<AutoReplyResult> {
  const sb = supabase();
  if (!sb) throw new Error("Supabase is not configured");
  const at = now();
  const out: AutoReplyResult = { posts: 0, replied: 0, dms_sent: 0, follow_gated: 0, follow_ups_sent: 0, skipped: 0, errors: [] };
  const since = new Date(at.getTime() - (WINDOW_DAYS + 1) * 86_400_000).toISOString();

  let pq = sb.from("projects").select("id,slug,ig_user_id,ig_username,ig_token_ciphertext,ig_token_expires_at").neq("status", "archived").not("ig_user_id", "is", null);
  if (opts.project) pq = pq.eq("slug", opts.project);
  const { data: projects } = await pq;

  for (const p of projects ?? []) {
    const conn = await loadConnection(p).catch((err) => {
      out.errors.push(`${p.slug}: ${errorMessage(err)}`);
      return null;
    });
    if (!conn) continue;
    let dmProblem: string | null = null;
    let dmChecked = false;

    let tq = sb.from("topics").select("id,title,ig_media_id,published_at,comment_automation").eq("project_id", p.id).eq("status", "published").not("ig_media_id", "is", null).gte("published_at", since);
    if (opts.topic) tq = tq.eq("id", opts.topic);
    const { data: topics, error: tErr } = await tq;
    if (tErr) throw new Error(/comment_automation/.test(tErr.message) ? `${tErr.message} — run supabase/migrations/0006_comment_automation.sql first` : `topics: ${tErr.message}`);
    const active = (topics ?? []).map((t) => ({ ...t, automation: parseAutomation(t.comment_automation) })).filter((t) => t.automation.enabled);

    for (const t of active) {
      out.posts++;
      const problem = validateAutomation(t.automation);
      if (problem) {
        out.errors.push(`"${t.title}": automation settings — ${problem}`);
        continue;
      }
      try {
        if (t.automation.mode === "dm" && !dmChecked) {
          dmProblem = await messagingProblem(conn);
          dmChecked = true;
          if (dmProblem) {
            log.warn("auto-reply", dmProblem);
            out.errors.push(dmProblem);
          }
        }
        // 1. fresh comments first (upserts post_comments; cheap); untouched comments + recent failures
        await fetchComments({ project: p.slug, topic: t.id });
        const retrySince = new Date(at.getTime() - RETRY_FAILED_DAYS * 86_400_000).toISOString();
        const { data: pending } = await sb
          .from("post_comments")
          .select("id,topic_id,ig_comment_id,username,ig_user_id,text,commented_at,replied,auto_action,dm_status,dm_igsid,auto_at")
          .eq("topic_id", t.id)
          .or(`auto_action.is.null,and(auto_action.eq.failed,auto_at.gte.${retrySince}),and(auto_action.eq.working,auto_at.lt.${new Date(at.getTime() - 15 * 60_000).toISOString()})`)
          .eq("replied", false)
          .order("commented_at");
        for (const c of (pending ?? []) as CommentRow[]) {
          if (t.automation.mode === "dm" && dmProblem) {
            // don't burn a Send API call that cannot succeed; keep the comment retryable
            if (!opts.dryRun) await sb.from("post_comments").update({ auto_action: "failed", auto_at: at.toISOString(), auto_error: dmProblem }).eq("id", c.id);
            continue;
          }
          await handleComment(sb, conn, p.ig_username as string | null, t.automation, c, out, opts.dryRun === true, at);
        }
        // 2. follow-gated commenters from earlier runs
        if (t.automation.mode === "dm" && t.automation.require_follow) {
          const cutoff = new Date(at.getTime() - FOLLOW_PENDING_DAYS * 86_400_000).toISOString();
          const { data: gated } = await sb.from("post_comments").select("id,topic_id,ig_comment_id,username,ig_user_id,text,commented_at,replied,auto_action,dm_status,dm_igsid,auto_at").eq("topic_id", t.id).in("dm_status", ["follow_pending", "follow_reminded"]).gte("auto_at", cutoff);
          for (const c of (gated ?? []) as CommentRow[]) await followUp(sb, conn, t.automation, c, out, opts.dryRun === true, at);
        }
      } catch (err) {
        const msg = errorMessage(err);
        log.warn("auto-reply", `"${t.title}": ${msg}`);
        out.errors.push(`auto-reply "${t.title}": ${msg.slice(0, 200)}`);
      }
    }
  }
  return out;
}

type Db = NonNullable<ReturnType<typeof supabase>>;

async function handleComment(sb: Db, conn: Connection, ownUsername: string | null, a: CommentAutomation, c: CommentRow, out: AutoReplyResult, dryRun: boolean, at: Date): Promise<void> {
  let status: FollowStatus = "unknown";
  let igsid: string | null = c.dm_igsid;
  if (a.mode === "dm" && a.require_follow) {
    igsid = await commenterId(conn, c);
    if (igsid) status = await followStatus(conn, igsid);
  }
  const actions = planActions(a, c, ownUsername, status);
  const first = actions[0];
  if (first.type === "skip") {
    out.skipped++;
    if (!dryRun) await sb.from("post_comments").update({ auto_action: "skipped", auto_at: at.toISOString(), auto_error: first.reason }).eq("id", c.id);
    return;
  }
  const who = c.username ? `@${c.username}` : c.ig_comment_id;
  if (!dryRun) {
    // claim: the webhook path (E9) and the hourly poll may both see this comment — only one may answer it
    const { data: claimed } = await sb
      .from("post_comments")
      .update({ auto_action: "working", auto_at: at.toISOString() })
      .eq("id", c.id)
      .or(`auto_action.is.null,auto_action.eq.failed,and(auto_action.eq.working,auto_at.lt.${new Date(at.getTime() - 15 * 60_000).toISOString()})`)
      .select("id");
    if (!claimed?.length) {
      log.step("auto-reply", `${who}: already being handled`);
      return;
    }
  }
  if (dryRun) {
    log.step("auto-reply", `${who}: ${actions.map((x) => `${x.type}${"dm_status" in x ? `(${x.dm_status})` : ""} "${(x as { text: string }).text.slice(0, 60)}"`).join(" + ")}`);
    for (const x of actions) {
      if (x.type === "reply") out.replied++;
      else if (x.type === "private_reply") x.dm_status === "sent" ? out.dms_sent++ : out.follow_gated++;
    }
    return;
  }
  const patch: Record<string, unknown> = { auto_at: at.toISOString(), dm_igsid: igsid, auto_error: null };
  try {
    for (const x of actions) {
      if (x.type === "private_reply") {
        if (x.dm_status === "follow_pending") await withRetry(() => sendFollowGate(conn, { comment_id: c.ig_comment_id }, x.text));
        else await withRetry(() => sendMessage(conn, { comment_id: c.ig_comment_id }, x.text));
        patch.dm_status = x.dm_status;
        patch.auto_action = x.dm_status === "sent" ? "dm" : "follow_gate";
        if (x.dm_status === "sent") out.dms_sent++;
        else out.follow_gated++;
        log.ok("auto-reply", `${who}: DM ${x.dm_status === "sent" ? "sent" : "asked to follow first"}`);
      } else if (x.type === "reply") {
        await withRetry(() => replyToComment(c.ig_comment_id, x.text, conn.accessToken));
        patch.replied = true;
        patch.reply_text = x.text;
        patch.auto_action = patch.auto_action ?? "reply";
        out.replied++;
        log.ok("auto-reply", `${who}: replied`);
      }
    }
  } catch (err) {
    const msg = errorMessage(err).slice(0, 300);
    patch.auto_action = patch.auto_action ?? "failed";
    patch.auto_error = msg;
    out.errors.push(`${who}: ${msg}`);
    log.warn("auto-reply", `${who}: ${msg}`);
  }
  await sb.from("post_comments").update(patch).eq("id", c.id);
}

/** A follow-gated commenter: once they follow, send the real DM (works when they replied to the gate message). */
async function followUp(sb: Db, conn: Connection, a: CommentAutomation, c: CommentRow, out: AutoReplyResult, dryRun: boolean, at: Date): Promise<void> {
  const igsid = await commenterId(conn, c);
  if (!igsid) return;
  const status = await followStatus(conn, igsid);
  if (status !== "following") {
    if (!c.dm_igsid) await sb.from("post_comments").update({ dm_igsid: igsid }).eq("id", c.id);
    return;
  }
  const text = planActions({ ...a, require_follow: false }, c, null, "following").find((x) => x.type === "private_reply") as { text: string } | undefined;
  if (!text) return;
  if (dryRun) {
    log.step("auto-reply", `@${c.username} now follows → would send DM`);
    out.follow_ups_sent++;
    return;
  }
  try {
    await withRetry(() => sendMessage(conn, { id: igsid }, text.text));
    await sb.from("post_comments").update({ dm_status: "sent", auto_action: "dm", dm_igsid: igsid, auto_error: null, auto_at: at.toISOString() }).eq("id", c.id);
    out.follow_ups_sent++;
    log.ok("auto-reply", `@${c.username}: follows now — DM sent`);
  } catch (err) {
    // usually "outside the 24 h window": they follow but have not replied yet; try again next hour
    const msg = errorMessage(err).slice(0, 300);
    await sb.from("post_comments").update({ dm_igsid: igsid, auto_error: msg }).eq("id", c.id);
    log.warn("auto-reply", `@${c.username}: follow-up DM not sent yet — ${msg}`);
  }
}

/**
 * E9 — a DM arrived from `igsid` (webhook field `messages`). If that person is a follow-gated commenter,
 * resolve their username + follow status and send the real DM right away (the 24 h window is open because
 * they just wrote to us). Returns what happened; the hourly followUp() stays the fallback.
 */
export async function handleIncomingMessage(igsid: string, opts: { project?: string; dryRun?: boolean } = {}): Promise<{ matched: number; sent: number; waiting_follow: number; reminded: number; errors: string[] }> {
  const sb = supabase();
  if (!sb) throw new Error("Supabase is not configured");
  const at = now();
  const out = { matched: 0, sent: 0, waiting_follow: 0, reminded: 0, errors: [] as string[] };
  let pq = sb.from("projects").select("id,slug,ig_user_id,ig_username,ig_token_ciphertext,ig_token_expires_at").neq("status", "archived").not("ig_user_id", "is", null);
  if (opts.project) pq = pq.eq("slug", opts.project);
  const { data: projects } = await pq;
  for (const p of projects ?? []) {
    const conn = await loadConnection(p).catch(() => null);
    if (!conn) continue;
    // who is this? username + follow flag in one call
    const u = new URL(`${graphBase()}/${igsid}`);
    u.searchParams.set("fields", "username,is_user_follow_business");
    let who: { username?: string; is_user_follow_business?: boolean };
    try {
      u.searchParams.set("access_token", await messagingToken(conn));
      who = await withRetry(() => fetchJson<typeof who>(u.toString()));
    } catch (err) {
      out.errors.push(`${p.slug}: profile ${igsid}: ${errorMessage(err)}`);
      continue;
    }
    const cutoff = new Date(at.getTime() - FOLLOW_PENDING_DAYS * 86_400_000).toISOString();
    let cq = sb.from("post_comments").select("id,topic_id,ig_comment_id,username,ig_user_id,text,commented_at,replied,auto_action,dm_status,dm_igsid,auto_at,topics!inner(project_id,comment_automation)").in("dm_status", ["follow_pending", "follow_reminded"]).gte("auto_at", cutoff).eq("topics.project_id", p.id);
    cq = who.username ? cq.or(`dm_igsid.eq.${igsid},username.ilike.${who.username}`) : cq.eq("dm_igsid", igsid);
    const { data: rows } = await cq;
    for (const r of (rows ?? []) as unknown as (CommentRow & { topics: { comment_automation: unknown } | { comment_automation: unknown }[] })[]) {
      out.matched++;
      const t = Array.isArray(r.topics) ? r.topics[0] : r.topics;
      const a = parseAutomation(t?.comment_automation);
      if (!a.enabled) continue;
      const c: CommentRow = { ...r, dm_igsid: igsid };
      if (who.is_user_follow_business !== true) {
        out.waiting_follow++;
        // they wrote back without following: remind once (operator template; blank = silent), then keep waiting
        const reminder = renderTemplate(a.follow_reminder_text, { username: r.username });
        if (reminder && r.dm_status === "follow_pending" && !opts.dryRun) {
          try {
            await withRetry(() => sendFollowGate(conn, { id: igsid }, reminder));
            await sb.from("post_comments").update({ dm_igsid: igsid, dm_status: "follow_reminded", auto_error: null }).eq("id", r.id);
            out.reminded++;
            log.ok("auto-reply", `@${r.username ?? igsid} replied without following — reminder sent`);
          } catch (err) {
            await sb.from("post_comments").update({ dm_igsid: igsid, auto_error: errorMessage(err).slice(0, 300) }).eq("id", r.id);
            log.warn("auto-reply", `@${r.username ?? igsid}: reminder failed: ${errorMessage(err)}`);
          }
        } else {
          if (!opts.dryRun) await sb.from("post_comments").update({ dm_igsid: igsid }).eq("id", r.id);
          log.step("auto-reply", `@${r.username ?? igsid} wrote back but does not follow yet${r.dm_status === "follow_reminded" ? " (already reminded)" : ""}`);
        }
        continue;
      }
      const res: AutoReplyResult = { posts: 0, replied: 0, dms_sent: 0, follow_gated: 0, follow_ups_sent: 0, skipped: 0, errors: [] };
      await followUp(sb, conn, a, c, res, opts.dryRun === true, at);
      out.sent += res.follow_ups_sent;
    }
  }
  return out;
}
