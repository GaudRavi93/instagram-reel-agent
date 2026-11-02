/**
 * C9 — validate with ffprobe, save to projects/<slug>/videos/, upload to the `reels` bucket,
 * update the topic row (status rendered). Without Supabase (Phase 0 / --mock) it stops after the local copy.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { videosDir } from "../config.js";
import { now } from "../lib/clock.js";
import { log } from "../lib/log.js";
import { supabase, uploadFile } from "../lib/supabase.js";
import { checkProbe, copyTo, probeVideo, type ProbeResult } from "./index.js";

export interface FinalizeInput {
  slug: string;
  topicId: string;
  mp4: string;
  cover: string;
  compositionPath: string;
  expectedDurationS: number;
}

export interface ReelRecord {
  videoLocalPath: string;
  coverLocalPath: string;
  videoStoragePath: string | null;
  videoUrl: string | null;
  coverUrl: string | null;
  durationS: number;
  sizeBytes: number;
  renderedAt: string;
  probe: ProbeResult;
}

export async function finalizeReel(input: FinalizeInput): Promise<ReelRecord> {
  const probe = await probeVideo(input.mp4);
  const problems = checkProbe(probe, input.expectedDurationS);
  if (problems.length) throw new Error(`rendered video failed checks: ${problems.join("; ")}`);
  log.ok("finalize", `ffprobe ok: ${probe.width}×${probe.height} ${probe.videoCodec}/${probe.audioCodec} ${probe.durationS.toFixed(2)} s ${(probe.sizeBytes / 1e6).toFixed(1)} MB`);

  const dir = videosDir(input.slug);
  const videoLocalPath = await copyTo(input.mp4, path.join(dir, `${input.topicId}.mp4`));
  const coverLocalPath = await copyTo(input.cover, path.join(dir, `${input.topicId}.jpg`));
  log.ok("finalize", `saved → ${path.relative(process.cwd(), videoLocalPath)}`);

  const record: ReelRecord = {
    videoLocalPath,
    coverLocalPath,
    videoStoragePath: null,
    videoUrl: null,
    coverUrl: null,
    durationS: probe.durationS,
    sizeBytes: probe.sizeBytes,
    renderedAt: now().toISOString(),
    probe,
  };

  const sb = supabase();
  if (!sb) {
    log.warn("finalize", "Supabase not configured — skipped upload + topic update (local only)");
    return record;
  }

  const objectBase = `${input.slug}/${input.topicId}`;
  const video = await uploadFile("reels", `${objectBase}.mp4`, await readFile(videoLocalPath), "video/mp4");
  const cover = await uploadFile("reels", `${objectBase}.jpg`, await readFile(coverLocalPath), "image/jpeg");
  record.videoStoragePath = video.path;
  record.videoUrl = video.publicUrl;
  record.coverUrl = cover.publicUrl;
  log.ok("finalize", `uploaded → reels/${objectBase}.mp4`);

  if (!isUuid(input.topicId)) {
    log.warn("finalize", `topic "${input.topicId}" is a local fixture (not a UUID) — no topics row to update`);
    return record;
  }

  const { error } = await sb
    .from("topics")
    .update({
      status: "rendered",
      status_reason: null,
      composition_path: input.compositionPath,
      video_local_path: videoLocalPath,
      video_storage_path: record.videoStoragePath,
      video_url: record.videoUrl,
      cover_url: record.coverUrl,
      duration_s: Math.round(probe.durationS * 100) / 100,
      rendered_at: record.renderedAt,
    })
    .eq("id", input.topicId);
  if (error) throw new Error(`topics update: ${error.message}`);
  log.ok("finalize", "topic → rendered");
  return record;
}

export function isUuid(s: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
}
