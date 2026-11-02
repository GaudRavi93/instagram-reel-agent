import { describe, expect, it } from "vitest";
import { groupWords, srtTime, toSrt, wordsFromAlignment } from "../captions/index.js";
import { buildTimeline } from "../compose/timeline.js";
import { syntheticAlignment } from "../tts/elevenlabs.js";

describe("captions", () => {
  it("turns character timestamps into words", () => {
    const a = syntheticAlignment("Hello big world.", 10);
    const words = wordsFromAlignment(a);
    expect(words.map((w) => w.text)).toEqual(["Hello", "big", "world."]);
    expect(words[0].start).toBe(0);
    expect(words[0].end).toBeCloseTo(0.5, 3);
    expect(words[2].start).toBeCloseTo(1.0, 3);
  });

  it("groups ≤ 3 words, breaks at sentence end, shifts by scene offset", () => {
    const words = wordsFromAlignment(syntheticAlignment("One two three four. Five six", 20));
    const caps = groupWords(words, 2, 10);
    expect(caps.map((c) => c.text)).toEqual(["One two three", "four.", "Five six"]);
    expect(caps[0].start).toBe(10);
    expect(caps.every((c) => c.scene === 2)).toBe(true);
    // no overlap between consecutive captions
    for (let i = 0; i < caps.length - 1; i++) expect(caps[i].end).toBeLessThanOrEqual(caps[i + 1].start);
  });

  it("never lets a caption outlive its scene (real audio ends right at the scene end)", () => {
    // 20 chars/s → last word ends at 1.0 s; the 0.3 s hold would push it to 1.3 s
    const words = wordsFromAlignment(syntheticAlignment("one two three four five", 23));
    const sceneEnd = 10 + 1.0 + 0.15; // start + audio + gap
    const caps = groupWords(words, 0, 10, { maxEnd: sceneEnd });
    expect(caps.at(-1)!.end).toBeLessThanOrEqual(sceneEnd);
    expect(caps.every((c) => c.end > c.start)).toBe(true);
  });

  it("writes SRT timestamps", () => {
    expect(srtTime(0)).toBe("00:00:00,000");
    expect(srtTime(61.5)).toBe("00:01:01,500");
    const srt = toSrt([{ scene: 0, start: 0, end: 1, text: "Hi", words: [] }]);
    expect(srt).toContain("1\n00:00:00,000 --> 00:00:01,000\nHi");
  });
});

describe("timeline", () => {
  it("lays scenes back to back with a gap", () => {
    const t = buildTimeline({ audioDurations: [3, 4], sceneGap: 0.2 });
    expect(t.scenes[0]).toMatchObject({ start: 0, duration: 3.2 });
    expect(t.scenes[1]).toMatchObject({ start: 3.2, duration: 4.2 });
    expect(t.total).toBe(7.4);
    expect(t.slots).toHaveLength(2);
  });

  it("inserts b-roll between scenes when media_usage = broll", () => {
    const t = buildTimeline({ audioDurations: [3, 3, 3], sceneGap: 0, mediaUsage: "broll", mediaCount: 2, brollSeconds: 1.5 });
    expect(t.slots.map((s) => s.kind)).toEqual(["scene", "broll", "scene", "broll", "scene"]);
    expect(t.slots[1]).toMatchObject({ kind: "broll", mediaIndex: 0, start: 3, duration: 1.5 });
    expect(t.slots[3]).toMatchObject({ kind: "broll", mediaIndex: 1, start: 7.5 });
    expect(t.total).toBe(12);
  });

  it("ignores broll when there is no media", () => {
    const t = buildTimeline({ audioDurations: [3, 3], sceneGap: 0, mediaUsage: "broll", mediaCount: 0 });
    expect(t.slots).toHaveLength(2);
  });
});
