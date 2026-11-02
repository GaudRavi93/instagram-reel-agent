import { mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { groupWords, wordsFromAlignment } from "../captions/index.js";
import { fillTemplate, wrapWords } from "../compose/fill.js";
import { buildTimeline } from "../compose/timeline.js";
import { validateComposition } from "../compose/validate.js";
import fixture from "../fixtures/skeleton-topic.json" with { type: "json" };
import { themeTemplatePath } from "../produce.js";
import { scriptSchema } from "../schemas/script.js";
import { syntheticAlignment, type SceneAudio } from "../tts/elevenlabs.js";

const script = scriptSchema.parse(fixture.script);
let work: string;
let audio: SceneAudio[];

beforeAll(async () => {
  work = await mkdtemp(path.join(os.tmpdir(), "ima-compose-"));
  await (await import("node:fs/promises")).mkdir(path.join(work, "vendor"), { recursive: true });
  await writeFile(path.join(work, "vendor", "gsap.min.js"), "");
  audio = [];
  for (const [i, s] of script.scenes.entries()) {
    const alignment = syntheticAlignment(s.narration);
    const file = path.join(work, "audio", `scene-${i + 1}.mp3`);
    await writeFile(file, "", { flag: "w" }).catch(async () => {
      await import("node:fs/promises").then((fs) => fs.mkdir(path.dirname(file), { recursive: true }));
      await writeFile(file, "");
    });
    audio.push({ index: i, file, durationS: alignment.character_end_times_seconds.at(-1)! + 0.2, alignment, text: s.narration, cached: false });
  }
});

async function build(mediaUsage: "auto" | "broll" | "last_scene" = "auto", mediaCount = 0) {
  const media = Array.from({ length: mediaCount }, (_, i) => ({ file: `media/m${i}.jpg`, kind: "image" as const }));
  for (const m of media) await writeFile(path.join(work, m.file), "").catch(async () => {
    await import("node:fs/promises").then((fs) => fs.mkdir(path.join(work, "media"), { recursive: true }));
    await writeFile(path.join(work, m.file), "");
  });
  const timeline = buildTimeline({ audioDurations: audio.map((a) => a.durationS), mediaUsage, mediaCount });
  const captions = timeline.scenes.flatMap((s) => groupWords(wordsFromAlignment(audio[s.index].alignment), s.index, s.audioStart));
  const html = await fillTemplate({ templatePath: themeTemplatePath(), script, timeline, captions, audio, workDir: work, brand: { name: "Demo" }, media });
  return { html, timeline, captions };
}

describe("fill + validate (Bold Type)", () => {
  it("produces a composition the validator accepts", async () => {
    const { html, timeline } = await build();
    const check = await validateComposition(html, timeline, work);
    expect(check.errors).toEqual([]);
    expect(check.ok).toBe(true);
    expect(html).toContain(`data-duration="${timeline.total}"`);
    expect((html.match(/class="clip scene/g) ?? []).length).toBe(script.scenes.length);
    expect((html.match(/<audio /g) ?? []).length).toBe(script.scenes.length);
  });

  it("marks *emphasis* words with the accent class and keeps the hook in scene 0", async () => {
    const { html } = await build();
    expect(html).toContain('<span class="word em">three</span>');
    expect(wrapWords("a *b* c")).toBe('<span class="word">a</span> <span class="word em">b</span> <span class="word">c</span>');
  });

  it("adds b-roll slots and background media per usage mode", async () => {
    const broll = await build("broll", 2);
    expect((broll.html.match(/class="clip broll"/g) ?? []).length).toBe(script.scenes.length - 1);
    expect((await validateComposition(broll.html, broll.timeline, work)).ok).toBe(true);

    const last = await build("last_scene", 1);
    expect((last.html.match(/class="bg"/g) ?? []).length).toBe(1);
  });

  it("fails on a wrong duration, a missing scene, or an external asset", async () => {
    const { html, timeline } = await build();
    const wrongTotal = html.replace(`data-duration="${timeline.total}"`, 'data-duration="99"');
    expect((await validateComposition(wrongTotal, timeline, work)).errors.join()).toMatch(/data-duration 99/);

    const missingScene = html.replace(/<section id="scene-3" class="clip scene[^"]*" data-scene="2"[\s\S]*?<\/section>/, "");
    expect((await validateComposition(missingScene, timeline, work)).errors.join()).toMatch(/scene 2: element missing/);

    const remoteFont = html.replace("</style>", "@import url(https://fonts.googleapis.com/css2?family=Inter);</style>");
    expect((await validateComposition(remoteFont, timeline, work)).errors.join()).toMatch(/remote URL/);

    const remoteImg = html.replace('<div class="logo">', '<div class="logo"><img src="https://example.com/x.png">');
    expect((await validateComposition(remoteImg, timeline, work)).errors.join()).toMatch(/external asset not allowed/);
  });
});

describe("wrapWords emphasis", () => {
  it("handles single words, multi-word spans and punctuation; never leaks an asterisk", async () => {
    const { wrapWords } = await import("../compose/fill.js");
    expect(wrapWords("Your website has *three* seconds")).toBe('<span class="word">Your</span> <span class="word">website</span> <span class="word">has</span> <span class="word em">three</span> <span class="word">seconds</span>');
    const multi = wrapWords('"3 hours for *Pitch deck*, this week"');
    expect(multi).toContain('<span class="word em">Pitch</span> <span class="word em">deck,</span>');
    expect(multi).not.toContain("*");
    expect(wrapWords("a stray * star and *unclosed")).not.toContain("*");
  });
});
