/**
 * C4 — narration per scene with character timestamps.
 * POST https://api.elevenlabs.io/v1/text-to-speech/{voice_id}/with-timestamps
 *   → { audio_base64, alignment: { characters[], character_start_times_seconds[], character_end_times_seconds[] } }
 * Cached by sha256(voice + model + text) in <work>/audio so retries are free.
 * --mock writes silence of a plausible length with synthetic timestamps (no API call).
 */
import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { env, isMock, require as requireEnv } from "../config.js";
import { ensureDir, exists, readJson, sha256, writeJson } from "../lib/fs.js";
import { log } from "../lib/log.js";
import { fetchJson, withRetry } from "../lib/retry.js";

const execFileP = promisify(execFile);

export interface Alignment {
  characters: string[];
  character_start_times_seconds: number[];
  character_end_times_seconds: number[];
}

export interface SceneAudio {
  index: number;
  file: string; // absolute path to mp3
  durationS: number;
  alignment: Alignment;
  text: string;
  cached: boolean;
}

interface TtsResponse {
  audio_base64: string;
  alignment: Alignment | null;
  normalized_alignment: Alignment | null;
}

export interface TtsOptions {
  voiceId?: string;
  modelId?: string;
  outDir: string;
}

export async function synthesizeScenes(narrations: string[], opts: TtsOptions): Promise<SceneAudio[]> {
  const out: SceneAudio[] = [];
  for (const [i, text] of narrations.entries()) {
    out.push(await synthesizeOne(i, text, opts));
    log.ok("tts", `scene ${i + 1}/${narrations.length} ${out[i].cached ? "(cached)" : ""} ${out[i].durationS.toFixed(2)} s`);
  }
  return out;
}

export async function synthesizeOne(index: number, text: string, opts: TtsOptions): Promise<SceneAudio> {
  const e = env();
  const voiceId = opts.voiceId ?? e.ELEVENLABS_VOICE_ID ?? "mock-voice";
  const modelId = opts.modelId ?? e.ELEVENLABS_MODEL_ID;
  const key = sha256(`${isMock() ? "mock" : voiceId}|${modelId}|${text}`).slice(0, 16);
  const dir = await ensureDir(path.join(opts.outDir, "audio"));
  const mp3 = path.join(dir, `scene-${index + 1}-${key}.mp3`);
  const meta = `${mp3}.json`;

  if ((await exists(mp3)) && (await exists(meta))) {
    const m = await readJson<{ durationS: number; alignment: Alignment }>(meta);
    return { index, file: mp3, durationS: m.durationS, alignment: m.alignment, text, cached: true };
  }

  let alignment: Alignment;
  if (isMock()) {
    alignment = syntheticAlignment(text);
    const dur = alignment.character_end_times_seconds.at(-1) ?? 1;
    await writeSilence(mp3, dur + 0.2);
  } else {
    requireEnv(["ELEVENLABS_API_KEY", "ELEVENLABS_VOICE_ID"], "ElevenLabs TTS");
    const url = `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}/with-timestamps?output_format=mp3_44100_128`;
    const res = await withRetry(
      () =>
        fetchJson<TtsResponse>(url, {
          method: "POST",
          headers: { "xi-api-key": e.ELEVENLABS_API_KEY!, "Content-Type": "application/json" },
          body: JSON.stringify({ text, model_id: modelId }),
        }),
      { label: "elevenlabs", onRetry: (err, a, d) => log.warn("tts", `retry ${a} in ${d / 1000}s: ${(err as Error).message}`) },
    );
    await writeFile(mp3, Buffer.from(res.audio_base64, "base64"));
    alignment = res.alignment ?? res.normalized_alignment ?? syntheticAlignment(text);
  }

  const durationS = await probeDuration(mp3).catch(() => alignment.character_end_times_seconds.at(-1) ?? 1);
  await writeJson(meta, { durationS, alignment });
  return { index, file: mp3, durationS, alignment, text, cached: false };
}

/** ~15 characters per second, a realistic speaking pace, so mock timelines look right. */
export function syntheticAlignment(text: string, charsPerSecond = 15): Alignment {
  const characters = [...text];
  const step = 1 / charsPerSecond;
  const starts = characters.map((_, i) => round3(i * step));
  const ends = characters.map((_, i) => round3((i + 1) * step));
  return { characters, character_start_times_seconds: starts, character_end_times_seconds: ends };
}

async function writeSilence(file: string, seconds: number): Promise<void> {
  await execFileP("ffmpeg", ["-y", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono", "-t", seconds.toFixed(2), "-q:a", "9", "-acodec", "libmp3lame", file]);
}

export async function probeDuration(file: string): Promise<number> {
  const { stdout } = await execFileP("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", file]);
  const d = Number(stdout.trim());
  if (!Number.isFinite(d)) throw new Error(`ffprobe: no duration for ${file}`);
  return d;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export async function readAudioBuffer(file: string): Promise<Buffer> {
  return readFile(file);
}
