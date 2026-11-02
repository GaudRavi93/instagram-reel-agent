/**
 * E7 — day-7 cleanup (SRS 6.5): 7 days after `published_at` delete the MP4 + cover from the `reels` bucket
 * and the local videos folder (unless the project keeps local copies), set status `expired` and
 * `video_deleted_at`. Insights and comments stay. Idempotent: rows with video_deleted_at are skipped.
 */
import { rm } from "node:fs/promises";
import path from "node:path";
import { videosDir } from "../config.js";
import { now } from "../lib/clock.js";
import { errorMessage, log } from "../lib/log.js";
import { supabase } from "../lib/supabase.js";

export const RETENTION_DAYS = 7;

/** Pure rule: due when published ≥ 7 days ago and the video has not been deleted yet. */
export function expiryDue(publishedAt: string | null, videoDeletedAt: string | null, at: Date): boolean {
  if (!publishedAt || videoDeletedAt) return false;
  return at.getTime() - new Date(publishedAt).getTime() >= RETENTION_DAYS * 86_400_000;
}

export interface CleanupResult {
  deleted: { topic: string; title: string; project: string }[];
  errors: string[];
}

export async function cleanupExpired(opts: { project?: string; dryRun?: boolean } = {}): Promise<CleanupResult> {
  const sb = supabase();
  if (!sb) throw new Error("Supabase is not configured");
  const at = now();
  const out: CleanupResult = { deleted: [], errors: [] };
  const cutoff = new Date(at.getTime() - RETENTION_DAYS * 86_400_000).toISOString();

  let pq = sb.from("projects").select("id,slug,keep_local_video").neq("status", "archived");
  if (opts.project) pq = pq.eq("slug", opts.project);
  const { data: projects } = await pq;

  for (const p of projects ?? []) {
    const { data: posts } = await sb
      .from("topics")
      .select("id,title,published_at,video_deleted_at,video_storage_path,video_local_path,status")
      .eq("project_id", p.id)
      .eq("status", "published")
      .is("video_deleted_at", null)
      .lte("published_at", cutoff);
    for (const t of posts ?? []) {
      if (!expiryDue(t.published_at, t.video_deleted_at, at)) continue;
      if (opts.dryRun) {
        log.step("cleanup", `[dry-run] would expire "${t.title}"`);
        out.deleted.push({ topic: t.id, title: t.title, project: p.slug });
        continue;
      }
      try {
        const objects = [t.video_storage_path ?? `${p.slug}/${t.id}.mp4`, `${p.slug}/${t.id}.jpg`];
        const { error: se } = await sb.storage.from("reels").remove(objects);
        if (se) log.warn("cleanup", `storage remove: ${se.message}`);
        if (!p.keep_local_video) {
          for (const f of [t.video_local_path, path.join(videosDir(p.slug), `${t.id}.mp4`), path.join(videosDir(p.slug), `${t.id}.jpg`)].filter(Boolean) as string[]) await rm(f, { force: true });
        }
        const { error } = await sb.from("topics").update({ status: "expired", video_deleted_at: at.toISOString(), video_url: null, cover_url: null }).eq("id", t.id);
        if (error) throw new Error(error.message);
        log.ok("cleanup", `"${t.title}" expired — video removed${p.keep_local_video ? " (local copy kept)" : ""}`);
        out.deleted.push({ topic: t.id, title: t.title, project: p.slug });
      } catch (err) {
        const msg = errorMessage(err);
        log.fail("cleanup", `"${t.title}": ${msg}`);
        out.errors.push(`cleanup "${t.title}": ${msg.slice(0, 200)}`);
      }
    }
  }
  return out;
}
