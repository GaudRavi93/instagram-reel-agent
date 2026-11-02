/**
 * E9 — Meta webhook inbox. The Next.js route /api/instagram/webhook verifies the signature, stores each
 * delivery in `webhook_events` and spawns `ima webhook:handle --event <id>`, which lands here:
 *   • field "comments"  → run the comment automation for the post the comment belongs to (fetches the
 *                         comment, replies / DMs / follow-gates it) — seconds after it was written
 *   • field "messages"  → a DM came in; if the sender is a follow-gated commenter, send the real DM now
 * Everything is idempotent: the hourly poll (step 2c) handles whatever a webhook missed.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { errorMessage, log } from "../lib/log.js";
import { supabase } from "../lib/supabase.js";
import { autoReplyComments, handleIncomingMessage } from "./auto-reply.js";
import { fetchComments } from "./comments.js";

/** `X-Hub-Signature-256: sha256=<hmac of the raw body with the app secret>` */
export function verifySignature(rawBody: string, header: string | null, appSecret: string): boolean {
  if (!header?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex");
  const got = header.slice("sha256=".length);
  return got.length === expected.length && timingSafeEqual(Buffer.from(got, "hex"), Buffer.from(expected, "hex"));
}

export interface WebhookPayload {
  object?: string;
  entry?: {
    id?: string;
    time?: number;
    changes?: { field?: string; value?: { id?: string; text?: string; from?: { id?: string; username?: string }; media?: { id?: string }; parent_id?: string } }[];
    messaging?: { sender?: { id?: string }; recipient?: { id?: string }; message?: { mid?: string; text?: string; is_echo?: boolean; quick_reply?: { payload?: string } }; postback?: { payload?: string; title?: string } }[];
  }[];
}

/** Summarise a delivery for the inbox row (field + entry id). */
export function describePayload(p: WebhookPayload): { field: string | null; entry_id: string | null } {
  const e = p.entry?.[0];
  const field = e?.changes?.[0]?.field ?? (e?.messaging?.length ? "messages" : null);
  return { field, entry_id: e?.id ?? null };
}

export interface HandleResult {
  comments: { media_id: string; topic_id: string | null; result?: unknown; skipped?: string }[];
  messages: { igsid: string; result?: unknown; skipped?: string }[];
  errors: string[];
}

/** Handle one payload (already stored). Pure routing; the heavy lifting is in auto-reply.ts. */
export async function handlePayload(p: WebhookPayload, opts: { dryRun?: boolean } = {}): Promise<HandleResult> {
  const sb = supabase();
  if (!sb) throw new Error("Supabase is not configured");
  const out: HandleResult = { comments: [], messages: [], errors: [] };
  const seenMedia = new Set<string>();
  const seenSenders = new Set<string>();

  for (const entry of p.entry ?? []) {
    for (const ch of entry.changes ?? []) {
      if (ch.field !== "comments") continue;
      const mediaId = ch.value?.media?.id;
      if (!mediaId || seenMedia.has(mediaId)) continue;
      seenMedia.add(mediaId);
      const { data: topic } = await sb.from("topics").select("id,title,project_id,ig_media_id,projects!inner(slug,ig_username)").eq("ig_media_id", mediaId).maybeSingle();
      if (!topic) {
        out.comments.push({ media_id: mediaId, topic_id: null, skipped: "no topic with this media id" });
        continue;
      }
      const own = (topic.projects as unknown as { ig_username: string | null }).ig_username;
      if (own && ch.value?.from?.username && ch.value.from.username.toLowerCase() === own.toLowerCase()) {
        out.comments.push({ media_id: mediaId, topic_id: topic.id, skipped: "own comment (our reply)" });
        continue;
      }
      try {
        // store the comment even when automation is off, so the Published popup shows it at once
        const slug = (topic.projects as unknown as { slug: string }).slug;
        await fetchComments({ project: slug, topic: topic.id });
        const r = await autoReplyComments({ topic: topic.id, dryRun: opts.dryRun });
        out.comments.push({ media_id: mediaId, topic_id: topic.id, result: r, skipped: r.posts === 0 ? "automation is off for this post (comment stored)" : undefined });
        out.errors.push(...r.errors);
      } catch (err) {
        out.errors.push(`comments ${mediaId}: ${errorMessage(err)}`);
      }
    }
    for (const m of entry.messaging ?? []) {
      const igsid = m.sender?.id;
      if (!igsid || m.message?.is_echo || seenSenders.has(igsid)) continue; // echoes are our own outgoing DMs
      if (entry.id && igsid === entry.id) continue;
      if (!m.message && !m.postback) continue; // read receipts, reactions etc.
      seenSenders.add(igsid);
      try {
        const r = await handleIncomingMessage(igsid, { dryRun: opts.dryRun });
        out.messages.push({ igsid, result: r });
        out.errors.push(...r.errors);
      } catch (err) {
        out.errors.push(`message ${igsid}: ${errorMessage(err)}`);
      }
    }
  }
  return out;
}

/** `ima webhook:handle --event <id>`: load the stored delivery, handle it, record the outcome. */
export async function handleStoredEvent(id: number, opts: { dryRun?: boolean } = {}): Promise<HandleResult & { event: number }> {
  const sb = supabase();
  if (!sb) throw new Error("Supabase is not configured");
  const { data: ev, error } = await sb.from("webhook_events").select("id,payload,processed_at").eq("id", id).maybeSingle();
  if (error) throw new Error(/webhook_events/.test(error.message) ? `${error.message} — run supabase/migrations/0007_webhook_events.sql first` : error.message);
  if (!ev) throw new Error(`webhook event ${id} not found`);
  const res = await handlePayload(ev.payload as WebhookPayload, opts);
  const summary = `${res.comments.length} comment event(s), ${res.messages.length} message(s)${res.errors.length ? ` · ${res.errors.length} error(s): ${res.errors[0]}` : ""}`;
  if (!opts.dryRun) await sb.from("webhook_events").update({ processed_at: new Date().toISOString(), result: summary.slice(0, 500) }).eq("id", id);
  log.ok("webhook", `event ${id}: ${summary}`);
  return { event: id, ...res };
}

/** `ima webhook:handle --pending`: catch-up for deliveries the route stored but could not hand off. */
export async function handlePendingEvents(opts: { dryRun?: boolean; limit?: number } = {}): Promise<{ handled: number[]; errors: string[] }> {
  const sb = supabase();
  if (!sb) throw new Error("Supabase is not configured");
  const { data, error } = await sb.from("webhook_events").select("id").is("processed_at", null).order("received_at").limit(opts.limit ?? 50);
  if (error) throw new Error(/webhook_events/.test(error.message) ? `${error.message} — run supabase/migrations/0007_webhook_events.sql first` : error.message);
  const out = { handled: [] as number[], errors: [] as string[] };
  for (const row of data ?? []) {
    try {
      const r = await handleStoredEvent(row.id as number, opts);
      out.handled.push(row.id as number);
      out.errors.push(...r.errors);
    } catch (err) {
      out.errors.push(`event ${row.id}: ${errorMessage(err)}`);
    }
  }
  return out;
}
