/**
 * C14 — reference-video analyzer (R9): Claude cannot watch a video, so we extract what it can read.
 *   · ffprobe   → duration, size, fps
 *   · ffmpeg    → scene-change timestamps (cuts) + one key frame per cut (max 12) + evenly spaced frames
 *   · ffmpeg    → 16 kHz mono wav → whisper.cpp (whisper-cli) transcript with timestamps (optional)
 * Output: <out>/analysis.json + <out>/analysis.md + <out>/frames/*.jpg. The theme-from-video skill reads
 * the frames (as images) and the markdown, then writes the theme prompt or pacing notes.
 */
import { execFile } from "node:child_process";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { env } from "../config.js";
import { exists } from "../lib/fs.js";
import { log } from "../lib/log.js";

const execFileP = promisify(execFile);

export interface Analysis {
  source: string;
  duration_s: number;
  width: number;
  height: number;
  fps: number;
  cuts: number[];
  cuts_per_minute: number;
  avg_shot_s: number;
  first_cut_s: number | null;
  frames: string[];
  transcript: { start: number; end: number; text: string }[] | null;
  transcript_text: string | null;
  words_per_minute: number | null;
  notes: string[];
}

export async function analyzeVideo(file: string, outDir: string, opts: { sceneThreshold?: number; maxFrames?: number; transcribe?: boolean } = {}): Promise<Analysis> {
  const framesDir = path.join(outDir, "frames");
  await mkdir(framesDir, { recursive: true });
  const threshold = opts.sceneThreshold ?? 0.3;
  const maxFrames = opts.maxFrames ?? 12;

  // 1. probe
  const { stdout } = await execFileP("ffprobe", ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", file]);
  const j = JSON.parse(stdout) as { format: { duration: string }; streams: { codec_type: string; width?: number; height?: number; r_frame_rate?: string }[] };
  const v = j.streams.find((s) => s.codec_type === "video");
  const duration = Number(j.format.duration);
  const fps = v?.r_frame_rate ? Number(v.r_frame_rate.split("/")[0]) / Number(v.r_frame_rate.split("/")[1] || 1) : 30;
  log.ok("analyze", `${path.basename(file)} ${v?.width}×${v?.height} ${duration.toFixed(1)} s ${fps.toFixed(0)} fps`);

  // 2. scene changes (cuts): score every frame, then pick peaks above an adaptive threshold
  //    (footage cuts score 0.3+, typography Reels with animated transitions only 0.05–0.15)
  const { stderr } = await execFileP("ffmpeg", ["-v", "info", "-i", file, "-vf", "select='gte(scene,0)',metadata=print", "-f", "null", "-"], { maxBuffer: 64 * 1024 * 1024 }).catch((e: Error & { stderr?: string }) => ({ stderr: e.stderr ?? "" }));
  const cuts = detectCuts(stderr, threshold);
  const cutsPerMin = duration > 0 ? (cuts.length / duration) * 60 : 0;
  const avgShot = duration / (cuts.length + 1);
  log.ok("analyze", `${cuts.length} cuts · ${cutsPerMin.toFixed(1)}/min · avg shot ${avgShot.toFixed(1)} s`);

  // 3. key frames: at each cut (+0.2 s), capped; plus evenly spaced fallback when there are few cuts
  const times = new Set<number>();
  times.add(0.3);
  for (const t of cuts.slice(0, maxFrames - 2)) times.add(Math.min(duration - 0.1, t + 0.2));
  const even = Math.max(4, Math.min(6, maxFrames - times.size));
  for (let i = 1; i <= even; i++) times.add(Math.round(((duration * i) / (even + 1)) * 10) / 10);
  const frames: string[] = [];
  for (const [i, t] of [...times].sort((a, b) => a - b).slice(0, maxFrames).entries()) {
    const out = path.join(framesDir, `frame-${String(i + 1).padStart(2, "0")}-${t.toFixed(1)}s.jpg`);
    await execFileP("ffmpeg", ["-y", "-v", "error", "-ss", String(t), "-i", file, "-frames:v", "1", "-vf", "scale=540:-2", "-q:v", "3", out]);
    frames.push(out);
  }

  // 4. transcript (whisper.cpp)
  let transcript: Analysis["transcript"] = null;
  let transcriptText: string | null = null;
  let wpm: number | null = null;
  if (opts.transcribe ?? true) {
    const wav = path.join(outDir, "audio16k.wav");
    await execFileP("ffmpeg", ["-y", "-v", "error", "-i", file, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wav]);
    const r = await transcribe(wav, outDir);
    if (r) {
      transcript = r;
      transcriptText = r.map((s) => s.text).join(" ").replace(/\s+/g, " ").trim();
      const words = transcriptText.split(/\s+/).filter(Boolean).length;
      wpm = duration > 0 ? Math.round((words / duration) * 60) : null;
      log.ok("analyze", `transcript: ${words} words · ${wpm} wpm`);
    } else log.warn("analyze", "no transcript (whisper-cli / WHISPER_MODEL not available) — frames + pacing only");
  }

  const notes: string[] = [];
  if (cutsPerMin >= 20) notes.push("very fast cutting (≥ 20 cuts/min): hard cuts, one idea per shot");
  else if (cutsPerMin >= 10) notes.push("fast cutting (10–20 cuts/min)");
  else if (cutsPerMin >= 4) notes.push("moderate pacing (4–10 cuts/min)");
  else notes.push("slow pacing (< 4 cuts/min): long holds, motion inside the shot carries it");
  if (cuts[0] !== undefined && cuts[0] < 2) notes.push(`hook cut within ${cuts[0].toFixed(1)} s`);
  if (wpm) notes.push(wpm > 170 ? "fast narration (> 170 wpm)" : wpm < 120 ? "slow, deliberate narration (< 120 wpm)" : "conversational narration pace");
  if (v?.width && v?.height) notes.push(v.height > v.width ? "vertical 9:16" : "NOT vertical — framing must be re-thought for Reels");

  const analysis: Analysis = {
    source: file,
    duration_s: Math.round(duration * 10) / 10,
    width: v?.width ?? 0,
    height: v?.height ?? 0,
    fps: Math.round(fps),
    cuts: cuts.map((c) => Math.round(c * 10) / 10),
    cuts_per_minute: Math.round(cutsPerMin * 10) / 10,
    avg_shot_s: Math.round(avgShot * 10) / 10,
    first_cut_s: cuts[0] !== undefined ? Math.round(cuts[0] * 10) / 10 : null,
    frames,
    transcript,
    transcript_text: transcriptText,
    words_per_minute: wpm,
    notes,
  };
  await writeFile(path.join(outDir, "analysis.json"), JSON.stringify(analysis, null, 2));
  await writeFile(path.join(outDir, "analysis.md"), toMarkdown(analysis), "utf8");
  return analysis;
}

/** whisper.cpp CLI (brew install whisper-cpp → `whisper-cli`; older builds ship `whisper-cpp`/`main`). */
async function transcribe(wav: string, outDir: string): Promise<{ start: number; end: number; text: string }[] | null> {
  const model = env().WHISPER_MODEL;
  if (!model || !(await exists(model))) return null;
  const base = path.join(outDir, "transcript");
  for (const bin of ["whisper-cli", "whisper-cpp", "whisper"]) {
    try {
      await execFileP(bin, ["-m", model, "-f", wav, "-oj", "-of", base, "-np", "-nt"], { maxBuffer: 16 * 1024 * 1024 });
      const j = JSON.parse(await readFile(`${base}.json`, "utf8")) as { transcription: { offsets: { from: number; to: number }; text: string }[] };
      return j.transcription.map((s) => ({ start: s.offsets.from / 1000, end: s.offsets.to / 1000, text: s.text.trim() })).filter((s) => s.text);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") continue;
      log.warn("analyze", `${bin} failed: ${(e as Error).message.slice(0, 200)}`);
      return null;
    }
  }
  return null;
}

/** Parse `metadata=print` output → (pts_time, scene_score) pairs → cut times. Exported for tests. */
export function detectCuts(ffmpegLog: string, maxThreshold = 0.3, minGapS = 0.5): number[] {
  const scores: { t: number; s: number }[] = [];
  let t = -1;
  for (const line of ffmpegLog.split("\n")) {
    const pt = line.match(/pts_time:([\d.]+)/);
    if (pt) t = Number(pt[1]);
    const sc = line.match(/lavfi\.scene_score=([\d.]+)/);
    if (sc && t >= 0) scores.push({ t, s: Number(sc[1]) });
  }
  if (scores.length < 3) return [];
  const vals = scores.map((x) => x.s);
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
  const std = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length);
  const thr = Math.min(maxThreshold, Math.max(0.04, mean + 3 * std));
  const cuts: number[] = [];
  for (let i = 0; i < scores.length; i++) {
    const { t: time, s } = scores[i];
    if (s < thr || time < 0.2) continue;
    const prev = scores[i - 1]?.s ?? 0;
    const next = scores[i + 1]?.s ?? 0;
    if (s < prev || s < next) continue; // keep local peaks only
    if (cuts.length && time - cuts[cuts.length - 1] < minGapS) continue;
    cuts.push(Math.round(time * 100) / 100);
  }
  return cuts;
}

export function toMarkdown(a: Analysis): string {
  const lines = [
    `# Reference video analysis`,
    ``,
    `- Source: ${path.basename(a.source)}`,
    `- ${a.width}×${a.height} · ${a.duration_s} s · ${a.fps} fps`,
    `- Cuts: ${a.cuts.length} (${a.cuts_per_minute}/min) · average shot ${a.avg_shot_s} s · first cut ${a.first_cut_s ?? "—"} s`,
    `- Cut times (s): ${a.cuts.join(", ") || "none detected"}`,
    a.words_per_minute ? `- Narration: ${a.words_per_minute} wpm` : `- Narration: no transcript`,
    `- Notes: ${a.notes.join("; ")}`,
    ``,
    `## Key frames (look at each image)`,
    ...a.frames.map((f) => `- ${f}`),
    ``,
    `## Transcript`,
    a.transcript ? a.transcript.map((s) => `[${s.start.toFixed(1)}–${s.end.toFixed(1)}] ${s.text}`).join("\n") : "(none)",
    ``,
  ];
  return lines.join("\n");
}

export async function listFrames(outDir: string): Promise<string[]> {
  const dir = path.join(outDir, "frames");
  return (await readdir(dir)).filter((f) => f.endsWith(".jpg")).sort().map((f) => path.join(dir, f));
}
