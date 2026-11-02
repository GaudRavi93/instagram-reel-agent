/**
 * reel:produce-db — render an approved topic straight from Supabase (the agent-cycle path).
 * approved → rendering → rendered (finalize updates the row) | failed (reason stored, retry resumes).
 * Attached media and the brand logo are downloaded from the private `uploads` bucket into the work folder.
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { workDir } from "./config.js";
import { errorMessage, log } from "./lib/log.js";
import { supabase } from "./lib/supabase.js";
import { produceReel, type ProduceInput, type ProduceResult } from "./produce.js";
import { autoSchedule } from "./instagram/publish-due.js";
import { captureSite, pagesFromText, siteConfig, SITE_PROJECT_COLUMNS, type SiteProjectRow } from "./capture/site.js";
import type { MediaUsage } from "./compose/timeline.js";

export async function produceFromDb(topicId: string, opts: { noPreview?: boolean; renderEnv?: NodeJS.ProcessEnv } = {}): Promise<{ ok: boolean; status: string; video_url?: string | null; publish_at?: string | null; schedule_reason?: string; error?: string }> {
  const sb = supabase();
  if (!sb) throw new Error("Supabase is not configured");
  const { data: t, error } = await sb
    .from("topics")
    .select(`id,status,script,theme_id,media_usage,reference_media_id,description,projects(id,slug,name,logo_path,visual_identity,default_theme_id,voice_id,banned_words,approval_mode,${SITE_PROJECT_COLUMNS})`)
    .eq("id", topicId)
    .single();
  if (error || !t) throw new Error(`topic ${topicId} not found`);
  if (!["approved", "rendering", "failed"].includes(t.status)) throw new Error(`topic is ${t.status}; only approved (or failed/rendering retries) can be rendered`);
  if (!t.script) throw new Error("topic has no script");
  const p = t.projects as unknown as { id: string; slug: string; name: string; logo_path: string | null; visual_identity: Record<string, string>; default_theme_id: string | null; voice_id: string | null; banned_words: string[] };

  await sb.from("topics").update({ status: "rendering", status_reason: null }).eq("id", topicId);
  log.step("produce", `topic ${topicId} → rendering`);

  try {
    const work = workDir(p.slug, topicId);
    await mkdir(path.join(work, "input"), { recursive: true });

    // theme folder name from the theme row (built-ins map to agent/themes/<slug>)
    const themeId = t.theme_id ?? p.default_theme_id;
    const { data: theme } = themeId ? await sb.from("themes").select("name,template").eq("id", themeId).maybeSingle() : { data: null };
    const themeFolder = (theme?.template as string | undefined) || (theme ? themeSlug(theme.name as string) : "bold-type");

    // C16 — fresh screenshots / clips of the live app, when configured: always for `capture: /a, /b` in the
    // description; otherwise (SITE_AUTO_CAPTURE on) when the topic has no media of its own
    const site = siteConfig(p as unknown as SiteProjectRow);
    if (site.ok) {
      const wanted = pagesFromText((t as { description?: string | null }).description);
      const { count } = await sb.from("topic_media").select("media_id", { count: "exact", head: true }).eq("topic_id", topicId);
      if (wanted || (site.auto && !(count ?? 0))) {
        try {
          const cap = await captureSite({ project: p.slug, topic: topicId, pages: wanted ?? undefined });
          log.step("produce", `site capture: ${cap.captured.length} file(s) attached${cap.errors.length ? ` · ${cap.errors.length} error(s)` : ""}`);
        } catch (err) {
          log.warn("produce", `site capture skipped: ${errorMessage(err)}`); // render goes on with the theme alone
        }
      }
    }

    // media + logo from the private bucket
    const { data: tm } = await sb.from("topic_media").select("position, media_files(storage_path,name,kind)").eq("topic_id", topicId).order("position");
    const mediaFiles: string[] = [];
    for (const row of tm ?? []) {
      const m = row.media_files as unknown as { storage_path: string | null; name: string; kind: string };
      if (!m?.storage_path) continue;
      const local = await download(sb, m.storage_path, path.join(work, "input", path.basename(m.storage_path)));
      if (local) mediaFiles.push(local);
    }
    const logo = p.logo_path ? await download(sb, p.logo_path, path.join(work, "input", `logo${path.extname(p.logo_path)}`)) : null;

    const input: ProduceInput = {
      slug: p.slug,
      topicId,
      script: t.script,
      brand: { name: p.name, primary: p.visual_identity?.primary_color, accent: p.visual_identity?.secondary_color, logo: logo ?? undefined },
      bannedWords: p.banned_words ?? [],
      theme: themeFolder,
      mediaUsage: (t.media_usage as MediaUsage) ?? "auto",
      mediaFiles,
      voiceId: p.voice_id ?? undefined,
      noPreview: opts.noPreview,
      renderEnv: opts.renderEnv,
    };
    const r: ProduceResult = await produceReel(input);
    // E5 — auto-upload on → pick the publish time and move to `scheduled`; off → stays `rendered` for the operator
    let schedule: { status: string; publish_at: string | null; reason: string } | undefined;
    try {
      schedule = await autoSchedule(topicId);
    } catch (err) {
      log.warn("schedule", `topic ${topicId}: ${errorMessage(err)} — left as rendered`);
    }
    return { ok: true, status: schedule?.status ?? "rendered", video_url: r.reel?.videoUrl ?? null, publish_at: schedule?.publish_at ?? null, schedule_reason: schedule?.reason };
  } catch (err) {
    const reason = errorMessage(err).slice(0, 500);
    await sb.from("topics").update({ status: "failed", status_reason: `render: ${reason}` }).eq("id", topicId);
    log.fail("produce", `topic ${topicId} failed: ${reason}`);
    return { ok: false, status: "failed", error: reason };
  }
}

async function download(sb: NonNullable<ReturnType<typeof supabase>>, storagePath: string, dest: string): Promise<string | null> {
  const { data, error } = await sb.storage.from("uploads").download(storagePath);
  if (error || !data) {
    log.warn("media", `could not download ${storagePath}: ${error?.message ?? "no data"}`);
    return null;
  }
  await writeFile(dest, Buffer.from(await data.arrayBuffer()));
  return dest;
}

export function themeSlug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

