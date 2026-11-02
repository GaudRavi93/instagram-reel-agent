/**
 * C7 — fill a theme's slot-based template with the script, timeline, captions, audio and media.
 * The theme owns look + motion (template.html); this file owns structure, so every Reel has
 * exactly the clips the validator expects. Claude (reel-composer skill) may post-edit the result
 * within the rules in compose/validate.ts.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Caption } from "../captions/index.js";
import type { Script } from "../schemas/script.js";
import type { SceneAudio } from "../tts/elevenlabs.js";
import type { Timeline } from "./timeline.js";

export interface Brand {
  name: string;
  primary?: string;
  accent?: string;
  ground?: string;
  ink?: string;
  /** path relative to the work dir, e.g. "media/logo.png" */
  logo?: string;
}

export interface MediaRef {
  /** path relative to the work dir, e.g. "media/photo-1.jpg" */
  file: string;
  kind: "image" | "clip";
}

export interface FillInput {
  templatePath: string;
  script: Script;
  timeline: Timeline;
  captions: Caption[];
  audio: SceneAudio[];
  /** work dir, so audio paths can be made relative */
  workDir: string;
  brand: Brand;
  media?: MediaRef[];
}

interface ThemeDefaults {
  ground?: string;
  ink?: string;
  primary?: string;
  accent?: string;
}

/** Each theme folder may carry theme.json with its default palette; brand colours override primary/accent. */
async function themeDefaults(templatePath: string): Promise<ThemeDefaults> {
  try {
    return JSON.parse(await readFile(path.join(path.dirname(templatePath), "theme.json"), "utf8")) as ThemeDefaults;
  } catch {
    return {};
  }
}

export async function fillTemplate(input: FillInput): Promise<string> {
  const tpl = await readFile(input.templatePath, "utf8");
  const defaults = await themeDefaults(input.templatePath);
  const { script, timeline } = input;
  const brand: Brand = {
    ...input.brand,
    primary: input.brand.primary ?? defaults.primary,
    accent: input.brand.accent ?? defaults.accent,
    ground: input.brand.ground ?? defaults.ground,
    ink: input.brand.ink ?? defaults.ink,
  };
  const media = input.media ?? [];
  const usage = timeline.mediaUsage;
  const lastSceneIndex = script.scenes.length - 1;

  const scenesJson = timeline.scenes.map((s) => ({
    index: s.index,
    start: s.start,
    duration: s.duration,
    hasBg: sceneHasBackground(s.index, usage, media.length, lastSceneIndex),
  }));

  const slots = timeline.slots
    .map((slot) => {
      if (slot.kind === "broll") {
        const m = media[slot.mediaIndex];
        return `<section id="broll-${slot.mediaIndex + 1}-${slot.start}" class="clip broll" data-start="${slot.start}" data-duration="${slot.duration}" data-track-index="0">${mediaTag(m, true)}</section>`;
      }
      const scene = script.scenes[slot.index];
      const bg = sceneHasBackground(slot.index, usage, media.length, lastSceneIndex)
        ? `${mediaTag(media[slot.index % media.length], false, "bg")}<div class="shade"></div>`
        : "";
      const cls = ["clip", "scene", slot.index === 0 ? "hook" : "", slot.index === lastSceneIndex ? "cta" : "", scene.style ? `style-${slugClass(scene.style)}` : ""]
        .filter(Boolean)
        .join(" ");
      const text = slot.index === 0 ? script.hook : scene.on_screen;
      return [
        `<section id="scene-${slot.index + 1}" class="${cls}" data-scene="${slot.index}" data-start="${slot.start}" data-duration="${slot.duration}" data-track-index="0">`,
        bg,
        `<div class="index">${pad2(slot.index + 1)} / ${pad2(script.scenes.length)}</div>`,
        `<h2 class="headline">${wrapWords(text)}</h2>`,
        `<div class="bar"></div>`,
        `</section>`,
      ].join("");
    })
    .join("\n      ");

  const captionsHtml = input.captions
    .map((c, i) => {
      const dur = round3(Math.max(0.05, c.end - c.start));
      return `<div id="cap-${i + 1}" class="clip cap" data-cap="${i}" data-start="${c.start}" data-duration="${dur}" data-track-index="1"><span>${escapeHtml(c.text)}</span></div>`;
    })
    .join("\n      ");
  const captionsJson = input.captions.map((c, i) => ({ id: i, start: c.start }));

  const audioHtml = timeline.scenes
    .map((s) => {
      const a = input.audio[s.index];
      const rel = toPosix(path.relative(input.workDir, a.file));
      // HyperFrames discovers media by id — an <audio> without id renders SILENT
      return `<audio id="narration-${s.index + 1}" data-start="${s.audioStart}" data-duration="${round3(a.durationS)}" data-track-index="2" src="${rel}"></audio>`;
    })
    .join("\n      ");

  const logo = brand.logo ? `<img src="${brand.logo}" alt="" />` : `<span class="dot"></span>`;

  return tpl
    .replaceAll("{{TOTAL}}", String(timeline.total))
    .replaceAll("{{BRAND_NAME}}", escapeHtml(brand.name))
    .replaceAll("{{PRIMARY}}", brand.primary ?? "#FF4D1F")
    .replaceAll("{{ACCENT}}", brand.accent ?? "#FFD23F")
    .replaceAll("{{GROUND}}", brand.ground ?? "#0B0B0F")
    .replaceAll("{{INK}}", brand.ink ?? "#FFFFFF")
    .replaceAll("{{SLOTS}}", slots)
    .replaceAll("{{CAPTIONS}}", captionsHtml)
    .replaceAll("{{AUDIO}}", audioHtml)
    .replaceAll("{{LOGO}}", logo)
    .replaceAll("{{SCENES_JSON}}", JSON.stringify(scenesJson))
    .replaceAll("{{CAPTIONS_JSON}}", JSON.stringify(captionsJson));
}

export function sceneHasBackground(index: number, usage: Timeline["mediaUsage"], mediaCount: number, lastIndex: number): boolean {
  if (mediaCount === 0) return false;
  if (usage === "background" || usage === "auto") return true;
  if (usage === "last_scene") return index === lastIndex;
  return false; // broll: media only in the inserted slots
}

function mediaTag(m: MediaRef | undefined, muted: boolean, cls = ""): string {
  if (!m) return "";
  const c = cls ? ` class="${cls}"` : "";
  return m.kind === "clip" ? `<video${c} src="${m.file}" ${muted ? "muted" : ""} playsinline></video>` : `<img${c} src="${m.file}" alt="" />`;
}

/**
 * Wrap each word so GSAP can stagger them; `*asterisks*` mark emphasis → accent colour.
 * Spans may cover several words and carry punctuation ("*Pitch deck*,"); a lone or unmatched `*` is dropped
 * rather than rendered.
 */
export function wrapWords(text: string): string {
  const out: string[] = [];
  const push = (chunk: string, em: boolean) => {
    for (const w of chunk.trim().split(/\s+/)) {
      const clean = w.replace(/\*/g, "");
      if (!clean) continue;
      out.push(`<span class="word${em ? " em" : ""}">${escapeHtml(clean)}</span>`);
    }
  };
  const re = /\*([^*]+?)\*/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    push(text.slice(last, m.index), false);
    // punctuation glued to the closing asterisk stays on the last emphasised word: "*deck*," → "deck,"
    const tail = /^[,.!?;:…]+/.exec(text.slice(m.index + m[0].length))?.[0] ?? "";
    push(m[1] + tail, true);
    last = m.index + m[0].length + tail.length;
  }
  push(text.slice(last), false);
  return out.join(" ");
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function slugClass(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function toPosix(p: string): string {
  return p.split(path.sep).join("/");
}
