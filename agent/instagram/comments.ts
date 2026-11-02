/**
 * E4 — comments: daily upsert into post_comments while the post is in its 7-day window (SRS 7.1 / 7.6),
 * plus the live actions the dashboard calls (reply, hide / unhide). Sending replies stays manual (6.6).
 */
import { now } from "../lib/clock.js";
import { errorMessage, log } from "../lib/log.js";
import { fetchJson, withRetry } from "../lib/retry.js";
import { supabase } from "../lib/supabase.js";
import { graphBase, loadConnection } from "./auth.js";
import { WINDOW_DAYS } from "./insights.js";

interface GraphComment {
  id: string;
  text?: string;
  username?: string;
  timestamp?: string;
  hidden?: boolean;
  from?: { id?: string; username?: string };
}

export interface CommentsResult {
  posts: number;
  upserted: number;
  errors: string[];
}

export async function fetchComments(opts: { project?: string; topic?: string } = {}): Promise<CommentsResult> {
  const sb = supabase();
  if (!sb) throw new Error("Supabase is not configured");
  const at = now();
  const out: CommentsResult = { posts: 0, upserted: 0, errors: [] };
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
    let tq = sb.from("topics").select("id,title,ig_media_id,published_at").eq("project_id", p.id).in("status", ["published", "expired"]).not("ig_media_id", "is", null).gte("published_at", since);
    if (opts.topic) tq = tq.eq("id", opts.topic);
    const { data: posts } = await tq;
    for (const t of posts ?? []) {
      out.posts++;
      try {
        const u = new URL(`${graphBase()}/${t.ig_media_id}/comments`);
        u.searchParams.set("fields", "id,text,username,timestamp,hidden,from{id,username}");
        u.searchParams.set("limit", "50");
        u.searchParams.set("access_token", conn.accessToken);
        const res = await withRetry(() => fetchJson<{ data?: GraphComment[] }>(u.toString()));
        const rows = (res.data ?? []).map((c) => ({
          topic_id: t.id,
          ig_comment_id: c.id,
          username: c.username ?? c.from?.username ?? null,
          ig_user_id: c.from?.id ?? null,
          text: c.text ?? null,
          commented_at: c.timestamp ?? null,
          hidden: !!c.hidden,
          fetched_at: at.toISOString(),
        }));
        if (rows.length) {
          let { error } = await sb.from("post_comments").upsert(rows, { onConflict: "ig_comment_id" });
          if (error && /ig_user_id/.test(error.message)) {
            // migration 0006 not applied yet — store without the commenter id
            ({ error } = await sb.from("post_comments").upsert(rows.map(({ ig_user_id, ...r }) => (void ig_user_id, r)), { onConflict: "ig_comment_id" }));
          }
          if (error) throw new Error(error.message);
        }
        out.upserted += rows.length;
        log.ok("comments", `"${t.title}": ${rows.length} comment(s)`);
      } catch (err) {
        const msg = errorMessage(err);
        log.warn("comments", `"${t.title}": ${msg}`);
        out.errors.push(`comments "${t.title}": ${msg.slice(0, 200)}`);
      }
    }
  }
  return out;
}

/* ---------------------------------------------------------------- live actions (also used by app/api/comments) */

export async function replyToComment(igCommentId: string, message: string, accessToken: string): Promise<{ id: string }> {
  return fetchJson<{ id: string }>(`${graphBase()}/${igCommentId}/replies`, { method: "POST", body: new URLSearchParams({ message, access_token: accessToken }) });
}

export async function setCommentHidden(igCommentId: string, hide: boolean, accessToken: string): Promise<void> {
  await fetchJson(`${graphBase()}/${igCommentId}`, { method: "POST", body: new URLSearchParams({ hide: String(hide), access_token: accessToken }) });
}
