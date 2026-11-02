/**
 * C5 — word-timed kinetic subtitles from ElevenLabs character timestamps.
 * characters[] → words with start/end → groups of ≤ 3 words or ≤ 1.2 s → captions.json + .srt
 * Times are shifted by each scene's start so they are composition-relative.
 */
import type { Alignment } from "../tts/elevenlabs.js";

export interface Word {
  text: string;
  start: number;
  end: number;
}

export interface Caption {
  scene: number;
  start: number;
  end: number;
  text: string;
  words: Word[];
}

export function wordsFromAlignment(a: Alignment): Word[] {
  const words: Word[] = [];
  let cur = "";
  let start = 0;
  let end = 0;
  for (let i = 0; i < a.characters.length; i++) {
    const ch = a.characters[i];
    const s = a.character_start_times_seconds[i] ?? end;
    const e = a.character_end_times_seconds[i] ?? s;
    if (/\s/.test(ch)) {
      if (cur) words.push({ text: cur, start, end });
      cur = "";
      continue;
    }
    if (!cur) start = s;
    cur += ch;
    end = e;
  }
  if (cur) words.push({ text: cur, start, end });
  return words;
}

export interface GroupOptions {
  maxWords?: number;
  maxSeconds?: number;
  /** composition-relative hard limit (the scene's end) — no caption may outlive its scene */
  maxEnd?: number;
}

/** Groups words into caption chunks; breaks early at sentence punctuation. */
export function groupWords(words: Word[], sceneIndex: number, offset = 0, opts: GroupOptions = {}): Caption[] {
  const maxWords = opts.maxWords ?? 3;
  const maxSeconds = opts.maxSeconds ?? 1.2;
  const out: Caption[] = [];
  let buf: Word[] = [];
  const flush = () => {
    if (!buf.length) return;
    out.push({
      scene: sceneIndex,
      start: round3(buf[0].start + offset),
      end: round3(buf[buf.length - 1].end + offset),
      text: buf.map((w) => w.text).join(" "),
      words: buf.map((w) => ({ text: w.text, start: round3(w.start + offset), end: round3(w.end + offset) })),
    });
    buf = [];
  };
  for (const w of words) {
    buf.push(w);
    const span = buf[buf.length - 1].end - buf[0].start;
    if (buf.length >= maxWords || span >= maxSeconds || /[.!?]$/.test(w.text)) flush();
  }
  flush();
  // avoid gaps/overlaps: each caption ends where the next starts (max 0.3 s hold)
  for (let i = 0; i < out.length - 1; i++) {
    out[i].end = round3(Math.min(out[i + 1].start, out[i].end + 0.3));
  }
  if (out.length) out[out.length - 1].end = round3(out[out.length - 1].end + 0.3);
  if (opts.maxEnd !== undefined) {
    for (const c of out) {
      c.end = round3(Math.min(c.end, opts.maxEnd));
      if (c.end <= c.start) c.end = round3(c.start + 0.05);
    }
  }
  return out;
}

export function toSrt(captions: Caption[]): string {
  return captions
    .map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.text}\n`)
    .join("\n");
}

export function srtTime(s: number): string {
  const ms = Math.round(s * 1000);
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const sec = Math.floor((ms % 60_000) / 1000);
  const rem = ms % 1000;
  return `${pad(h)}:${pad(m)}:${pad(sec)},${String(rem).padStart(3, "0")}`;
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
