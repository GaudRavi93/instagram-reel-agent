/**
 * Theme + reference-video commands (C14 / F5 / 8.2):
 *   themePending      themes waiting for analysis ("new theme from video" in the dashboard)
 *   analyzeReference  download the reference (Storage, local file or URL via yt-dlp) → analyzeVideo → media_files.analysis
 *   themeSave         write the prompt Claude wrote, clear `pending`
 */
import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { projectsDir } from "./config.js";
import { exists } from "./lib/fs.js";
import { log } from "./lib/log.js";
import { supabase } from "./lib/supabase.js";
import { analyzeVideo, type Analysis } from "./reference/analyze.js";

const execFileP = promisify(execFile);

function db() {
  const sb = supabase();
  if (!sb) throw new Error("Supabase is not configured — theme commands need the database");
  return sb;
}

export interface PendingTheme {
  theme_id: string;
  name: string;
  template: string;
  media_id: string | null;
  source_url: string | null;
  storage_path: string | null;
}

export async function themePending(): Promise<PendingTheme[]> {
  const sb = db();
  const { data, error } = await sb.from("themes").select("id,name,template,reference_media_id,media_files(id,source_url,storage_path)").eq("pending", true);
  if (error) throw new Error(error.message);
  return (data ?? []).map((t) => {
    const m = t.media_files as unknown as { id: string; source_url: string | null; storage_path: string | null } | null;
    return { theme_id: t.id, name: t.name, template: t.template, media_id: m?.id ?? null, source_url: m?.source_url ?? null, storage_path: m?.storage_path ?? null };
  });
}

export interface AnalyzeOptions {
  themeId?: string;
  topicId?: string;
  mediaId?: string;
  file?: string;
  url?: string;
  noTranscript?: boolean;
}

export interface AnalyzeResult {
  out_dir: string;
  analysis_md: string;
  frames: string[];
  media_id: string | null;
  summary: Pick<Analysis, "duration_s" | "cuts_per_minute" | "avg_shot_s" | "words_per_minute" | "notes">;
}

/** Resolve the video from a theme / topic / media id / file / URL, analyse it, store the result on media_files.analysis. */
export async function analyzeReference(opts: AnalyzeOptions): Promise<AnalyzeResult> {
  const sb = supabase();
  let mediaId = opts.mediaId ?? null;
  let sourceUrl = opts.url ?? null;
  let storagePath: string | null = null;
  let label = "local";

  if (sb && (opts.themeId || opts.topicId)) {
    const table = opts.themeId ? "themes" : "topics";
    const { data } = await sb.from(table).select("reference_media_id").eq("id", opts.themeId ?? opts.topicId!).single();
    mediaId = (data?.reference_media_id as string | null) ?? null;
    if (!mediaId) throw new Error(`${table} ${opts.themeId ?? opts.topicId} has no reference video`);
    label = opts.themeId ? `theme-${opts.themeId}` : `topic-${opts.topicId}`;
  }
  if (sb && mediaId) {
    const { data: m } = await sb.from("media_files").select("source_url,storage_path").eq("id", mediaId).single();
    sourceUrl = sourceUrl ?? (m?.source_url as string | null) ?? null;
    storagePath = (m?.storage_path as string | null) ?? null;
    if (label === "local") label = `media-${mediaId}`;
  }

  const outDir = path.join(projectsDir(), "_reference", label.replace(/[^a-z0-9-]/gi, "-"));
  await mkdir(outDir, { recursive: true });

  let file = opts.file ?? null;
  if (!file && storagePath && sb) {
    const { data, error } = await sb.storage.from("uploads").download(storagePath);
    if (error || !data) throw new Error(`download ${storagePath}: ${error?.message ?? "no data"}`);
    file = path.join(outDir, `source${path.extname(storagePath) || ".mp4"}`);
    await writeFile(file, Buffer.from(await data.arrayBuffer()));
    log.ok("analyze", `downloaded ${storagePath}`);
  }
  if (!file && sourceUrl) file = await downloadUrl(sourceUrl, outDir);
  if (!file || !(await exists(file))) throw new Error("no video to analyse (give --file, --url, --media, --theme or --topic)");

  const a = await analyzeVideo(file, outDir, { transcribe: !opts.noTranscript });
  const stored = { ...a, frames: a.frames.map((f) => path.relative(outDir, f)), source: path.basename(a.source) };
  if (sb && mediaId) {
    const { error } = await sb.from("media_files").update({ analysis: stored }).eq("id", mediaId);
    if (error) log.warn("analyze", `could not store analysis: ${error.message}`);
    else log.ok("analyze", `analysis stored on media_files ${mediaId}`);
  }
  return {
    out_dir: outDir,
    analysis_md: path.join(outDir, "analysis.md"),
    frames: a.frames,
    media_id: mediaId,
    summary: { duration_s: a.duration_s, cuts_per_minute: a.cuts_per_minute, avg_shot_s: a.avg_shot_s, words_per_minute: a.words_per_minute, notes: a.notes },
  };
}

/** Instagram / YouTube / TikTok links need yt-dlp (brew install yt-dlp); without it the operator uploads the file instead. */
async function downloadUrl(url: string, outDir: string): Promise<string> {
  const target = path.join(outDir, "source.mp4");
  try {
    await execFileP("yt-dlp", ["-f", "mp4/best", "--no-playlist", "-o", target, url], { maxBuffer: 16 * 1024 * 1024 });
    log.ok("analyze", `downloaded ${url}`);
    return target;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") throw new Error("yt-dlp is not installed (brew install yt-dlp) — upload the video file instead of a link");
    throw new Error(`yt-dlp failed for ${url}: ${(e as Error).message.slice(0, 300)}`);
  }
}

export async function themeSave(themeId: string, input: { prompt: string; name?: string; template?: string }): Promise<void> {
  const sb = db();
  if (!input.prompt.trim()) throw new Error("prompt is empty");
  if (input.prompt.length > 4000) throw new Error(`prompt is ${input.prompt.length} chars (max 4,000)`);
  const patch: Record<string, unknown> = { prompt: input.prompt.trim(), pending: false, source: "video" };
  if (input.name) patch.name = input.name.trim();
  if (input.template) patch.template = input.template;
  const { error } = await sb.from("themes").update(patch).eq("id", themeId);
  if (error) throw new Error(error.message);
  log.ok("theme", `${themeId} saved (${input.prompt.length} chars)`);
}

/** Short pacing summary for the script context (SRS 2.4: copy the reference's pacing and structure). */
export function pacingNotes(analysis: Partial<Analysis> | null | undefined): string | null {
  if (!analysis || !analysis.duration_s) return null;
  const bits = [
    `${analysis.duration_s} s long`,
    `${analysis.cuts?.length ?? 0} cuts (${analysis.cuts_per_minute ?? 0}/min, avg shot ${analysis.avg_shot_s ?? "?"} s)`,
    analysis.first_cut_s !== null && analysis.first_cut_s !== undefined ? `first cut at ${analysis.first_cut_s} s` : "",
    analysis.words_per_minute ? `${analysis.words_per_minute} wpm narration` : "",
    ...(analysis.notes ?? []),
  ].filter(Boolean);
  const transcript = analysis.transcript_text ? ` Transcript (structure only — do not copy words): "${analysis.transcript_text.slice(0, 600)}${analysis.transcript_text.length > 600 ? "…" : ""}"` : "";
  return bits.join("; ") + "." + transcript;
}
