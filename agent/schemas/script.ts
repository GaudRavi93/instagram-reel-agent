/**
 * C2 — the script contract between Claude and the pipeline (SRS 2.4 / 2.5).
 * `scriptSchema` checks shape; `validateScript` adds the business rules
 * (20–60 s, Instagram caption limits, banned words) and returns readable reasons.
 */
import { z } from "zod";
import { INSTAGRAM, RENDER } from "../config.js";

export const sceneSchema = z.object({
  on_screen: z.string().min(1).max(120),
  narration: z.string().min(1).max(400),
  seconds: z.number().min(2).max(15),
  /** free-form hint for the composer, e.g. "stat", "question", "cta" */
  style: z.string().max(40).optional(),
});

export const scriptSchema = z.object({
  title: z.string().min(1).max(120),
  hook: z.string().min(1).max(160),
  scenes: z.array(sceneSchema).min(4).max(9),
  caption: z.string().min(1),
  hashtags: z.array(z.string().min(2)).max(INSTAGRAM.maxHashtags),
  cta: z.string().min(1).max(160),
});

export type Scene = z.infer<typeof sceneSchema>;
export type Script = z.infer<typeof scriptSchema>;

export interface ValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
  /** parsed script when the shape is valid */
  script?: Script;
  stats: { totalSeconds: number; narrationChars: number; hookWords: number; captionChars: number };
}

export function wordCount(s: string): number {
  return s.trim().split(/\s+/).filter(Boolean).length;
}

/** Full caption as posted: caption + blank line + hashtags. */
export function finalCaption(script: Pick<Script, "caption" | "hashtags">): string {
  const tags = script.hashtags.map((h) => (h.startsWith("#") ? h : `#${h}`)).join(" ");
  return tags ? `${script.caption.trim()}\n\n${tags}` : script.caption.trim();
}

export function findBannedWords(text: string, banned: string[]): string[] {
  const hits = new Set<string>();
  const lower = text.toLowerCase();
  for (const w of banned) {
    const needle = w.trim().toLowerCase();
    if (!needle) continue;
    const re = new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(needle)}(?=$|[^\\p{L}\\p{N}])`, "iu");
    if (re.test(lower)) hits.add(w.trim());
  }
  return [...hits];
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function validateScript(input: unknown, bannedWords: string[] = []): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const stats = { totalSeconds: 0, narrationChars: 0, hookWords: 0, captionChars: 0 };

  const parsed = scriptSchema.safeParse(input);
  if (!parsed.success) {
    for (const i of parsed.error.issues) errors.push(`${i.path.join(".") || "script"}: ${i.message}`);
    return { ok: false, errors, warnings, stats };
  }
  const script = parsed.data;

  stats.totalSeconds = round1(script.scenes.reduce((a, s) => a + s.seconds, 0));
  stats.narrationChars = script.scenes.reduce((a, s) => a + s.narration.length, 0);
  stats.hookWords = wordCount(script.hook);
  stats.captionChars = finalCaption(script).length;

  if (stats.hookWords > 12) errors.push(`hook: ${stats.hookWords} words (max 12)`);
  if (stats.totalSeconds < RENDER.minTotalSeconds || stats.totalSeconds > RENDER.maxTotalSeconds) {
    errors.push(`scenes: total ${stats.totalSeconds} s (must be ${RENDER.minTotalSeconds}–${RENDER.maxTotalSeconds} s)`);
  }
  if (stats.narrationChars > RENDER.maxNarrationChars) {
    errors.push(`narration: ${stats.narrationChars} chars (max ${RENDER.maxNarrationChars}, cost cap)`);
  }
  if (stats.captionChars > INSTAGRAM.captionMaxChars) {
    errors.push(`caption + hashtags: ${stats.captionChars} chars (Instagram max ${INSTAGRAM.captionMaxChars})`);
  }
  for (const [i, h] of script.hashtags.entries()) {
    const bare = h.replace(/^#/, "");
    if (!/^[\p{L}\p{N}_]+$/u.test(bare)) errors.push(`hashtags[${i}]: "${h}" may only contain letters, numbers, _`);
  }
  // narration pace sanity: ~2.5 words/s; flag scenes whose narration can't fit
  for (const [i, s] of script.scenes.entries()) {
    const words = wordCount(s.narration);
    const needed = words / 2.5;
    if (needed > s.seconds * 1.35) warnings.push(`scenes[${i}]: ${words} words in ${s.seconds} s is fast (~${round1(needed)} s needed)`);
  }

  const bannedText = [script.hook, script.caption, script.cta, ...script.scenes.flatMap((s) => [s.on_screen, s.narration])].join("\n");
  const hits = findBannedWords(bannedText, bannedWords);
  if (hits.length) errors.push(`banned words used: ${hits.join(", ")}`);

  return { ok: errors.length === 0, errors, warnings, script, stats };
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/** JSON Schema for the script-writer skill (so Claude sees the exact shape). */
export function scriptJsonSchema(): Record<string, unknown> {
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: "ReelScript",
    type: "object",
    required: ["title", "hook", "scenes", "caption", "hashtags", "cta"],
    properties: {
      title: { type: "string", maxLength: 120 },
      hook: { type: "string", description: "≤ 12 words; first on-screen line" },
      scenes: {
        type: "array",
        minItems: 4,
        maxItems: 9,
        items: {
          type: "object",
          required: ["on_screen", "narration", "seconds"],
          properties: {
            on_screen: { type: "string", maxLength: 120 },
            narration: { type: "string", maxLength: 400 },
            seconds: { type: "number", minimum: 2, maximum: 15 },
            style: { type: "string" },
          },
        },
      },
      caption: { type: "string" },
      hashtags: { type: "array", maxItems: INSTAGRAM.maxHashtags, items: { type: "string" } },
      cta: { type: "string" },
    },
  };
}
