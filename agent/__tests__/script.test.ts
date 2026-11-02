import { describe, expect, it } from "vitest";
import fixture from "../fixtures/skeleton-topic.json" with { type: "json" };
import { finalCaption, findBannedWords, validateScript } from "../schemas/script.js";

const good = fixture.script;

describe("validateScript", () => {
  it("accepts the fixture script", () => {
    const v = validateScript(good, fixture.project.banned_words);
    expect(v.errors).toEqual([]);
    expect(v.ok).toBe(true);
    expect(v.stats.totalSeconds).toBe(32);
    expect(v.stats.hookWords).toBe(5);
  });

  it("rejects a hook longer than 12 words", () => {
    const v = validateScript({ ...good, hook: "one two three four five six seven eight nine ten eleven twelve thirteen" });
    expect(v.ok).toBe(false);
    expect(v.errors.join()).toMatch(/hook: 13 words/);
  });

  it("rejects total length outside 20–60 s", () => {
    const short = { ...good, scenes: good.scenes.map((s) => ({ ...s, seconds: 2 })) };
    expect(validateScript(short).errors.join()).toMatch(/total 10 s/);
    const long = { ...good, scenes: good.scenes.map((s) => ({ ...s, seconds: 15 })) };
    expect(validateScript(long).errors.join()).toMatch(/total 75 s/);
  });

  it("enforces Instagram caption + hashtag limits", () => {
    const v = validateScript({ ...good, caption: "x".repeat(2200), hashtags: ["ab"] });
    expect(v.errors.join()).toMatch(/Instagram max 2200/);
    const many = validateScript({ ...good, hashtags: Array.from({ length: 31 }, (_, i) => `tag${i}`) });
    expect(many.ok).toBe(false);
    const badTag = validateScript({ ...good, hashtags: ["#web design"] });
    expect(badTag.errors.join()).toMatch(/hashtags\[0\]/);
  });

  it("catches banned words as whole words, case-insensitively", () => {
    const v = validateScript({ ...good, caption: "GUARANTEED results" }, ["guaranteed"]);
    expect(v.errors.join()).toMatch(/banned words used: guaranteed/);
    expect(findBannedWords("cheapest option", ["cheap"])).toEqual([]);
    expect(findBannedWords("it's cheap.", ["cheap"])).toEqual(["cheap"]);
  });

  it("warns when narration is too fast for the scene length", () => {
    const fast = { ...good, scenes: good.scenes.map((s, i) => (i === 0 ? { ...s, narration: "word ".repeat(40).trim(), seconds: 4 } : s)) };
    const v = validateScript(fast);
    expect(v.warnings.join()).toMatch(/scenes\[0\].*fast/);
  });

  it("builds the final caption with hashtags", () => {
    expect(finalCaption({ caption: "Hi", hashtags: ["a", "#b"] })).toBe("Hi\n\n#a #b");
  });
});
