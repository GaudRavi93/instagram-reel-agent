/**
 * C8 — render: 3 s preview first (cheap failure), then the full `hyperframes render`,
 * then ffmpeg loudness-normalises the mixed audio and grabs a cover frame.
 * HyperFrames mixes the <audio> clips itself; ffmpeg only normalises and re-muxes.
 */
import { execFile } from "node:child_process";
import { copyFile, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { RENDER } from "../config.js";
import { ensureDir } from "../lib/fs.js";
import { log } from "../lib/log.js";

const execFileP = promisify(execFile);

export interface RenderOptions {
  workDir: string;
  /** render only the first RENDER.previewSeconds as a smoke test (default true) */
  preview?: boolean;
  quality?: "draft" | "looks" | "delivery";
  /** extra env for the child (e.g. PUPPETEER_EXECUTABLE_PATH) */
  env?: NodeJS.ProcessEnv;
}

export interface RenderResult {
  rawMp4: string;
  mp4: string;
  cover: string;
  previewMp4?: string;
}

export async function renderComposition(opts: RenderOptions): Promise<RenderResult> {
  const renders = await ensureDir(path.join(opts.workDir, "renders"));
  const childEnv = { ...process.env, ...opts.env };
  const hf = async (args: string[]) => {
    const { stdout, stderr } = await execFileP("npx", ["--yes", "hyperframes@0.8.211", ...args], {
      cwd: opts.workDir,
      env: childEnv,
      maxBuffer: 64 * 1024 * 1024,
    }).catch((err: Error & { stdout?: string; stderr?: string }) => {
      throw new Error(`hyperframes ${args[0]} failed: ${(err.stderr || err.stdout || err.message).slice(-1500)}`);
    });
    return stdout + stderr;
  };

  await ensureProjectFiles(opts.workDir);

  let previewMp4: string | undefined;
  if (opts.preview ?? true) {
    const previewHtml = await makePreviewHtml(opts.workDir);
    previewMp4 = path.join(renders, "preview.mp4");
    log.step("render", `preview ${RENDER.previewSeconds} s`);
    try {
      await hf(["render", ".", "-c", previewHtml, "-o", previewMp4, "--fps", String(RENDER.fps), "--quality", "draft", "--quiet"]);
    } finally {
      // a second root-level composition file would fail the full render's lint
      await rm(path.join(opts.workDir, previewHtml), { force: true });
    }
    log.ok("render", `preview ok → ${path.relative(opts.workDir, previewMp4)}`);
  }

  const rawMp4 = path.join(renders, "reel.raw.mp4");
  log.step("render", `full render @ ${RENDER.fps} fps (${opts.quality ?? "looks"})`);
  const out = await hf(["render", ".", "-o", rawMp4, "--fps", String(RENDER.fps), "--quality", opts.quality ?? "looks", "--strict", "--quiet"]);
  if (/error/i.test(out) && !/0 errors/i.test(out)) log.warn("render", out.trim().split("\n").slice(-3).join(" | "));
  log.ok("render", `raw → ${path.relative(opts.workDir, rawMp4)}`);

  const mp4 = path.join(renders, "reel.mp4");
  await execFileP("ffmpeg", [
    "-y", "-i", rawMp4,
    "-c:v", "copy",
    "-af", "loudnorm=I=-14:TP=-1.5:LRA=11",
    "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
    "-movflags", "+faststart",
    mp4,
  ]);
  const cover = path.join(renders, "cover.jpg");
  await execFileP("ffmpeg", ["-y", "-ss", "0.6", "-i", mp4, "-frames:v", "1", "-q:v", "2", cover]);
  log.ok("render", "loudnorm + cover done");
  return { rawMp4, mp4, cover, previewMp4 };
}

/** HyperFrames wants a project folder; index.html alone renders, but hyperframes.json keeps lint quiet. */
async function ensureProjectFiles(workDir: string): Promise<void> {
  const cfg = path.join(workDir, "hyperframes.json");
  try {
    await readFile(cfg);
  } catch {
    await writeFile(cfg, JSON.stringify({ paths: { blocks: "compositions", components: "compositions/components", assets: "assets" }, media: { autoProxy: false } }, null, 2));
  }
}

/** Same composition, root data-duration clamped to the preview length. */
async function makePreviewHtml(workDir: string): Promise<string> {
  const html = await readFile(path.join(workDir, "index.html"), "utf8");
  const preview = html.replace(/(data-composition-id="[^"]+"[\s\S]*?data-duration=")([\d.]+)(")/, `$1${RENDER.previewSeconds}$3`);
  const file = path.join(workDir, "preview.html");
  await writeFile(file, preview, "utf8");
  return "preview.html";
}

export interface ProbeResult {
  durationS: number;
  width: number;
  height: number;
  videoCodec: string;
  audioCodec: string | null;
  sizeBytes: number;
}

export async function probeVideo(file: string): Promise<ProbeResult> {
  const { stdout } = await execFileP("ffprobe", ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", file]);
  const j = JSON.parse(stdout) as {
    format: { duration: string; size: string };
    streams: { codec_type: string; codec_name: string; width?: number; height?: number }[];
  };
  const v = j.streams.find((s) => s.codec_type === "video");
  const a = j.streams.find((s) => s.codec_type === "audio");
  if (!v) throw new Error("ffprobe: no video stream");
  return {
    durationS: Number(j.format.duration),
    width: v.width ?? 0,
    height: v.height ?? 0,
    videoCodec: v.codec_name,
    audioCodec: a?.codec_name ?? null,
    sizeBytes: Number(j.format.size),
  };
}

/** R4: MP4 H.264/AAC, 1080×1920, 3 s–15 min; and the length must match the timeline. */
export function checkProbe(p: ProbeResult, expectedDurationS: number): string[] {
  const errors: string[] = [];
  if (p.videoCodec !== "h264") errors.push(`video codec ${p.videoCodec} (need h264)`);
  if (p.audioCodec !== "aac") errors.push(`audio codec ${p.audioCodec ?? "none"} (need aac)`);
  if (p.width !== RENDER.width || p.height !== RENDER.height) errors.push(`size ${p.width}×${p.height} (need ${RENDER.width}×${RENDER.height})`);
  if (p.durationS < 3 || p.durationS > 15 * 60) errors.push(`duration ${p.durationS.toFixed(1)} s outside Instagram's 3 s–15 min`);
  if (Math.abs(p.durationS - expectedDurationS) > 0.6) errors.push(`duration ${p.durationS.toFixed(2)} s ≠ timeline ${expectedDurationS} s`);
  return errors;
}

export async function copyTo(src: string, dest: string): Promise<string> {
  await ensureDir(path.dirname(dest));
  await copyFile(src, dest);
  return dest;
}
