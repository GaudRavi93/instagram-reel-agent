/**
 * reel:produce — approved script → MP4 (SRS F4). Resumable (4.7): TTS is cached, every
 * intermediate file stays in projects/<slug>/work/<topic>/ so a retry skips finished steps.
 *
 *   validate script → TTS per scene → captions → timeline → fill template → validate composition
 *   → preview render → full render → loudnorm + cover → ffprobe → save + upload
 */
import { copyFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { groupWords, toSrt, wordsFromAlignment, type Caption } from "./captions/index.js";
import { fillTemplate, type Brand, type MediaRef } from "./compose/fill.js";
import { buildTimeline, type MediaUsage, type Timeline } from "./compose/timeline.js";
import { validateComposition } from "./compose/validate.js";
import { workDir as workDirFor } from "./config.js";
import { ensureDir, exists, writeJson } from "./lib/fs.js";
import { log } from "./lib/log.js";
import { renderComposition } from "./render/index.js";
import { finalizeReel, type ReelRecord } from "./render/finalize.js";
import { validateScript, type Script } from "./schemas/script.js";
import { synthesizeScenes } from "./tts/elevenlabs.js";

const here = path.dirname(fileURLToPath(import.meta.url));

export interface ProduceInput {
  slug: string;
  topicId: string;
  script: unknown;
  brand: Brand;
  bannedWords?: string[];
  theme?: string; // theme folder under agent/themes (default bold-type)
  mediaUsage?: MediaUsage;
  /** absolute paths to attached media (images / clips) */
  mediaFiles?: string[];
  voiceId?: string;
  /** skip the 3 s preview render */
  noPreview?: boolean;
  /** stop after composition validation (no render) */
  composeOnly?: boolean;
  renderEnv?: NodeJS.ProcessEnv;
}

export interface ProduceResult {
  workDir: string;
  compositionPath: string;
  timeline: Timeline;
  captions: Caption[];
  script: Script;
  reel?: ReelRecord;
}

export function themeTemplatePath(theme = "bold-type"): string {
  return path.join(here, "themes", theme, "template.html");
}

export async function produceReel(input: ProduceInput): Promise<ProduceResult> {
  const t0 = Date.now();
  const work = await ensureDir(workDirFor(input.slug, input.topicId));
  log.step("produce", `work dir ${path.relative(process.cwd(), work)}`);

  // 1. script
  const v = validateScript(input.script, input.bannedWords ?? []);
  if (!v.ok || !v.script) throw new Error(`script invalid: ${v.errors.join("; ")}`);
  for (const w of v.warnings) log.warn("script", w);
  const script = v.script;
  await writeJson(path.join(work, "script.json"), script);
  log.ok("script", `${script.scenes.length} scenes, ~${v.stats.totalSeconds} s planned, hook ${v.stats.hookWords} words`);

  // 2. narration (cached by text hash)
  const audio = await synthesizeScenes(script.scenes.map((s) => s.narration), { outDir: work, voiceId: input.voiceId });

  // 3. media into the work folder
  const media: MediaRef[] = [];
  if (input.mediaFiles?.length) {
    const mdir = await ensureDir(path.join(work, "media"));
    for (const [i, src] of input.mediaFiles.entries()) {
      const ext = path.extname(src).toLowerCase();
      const dest = path.join(mdir, `media-${i + 1}${ext}`);
      if (!(await exists(dest))) await copyFile(src, dest);
      media.push({ file: `media/media-${i + 1}${ext}`, kind: [".mp4", ".mov", ".webm"].includes(ext) ? "clip" : "image" });
    }
  }
  if (input.brand.logo && path.isAbsolute(input.brand.logo)) {
    const mdir = await ensureDir(path.join(work, "media"));
    const dest = path.join(mdir, `logo${path.extname(input.brand.logo)}`);
    if (!(await exists(dest))) await copyFile(input.brand.logo, dest);
    input.brand = { ...input.brand, logo: `media/logo${path.extname(input.brand.logo)}` };
  }

  // 4. timeline from real audio lengths
  const timeline = buildTimeline({
    audioDurations: audio.map((a) => a.durationS),
    mediaUsage: input.mediaUsage ?? "auto",
    mediaCount: media.length,
  });
  await writeJson(path.join(work, "timeline.json"), timeline);
  log.ok("timeline", `${timeline.scenes.length} scenes${timeline.slots.length > timeline.scenes.length ? ` + ${timeline.slots.length - timeline.scenes.length} b-roll` : ""}, total ${timeline.total} s`);

  // 5. captions (composition-relative)
  const captions = timeline.scenes.flatMap((s) =>
    groupWords(wordsFromAlignment(audio[s.index].alignment), s.index, s.audioStart, { maxEnd: round3(s.start + s.duration) }),
  );
  await writeJson(path.join(work, "captions.json"), captions);
  await writeFile(path.join(work, "captions.srt"), toSrt(captions), "utf8");
  log.ok("captions", `${captions.length} caption chunks`);

  // 6. vendor libs — bundled so the render never depends on the network (R14)
  const vendor = await ensureDir(path.join(work, "vendor"));
  const gsapSrc = createRequire(import.meta.url).resolve("gsap/dist/gsap.min.js");
  if (!(await exists(path.join(vendor, "gsap.min.js")))) await copyFile(gsapSrc, path.join(vendor, "gsap.min.js"));

  // 7. fill the theme template
  const templatePath = themeTemplatePath(input.theme);
  const html = await fillTemplate({ templatePath, script, timeline, captions, audio, workDir: work, brand: input.brand, media });
  const compositionPath = path.join(work, "index.html");
  await writeFile(compositionPath, html, "utf8");
  log.ok("compose", `index.html from theme ${input.theme ?? "bold-type"}`);

  // 8. validate before any render
  const check = await validateComposition(html, timeline, work);
  for (const w of check.warnings) log.warn("validate", w);
  if (!check.ok) throw new Error(`composition invalid: ${check.errors.join("; ")}`);
  log.ok("validate", "composition passes");

  const result: ProduceResult = { workDir: work, compositionPath, timeline, captions, script };
  if (input.composeOnly) return result;

  // 9. render + finalize
  const r = await renderComposition({ workDir: work, preview: !input.noPreview, env: input.renderEnv });
  result.reel = await finalizeReel({
    slug: input.slug,
    topicId: input.topicId,
    mp4: r.mp4,
    cover: r.cover,
    compositionPath,
    expectedDurationS: timeline.total,
  });
  log.ok("produce", `done in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  return result;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
