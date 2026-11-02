/**
 * C3 — context builder: everything Claude needs to write (or fix) a script for one topic,
 * as one Markdown document plus structured fields. Used by `ima topics:next`.
 *
 * Order matters for the model: contract first, then the topic, then the brand knowledge.
 * Knowledge text is budgeted (KNOWLEDGE_BUDGET chars) and trimmed per file, newest first.
 */
import { INSTAGRAM, RENDER } from "../config.js";
import { scriptJsonSchema } from "../schemas/script.js";

export const KNOWLEDGE_BUDGET = 24_000;

export interface ProjectCtx {
  id: string;
  slug: string;
  name: string;
  tagline: string | null;
  website_url: string | null;
  default_cta: string | null;
  language: string;
  rules: string | null;
  instructions: { common?: string; draft?: string; video?: string } | null;
  learned_enabled: boolean;
  banned_words: string[];
  approval_mode: "manual" | "auto";
}

export interface TopicCtx {
  id: string;
  title: string;
  description: string | null;
  priority: "low" | "normal" | "high";
  publish_at: string | null;
  media_usage: string;
  script: unknown | null;
  script_version: number;
  status_reason: string | null;
}

export interface KnowledgeCtx {
  name: string;
  kind: string;
  description: string | null;
  extracted_text: string | null;
  created_at: string;
}

export interface DiscussionCtx {
  author: "claude" | "operator";
  scene_index: number | null;
  text: string;
  resolved: boolean;
  created_at: string;
}

export interface ContextInput {
  project: ProjectCtx;
  topic: TopicCtx;
  theme: { name: string; prompt: string } | null;
  knowledge: KnowledgeCtx[];
  learned: string[];
  discussion: DiscussionCtx[];
  media: { name: string; kind: string; description?: string | null }[];
  /** the project's whole collection (id + description) so the writer can attach fitting media with `topic:media` */
  collection?: { id: string; name: string; kind: string; description: string | null }[];
  reference: { source_url: string | null; name: string; notes?: string | null } | null;
}

export interface ContextPack {
  topic_id: string;
  title: string;
  mode: "write" | "revise";
  markdown: string;
  banned_words: string[];
  approval_mode: "manual" | "auto";
  schema: Record<string, unknown>;
  open_question: string | null;
}

export function buildContext(input: ContextInput): ContextPack {
  const { project: p, topic: t } = input;
  const questions = input.discussion.filter((d) => d.scene_index === null);
  const sceneComments = input.discussion.filter((d) => d.scene_index !== null);
  const openQuestion = questions.find((d) => d.author === "claude" && !d.resolved)?.text ?? null;
  const mode: ContextPack["mode"] = t.script ? "revise" : "write";

  const parts: string[] = [];
  parts.push(`# Write a Reel script — ${p.name}`);
  parts.push(
    [
      `Return ONE JSON object matching the schema at the end (no prose around it).`,
      `Rules of the format: hook ≤ 12 words · 4–9 scenes · scene seconds 2–15, total ${RENDER.minTotalSeconds}–${RENDER.maxTotalSeconds} s · narration total ≤ ${RENDER.maxNarrationChars} characters · caption + hashtags ≤ ${INSTAGRAM.captionMaxChars} characters · ≤ ${INSTAGRAM.maxHashtags} hashtags · on_screen ≤ 6 words per scene · wrap ONE emphasis word per headline in *asterisks* · last scene is the CTA.`,
      p.banned_words.length ? `Never use these words: ${p.banned_words.join(", ")}.` : "",
      `Language: ${p.language}. Speak as the brand. Narration is spoken aloud by a TTS voice — write it the way a person talks.`,
      `If you cannot write this script without a fact or a decision only the operator can give (conflict with the rules, missing permission, ambiguous topic), do NOT guess: ask ONE clear question with 2–3 options using \`ima topic:ask\`.`,
    ]
      .filter(Boolean)
      .join("\n"),
  );

  parts.push(`## Topic`);
  parts.push(
    [
      `- Title: ${t.title}`,
      t.description ? `- Description: ${t.description}` : "",
      `- Priority: ${t.priority}`,
      t.publish_at ? `- Publishes: ${t.publish_at}` : "- Publishes: next free slot",
      input.media.length ? `- Attached media (${t.media_usage}): ${input.media.map((m) => `${m.name} (${m.kind})${m.description ? ` — ${m.description}` : ""}`).join("; ")}` : "- Attached media: none",
      input.reference ? `- Reference video: ${input.reference.source_url ?? input.reference.name}${input.reference.notes ? ` — pacing notes: ${input.reference.notes}` : " — copy its pacing and structure; words and visuals stay the brand's"}` : "",
      input.theme ? `- Reel theme: ${input.theme.name}` : "",
    ]
      .filter(Boolean)
      .join("\n"),
  );

  if (input.collection?.length) {
    parts.push(`## Project collection (images / clips you may attach to this topic)`);
    parts.push(`Attach the ones that fit the scenes with \`ima topic:media ${t.id} --add <id> [--add <id>…]\` before saving the script; the composer uses attached media as background / B-roll.`);
    parts.push(input.collection.map((m) => `- ${m.id} · ${m.name} (${m.kind})${m.description ? ` — ${m.description}` : ""}`).join("\n"));
  }

  if (mode === "revise") {
    parts.push(`## Revise the previous script (v${t.script_version})`);
    parts.push(t.status_reason ? `Operator feedback: ${t.status_reason}` : `The operator asked for a new version.`);
    parts.push("Previous script:\n```json\n" + JSON.stringify(t.script, null, 2) + "\n```");
    if (sceneComments.length) {
      parts.push(`Scene comments from the operator:\n` + sceneComments.map((c) => `- scene ${(c.scene_index ?? 0) + 1}: ${c.text}`).join("\n"));
    }
  }

  if (questions.length) {
    parts.push(`## Discussion so far`);
    parts.push(questions.map((d) => `- **${d.author === "claude" ? "You asked" : "Operator"}:** ${d.text}`).join("\n"));
    if (openQuestion) parts.push(`Your question above is still unanswered — do not write the script; wait (exit without saving).`);
    else parts.push(`Use the operator's answers above as decided facts.`);
  }

  parts.push(`## Brand`);
  parts.push([`- Name: ${p.name}`, p.tagline ? `- Tagline: ${p.tagline}` : "", p.website_url ? `- Link: ${p.website_url}` : "", p.default_cta ? `- Default CTA line: ${p.default_cta}` : ""].filter(Boolean).join("\n"));

  if (p.rules?.trim()) parts.push(`## Project rules\n${p.rules.trim()}`);
  const common = p.instructions?.common?.trim();
  const draft = p.instructions?.draft?.trim();
  if (common) parts.push(`## Instructions · Common\n${common}`);
  if (draft) parts.push(`## Instructions · Topic & script draft\n${draft}`);

  if (input.learned.length && p.learned_enabled) parts.push(`## Learned from past reports (what worked)\n` + input.learned.map((l) => `- ${l}`).join("\n"));

  const knowledge = budgetKnowledge(input.knowledge, KNOWLEDGE_BUDGET);
  if (knowledge.length) {
    parts.push(`## Knowledge files`);
    for (const k of knowledge) parts.push(`### ${k.name}${k.description ? ` — ${k.description}` : ""}\n${k.text}`);
  }

  parts.push("## Output schema\n```json\n" + JSON.stringify(scriptJsonSchema()) + "\n```");

  return { topic_id: t.id, title: t.title, mode, markdown: parts.join("\n\n"), banned_words: p.banned_words, approval_mode: p.approval_mode, schema: scriptJsonSchema(), open_question: openQuestion };
}

/** Newest files first; each file gets an equal share of the budget, unused share flows to the next. */
export function budgetKnowledge(files: KnowledgeCtx[], budget: number): { name: string; description: string | null; text: string }[] {
  const usable = files.filter((f) => f.extracted_text?.trim()).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const out: { name: string; description: string | null; text: string }[] = [];
  let remaining = budget;
  for (const [i, f] of usable.entries()) {
    const share = Math.floor(remaining / (usable.length - i));
    const text = f.extracted_text!.trim();
    const cut = text.length > share ? text.slice(0, Math.max(0, share - 20)) + "\n[… truncated]" : text;
    out.push({ name: f.name, description: f.description, text: cut });
    remaining -= cut.length;
    if (remaining <= 0) break;
  }
  return out;
}
