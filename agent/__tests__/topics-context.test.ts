import { describe, expect, it } from "vitest";
import { budgetKnowledge, buildContext, type ContextInput } from "../context/index.js";
import { orderTopics } from "../topics.js";
import { statusFromSummary } from "../run.js";
import { detectCuts } from "../reference/analyze.js";
import { pacingNotes } from "../themes.js";

const at = new Date("2026-10-29T10:00:00Z");
const mk = (id: string, priority: "low" | "normal" | "high", publish_at: string | null, created_at = "2026-10-01T00:00:00Z") => ({ id, priority, publish_at, created_at });

describe("orderTopics", () => {
  it("puts near-deadline first, then priority, then publish_at (nulls last), then created_at", () => {
    const list = [
      mk("low-nodate", "low", null),
      mk("normal-later", "normal", "2026-11-05T18:00:00Z"),
      mk("high-nodate", "high", null, "2026-10-02T00:00:00Z"),
      mk("high-nodate-older", "high", null, "2026-10-01T00:00:00Z"),
      mk("low-soon", "low", "2026-10-29T12:00:00Z"), // 2 h away → jumps the queue
      mk("normal-sooner", "normal", "2026-11-01T18:00:00Z"),
    ];
    expect(orderTopics(list, at).map((t) => t.id)).toEqual(["low-soon", "high-nodate-older", "high-nodate", "normal-sooner", "normal-later", "low-nodate"]);
  });
});

describe("statusFromSummary", () => {
  it("partial when work and errors, failed when only errors, success otherwise", () => {
    expect(statusFromSummary({ scripts_written: 2, errors: ["x"] })).toBe("partial");
    expect(statusFromSummary({ errors: ["x"] })).toBe("failed");
    expect(statusFromSummary({})).toBe("success");
  });
});

const base: ContextInput = {
  project: { id: "p", slug: "demo", name: "Demo", tagline: "Design that gets clients", website_url: "https://x.io", default_cta: "Link in bio", language: "en", rules: "# Rules\n- Speak as we", instructions: { common: "Friendly", draft: "Hook first", video: "Big type" }, learned_enabled: true, banned_words: ["cheap"], approval_mode: "manual" },
  topic: { id: "t1", title: "Why mobile first", description: "Explain it", priority: "high", publish_at: null, media_usage: "auto", script: null, script_version: 0, status_reason: null },
  theme: { name: "Bold Type", prompt: "..." },
  knowledge: [{ name: "brand.md", kind: "md", description: "voice", extracted_text: "We are Demo.", created_at: "2026-10-01T00:00:00Z" }],
  learned: ["Questions in the hook hold viewers"],
  discussion: [],
  media: [{ name: "desk.jpg", kind: "image" }],
  reference: null,
};

describe("buildContext", () => {
  it("writes the brief in the right order with rules, draft instructions, knowledge and schema", () => {
    const c = buildContext(base);
    expect(c.mode).toBe("write");
    expect(c.open_question).toBeNull();
    const md = c.markdown;
    expect(md.indexOf("## Topic")).toBeLessThan(md.indexOf("## Brand"));
    expect(md.indexOf("## Project rules")).toBeLessThan(md.indexOf("## Knowledge files"));
    expect(md).toContain("Never use these words: cheap");
    expect(md).toContain("## Instructions · Topic & script draft\nHook first");
    expect(md).not.toContain("Big type"); // video instructions are not part of script drafting
    expect(md).toContain("### brand.md — voice\nWe are Demo.");
    expect(md).toContain("Learned from past reports");
    expect(md).toContain("desk.jpg (image)");
    expect(md).toContain('"title":"ReelScript"');
  });

  it("switches to revise mode with the previous script, feedback and scene comments", () => {
    const c = buildContext({
      ...base,
      topic: { ...base.topic, script: { title: "old" }, script_version: 1, status_reason: "too salesy" },
      discussion: [{ author: "operator", scene_index: 2, text: "cut this", resolved: true, created_at: "2026-10-02T00:00:00Z" }],
    });
    expect(c.mode).toBe("revise");
    expect(c.markdown).toContain("Revise the previous script (v1)");
    expect(c.markdown).toContain("Operator feedback: too salesy");
    expect(c.markdown).toContain("- scene 3: cut this");
  });

  it("reports an unanswered question and tells Claude to wait", () => {
    const c = buildContext({ ...base, discussion: [{ author: "claude", scene_index: null, text: "Prices or not?", resolved: false, created_at: "2026-10-02T00:00:00Z" }] });
    expect(c.open_question).toBe("Prices or not?");
    expect(c.markdown).toContain("still unanswered");
  });

  it("uses answers as decided facts and omits learned notes when disabled", () => {
    const c = buildContext({
      ...base,
      project: { ...base.project, learned_enabled: false },
      discussion: [
        { author: "claude", scene_index: null, text: "Prices?", resolved: true, created_at: "2026-10-02T00:00:00Z" },
        { author: "operator", scene_index: null, text: "No prices", resolved: true, created_at: "2026-10-02T00:01:00Z" },
      ],
    });
    expect(c.markdown).toContain("**Operator:** No prices");
    expect(c.markdown).toContain("decided facts");
    expect(c.markdown).not.toContain("Learned from past reports");
  });
});

describe("budgetKnowledge", () => {
  it("trims files to the budget, newest first, skipping empty ones", () => {
    const files = [
      { name: "old.md", kind: "md", description: null, extracted_text: "a".repeat(500), created_at: "2026-01-01T00:00:00Z" },
      { name: "new.md", kind: "md", description: null, extracted_text: "b".repeat(500), created_at: "2026-02-01T00:00:00Z" },
      { name: "empty.pdf", kind: "pdf", description: null, extracted_text: "", created_at: "2026-03-01T00:00:00Z" },
    ];
    const out = budgetKnowledge(files, 600);
    expect(out.map((f) => f.name)).toEqual(["new.md", "old.md"]);
    expect(out[0].text.length).toBeLessThanOrEqual(300);
    expect(out[0].text).toContain("[… truncated]");
    expect(out[0].text.length + out[1].text.length).toBeLessThanOrEqual(600);
  });
});

describe("detectCuts", () => {
  const frame = (t: number, s: number) => `[Parsed_metadata_1 @ 0x1] frame:1 pts:1 pts_time:${t}\n[Parsed_metadata_1 @ 0x1] lavfi.scene_score=${s}\n`;
  it("finds peaks above an adaptive threshold and ignores jitter", () => {
    let logText = "";
    for (let i = 0; i < 300; i++) {
      const t = i / 30;
      const s = i === 90 ? 0.12 : i === 91 ? 0.05 : i === 200 ? 0.4 : 0.004 + (i % 3) * 0.001;
      logText += frame(t, s);
    }
    expect(detectCuts(logText)).toEqual([3, 6.67]);
  });
  it("returns nothing for a flat video", () => {
    let logText = "";
    for (let i = 0; i < 100; i++) logText += frame(i / 30, 0.003);
    expect(detectCuts(logText)).toEqual([]);
  });
});

describe("pacingNotes", () => {
  it("summarises an analysis for the script brief", () => {
    const n = pacingNotes({ duration_s: 28, cuts: [1, 4, 9], cuts_per_minute: 6.4, avg_shot_s: 7, first_cut_s: 1, words_per_minute: 150, notes: ["moderate pacing"], transcript_text: "hello world" });
    expect(n).toContain("28 s long");
    expect(n).toContain("3 cuts");
    expect(n).toContain("150 wpm");
    expect(n).toContain('"hello world"');
    expect(pacingNotes(null)).toBeNull();
  });
});
