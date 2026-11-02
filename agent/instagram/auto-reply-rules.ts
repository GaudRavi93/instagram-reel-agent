/**
 * E8 — comment automation rules (pure: no network, no DB) so both the dashboard and the agent validate
 * the same settings, and the decision per comment is unit-testable.
 *
 * Per post (topics.comment_automation):
 *   enabled          master switch
 *   mode             "reply" → answer publicly under the comment
 *                    "dm"    → send a private reply (Instagram DM) to the commenter
 *   reply_text       public answer (mode reply)
 *   dm_text          the DM (mode dm)
 *   dm_public_reply  optional public note under the comment ("Sent you a DM 📩"); blank = none
 *   require_follow   mode dm only: send dm_text only to followers; everyone else gets follow_text first
 *   follow_text      the "please follow first" DM; the agent sends dm_text once the follow is confirmed
 *   follow_reminder_text  sent once when they reply without following yet (blank = stay silent)
 * `{username}` in any text is replaced by the commenter's username.
 */

export type AutomationMode = "reply" | "dm";

export interface CommentAutomation {
  enabled: boolean;
  mode: AutomationMode;
  reply_text: string;
  dm_text: string;
  dm_public_reply: string;
  require_follow: boolean;
  follow_text: string;
  follow_reminder_text: string;
}

export const AUTOMATION_DEFAULTS: CommentAutomation = {
  enabled: false,
  mode: "reply",
  reply_text: "Thanks {username}! 🙌 Glad this helped.",
  dm_text: "Hey {username}, thanks for the comment! Here is what you asked for: ",
  dm_public_reply: "Sent you a DM 📩",
  require_follow: false,
  follow_text: "Hey {username}! Follow us first, then reply “done” here and I’ll send it right over 🙌",
  follow_reminder_text: "Not seeing the follow yet, {username} — tap Follow on our profile, then reply once more and it’s yours 🙌",
};

export const TEXT_MAX = 1000; // Instagram caps replies / messages at 1,000 characters (comments) — keep one limit for all

/** Coerces the jsonb column into typed settings; missing keys fall back to the defaults. */
export function parseAutomation(raw: unknown): CommentAutomation {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof CommentAutomation, unknown>>;
  const str = (v: unknown, d: string) => (typeof v === "string" ? v : d);
  return {
    enabled: r.enabled === true,
    mode: r.mode === "dm" ? "dm" : "reply",
    reply_text: str(r.reply_text, AUTOMATION_DEFAULTS.reply_text),
    dm_text: str(r.dm_text, AUTOMATION_DEFAULTS.dm_text),
    dm_public_reply: str(r.dm_public_reply, AUTOMATION_DEFAULTS.dm_public_reply),
    require_follow: r.require_follow === true,
    follow_text: str(r.follow_text, AUTOMATION_DEFAULTS.follow_text),
    follow_reminder_text: str(r.follow_reminder_text, AUTOMATION_DEFAULTS.follow_reminder_text),
  };
}

/** Returns a readable problem, or null when the settings can run. Disabled settings are always valid. */
export function validateAutomation(a: CommentAutomation): string | null {
  if (!a.enabled) return null;
  const tooLong = (k: keyof CommentAutomation) => (a[k] as string).length > TEXT_MAX;
  if (a.mode === "reply") {
    if (!a.reply_text.trim()) return "Reply text is empty";
    if (tooLong("reply_text")) return `Reply text is over ${TEXT_MAX} characters`;
  } else {
    if (!a.dm_text.trim()) return "DM text is empty";
    if (tooLong("dm_text")) return `DM text is over ${TEXT_MAX} characters`;
    if (tooLong("dm_public_reply")) return `Public note is over ${TEXT_MAX} characters`;
    if (a.require_follow && !a.follow_text.trim()) return "“Follow first” message is empty";
    if (a.require_follow && tooLong("follow_text")) return `“Follow first” message is over ${TEXT_MAX} characters`;
    if (a.require_follow && tooLong("follow_reminder_text")) return `Reminder message is over ${TEXT_MAX} characters`;
  }
  return null;
}

export function renderTemplate(text: string, vars: { username: string | null }): string {
  return text.replace(/\{username\}/g, vars.username ?? "there").trim();
}

export type FollowStatus = "following" | "not_following" | "unknown";

export type PlannedAction =
  | { type: "reply"; text: string }
  | { type: "private_reply"; text: string; dm_status: "sent" | "follow_pending" }
  | { type: "skip"; reason: "own_comment" | "disabled" | "empty" };

/**
 * What to do with one new comment. Order matters: the DM goes first so the public note is only posted
 * when the DM went through. `followStatus` is only consulted when require_follow is on.
 */
export function planActions(a: CommentAutomation, comment: { username: string | null; text: string | null }, ownUsername: string | null, followStatus: FollowStatus): PlannedAction[] {
  if (!a.enabled) return [{ type: "skip", reason: "disabled" }];
  if (ownUsername && comment.username && comment.username.toLowerCase() === ownUsername.toLowerCase()) return [{ type: "skip", reason: "own_comment" }];
  if (!comment.text?.trim()) return [{ type: "skip", reason: "empty" }];
  const vars = { username: comment.username };
  if (a.mode === "reply") return [{ type: "reply", text: renderTemplate(a.reply_text, vars) }];
  const out: PlannedAction[] = [];
  if (a.require_follow && followStatus !== "following") out.push({ type: "private_reply", text: renderTemplate(a.follow_text, vars), dm_status: "follow_pending" });
  else out.push({ type: "private_reply", text: renderTemplate(a.dm_text, vars), dm_status: "sent" });
  const note = renderTemplate(a.dm_public_reply, vars);
  if (note) out.push({ type: "reply", text: note });
  return out;
}

/** One-line summary for the board / popups. */
export function describeAutomation(a: CommentAutomation): string {
  if (!a.enabled) return "Off";
  if (a.mode === "reply") return "Auto-reply publicly";
  return a.require_follow ? "DM followers · ask others to follow first" : "DM every commenter";
}
