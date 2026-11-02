/**
 * C1 / C12 — topic commands backed by Supabase (service role):
 *   topicsNext   pending topics in priority/deadline order with their context packs (SRS 2.4)
 *   scriptSave   validate → store (version + history) → approval mode (SRS 2.5 / F3)
 *   scriptApprove, topicAsk (needs_discussion), topicFail
 */
import { INSTAGRAM } from "./config.js";
import { buildContext, type ContextPack, type DiscussionCtx, type KnowledgeCtx, type ProjectCtx, type TopicCtx } from "./context/index.js";
import { now } from "./lib/clock.js";
import { log } from "./lib/log.js";
import { supabase } from "./lib/supabase.js";
import { validateScript, type Script } from "./schemas/script.js";
import { pacingNotes } from "./themes.js";

function db() {
  const sb = supabase();
  if (!sb) throw new Error("Supabase is not configured (NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY) — topic commands need the database");
  return sb;
}

interface TopicRow extends TopicCtx {
  project_id: string;
  theme_id: string | null;
  reference_media_id: string | null;
  created_at: string;
  status: string;
}

/** priority ↓, publish_at ↑ (nulls last), created_at ↑; a topic due within 3 h jumps the queue. */
export function orderTopics<T extends { priority: string; publish_at: string | null; created_at: string }>(topics: T[], at: Date = now()): T[] {
  const rank = { high: 0, normal: 1, low: 2 } as Record<string, number>;
  const soon = (t: T) => t.publish_at !== null && new Date(t.publish_at).getTime() - at.getTime() < INSTAGRAM.graceHours * 3_600_000;
  return [...topics].sort((a, b) => {
    const sa = soon(a) ? 0 : 1;
    const sbn = soon(b) ? 0 : 1;
    if (sa !== sbn) return sa - sbn;
    if (rank[a.priority] !== rank[b.priority]) return rank[a.priority] - rank[b.priority];
    if (a.publish_at !== b.publish_at) {
      if (a.publish_at === null) return 1;
      if (b.publish_at === null) return -1;
      return a.publish_at.localeCompare(b.publish_at);
    }
    return a.created_at.localeCompare(b.created_at);
  });
}

export interface NextOptions {
  slug?: string;
  limit?: number;
  /** include topics in needs_discussion whose question has been answered (they go back to pending on answer, so normally empty) */
  topicId?: string;
}

export async function topicsNext(opts: NextOptions = {}): Promise<ContextPack[]> {
  const sb = db();
  let pq = sb.from("projects").select("*").eq("status", "active");
  if (opts.slug) pq = pq.eq("slug", opts.slug);
  const { data: projects, error: pe } = await pq;
  if (pe) throw new Error(pe.message);
  const packs: ContextPack[] = [];

  for (const p of (projects ?? []) as (ProjectCtx & { scripts_per_run: number; default_theme_id: string | null })[]) {
    let tq = sb.from("topics").select("*").eq("project_id", p.id).eq("status", "pending");
    if (opts.topicId) tq = tq.eq("id", opts.topicId);
    const { data: topics, error: te } = await tq;
    if (te) throw new Error(te.message);
    const limit = opts.limit ?? p.scripts_per_run ?? 3;
    const chosen = orderTopics((topics ?? []) as TopicRow[]).slice(0, limit);
    if (!chosen.length) continue;

    const [{ data: knowledge }, { data: learned }, { data: themes }, { data: collection }] = await Promise.all([
      sb.from("knowledge_files").select("name,kind,description,extracted_text,created_at").eq("project_id", p.id).eq("use_in_scripts", true),
      sb.from("learned_insights").select("text").eq("project_id", p.id).eq("enabled", true),
      sb.from("themes").select("id,name,prompt"),
      sb.from("media_files").select("id,name,kind,description").eq("project_id", p.id).in("kind", ["image", "clip"]).order("created_at"),
    ]);

    for (const t of chosen) {
      const [{ data: discussion }, { data: media }, { data: ref }] = await Promise.all([
        sb.from("topic_discussion").select("author,scene_index,text,resolved,created_at").eq("topic_id", t.id).order("created_at"),
        sb.from("topic_media").select("media_files(name,kind,description)").eq("topic_id", t.id).order("position"),
        t.reference_media_id ? sb.from("media_files").select("name,source_url,analysis").eq("id", t.reference_media_id).maybeSingle() : Promise.resolve({ data: null }),
      ]);
      const themeId = t.theme_id ?? p.default_theme_id;
      const theme = (themes ?? []).find((x) => x.id === themeId) ?? null;
      packs.push(
        buildContext({
          project: p,
          topic: t,
          theme: theme ? { name: theme.name, prompt: theme.prompt } : null,
          knowledge: (knowledge ?? []) as KnowledgeCtx[],
          learned: (learned ?? []).map((l) => l.text as string),
          discussion: (discussion ?? []) as DiscussionCtx[],
          media: (media ?? []).map((m) => m.media_files as unknown as { name: string; kind: string; description: string | null }).filter(Boolean),
          collection: (collection ?? []) as { id: string; name: string; kind: string; description: string | null }[],
          reference: ref ? { name: ref.name as string, source_url: ref.source_url as string | null, notes: pacingNotes(ref.analysis as Parameters<typeof pacingNotes>[0]) } : null,
        }),
      );
    }
    log.ok("topics", `${p.slug}: ${chosen.length} of ${(topics ?? []).length} pending topic(s) selected`);
  }
  return packs;
}

export interface SaveResult {
  topic_id: string;
  version: number;
  status: "script_ready" | "approved";
  warnings: string[];
  stats: { totalSeconds: number; narrationChars: number; hookWords: number; captionChars: number };
}

export async function scriptSave(topicId: string, input: unknown, runId: number | null = null): Promise<SaveResult> {
  const sb = db();
  const { data: t, error } = await sb.from("topics").select("id,status,script,script_version,script_history,project_id,projects(approval_mode,banned_words,slug)").eq("id", topicId).single();
  if (error || !t) throw new Error(`topic ${topicId} not found`);
  const project = t.projects as unknown as { approval_mode: "manual" | "auto"; banned_words: string[]; slug: string };
  if (!["pending", "needs_discussion", "script_ready"].includes(t.status)) throw new Error(`topic is ${t.status}; scripts can only be saved for pending / needs_discussion / script_ready topics`);

  const v = validateScript(input, project.banned_words ?? []);
  if (!v.ok || !v.script) throw new Error(`script invalid: ${v.errors.join("; ")}`);

  const version = (t.script_version ?? 0) + 1;
  const history = Array.isArray(t.script_history) ? (t.script_history as unknown[]) : [];
  if (t.script) history.push({ version: t.script_version, script: t.script, saved_at: now().toISOString() });
  const auto = project.approval_mode === "auto";
  const status = auto ? "approved" : "script_ready";
  const { error: ue } = await sb
    .from("topics")
    .update({
      script: v.script as Script,
      script_version: version,
      script_history: history.slice(-10),
      status,
      status_reason: null,
      ...(auto ? { approved_at: now().toISOString(), approved_by: "auto" } : {}),
    })
    .eq("id", topicId);
  if (ue) throw new Error(ue.message);
  // resolve any open Claude question — the script is the answer
  await sb.from("topic_discussion").update({ resolved: true }).eq("topic_id", topicId).eq("author", "claude").eq("resolved", false);
  log.ok("script", `${project.slug}/${topicId} v${version} → ${status} (${v.stats.totalSeconds} s, ${v.script.scenes.length} scenes)`);
  void runId;
  return { topic_id: topicId, version, status, warnings: v.warnings, stats: v.stats };
}

export async function scriptApprove(topicId: string, by: "operator" | "auto" = "operator"): Promise<void> {
  const sb = db();
  const { error } = await sb.from("topics").update({ status: "approved", approved_at: now().toISOString(), approved_by: by, status_reason: null }).eq("id", topicId).eq("status", "script_ready");
  if (error) throw new Error(error.message);
  log.ok("script", `${topicId} approved by ${by}`);
}

export async function topicAsk(topicId: string, question: string, options: string[] = [], context?: string): Promise<void> {
  const sb = db();
  const text = [question.trim(), options.length ? options.map((o, i) => `${i + 1}. ${o}`).join("\n") : "", context ? `Context: ${context}` : ""].filter(Boolean).join("\n");
  const { error } = await sb.from("topic_discussion").insert({ topic_id: topicId, author: "claude", scene_index: null, text, resolved: false });
  if (error) throw new Error(error.message);
  const { error: ue } = await sb.from("topics").update({ status: "needs_discussion", status_reason: null }).eq("id", topicId);
  if (ue) throw new Error(ue.message);
  log.ok("ask", `${topicId} → needs_discussion`);
}

/** A resolved note from Claude (assumption made, banned word avoided) — visible in the card's discussion, no status change. */
export async function topicNote(topicId: string, text: string): Promise<void> {
  const sb = db();
  const { error } = await sb.from("topic_discussion").insert({ topic_id: topicId, author: "claude", scene_index: null, text: text.trim(), resolved: true });
  if (error) throw new Error(error.message);
  log.ok("note", `${topicId}: ${text.slice(0, 80)}`);
}

export async function topicFail(topicId: string, reason: string): Promise<void> {
  const sb = db();
  const { error } = await sb.from("topics").update({ status: "failed", status_reason: reason.slice(0, 500) }).eq("id", topicId);
  if (error) throw new Error(error.message);
  log.fail("topic", `${topicId} failed: ${reason}`);
}

/** Approved topics ready to render, oldest approval first, honouring renders_per_run per project. */
export async function topicsApproved(slug?: string): Promise<{ topic_id: string; project: string; title: string; approved_at: string | null }[]> {
  const sb = db();
  let pq = sb.from("projects").select("id,slug,renders_per_run").eq("status", "active");
  if (slug) pq = pq.eq("slug", slug);
  const { data: projects } = await pq;
  const out: { topic_id: string; project: string; title: string; approved_at: string | null }[] = [];
  for (const p of projects ?? []) {
    const { data } = await sb.from("topics").select("id,title,approved_at").eq("project_id", p.id).eq("status", "approved").order("approved_at", { ascending: true, nullsFirst: false }).limit(p.renders_per_run ?? 1);
    for (const t of data ?? []) out.push({ topic_id: t.id, project: p.slug, title: t.title, approved_at: t.approved_at });
  }
  return out;
}

/** Attach / detach collection files to a topic (used by the script-writer when the brief lists fitting media). */
export async function topicMedia(topicId: string, opts: { add?: string[]; remove?: string[]; clear?: boolean }): Promise<{ topic: string; media: { id: string; name: string }[] }> {
  const sb = supabase();
  if (!sb) throw new Error("Supabase is not configured");
  const { data: t } = await sb.from("topics").select("id,project_id").eq("id", topicId).maybeSingle();
  if (!t) throw new Error(`topic ${topicId} not found`);
  if (opts.clear) await sb.from("topic_media").delete().eq("topic_id", topicId);
  if (opts.remove?.length) await sb.from("topic_media").delete().eq("topic_id", topicId).in("media_id", opts.remove);
  if (opts.add?.length) {
    const { data: valid } = await sb.from("media_files").select("id").eq("project_id", t.project_id).in("id", opts.add);
    const ids = (valid ?? []).map((m) => m.id as string);
    const missing = opts.add.filter((id) => !ids.includes(id));
    if (missing.length) throw new Error(`not in this project's collection: ${missing.join(", ")}`);
    const { count } = await sb.from("topic_media").select("media_id", { count: "exact", head: true }).eq("topic_id", topicId);
    let pos = count ?? 0;
    const { error } = await sb.from("topic_media").upsert(ids.map((media_id) => ({ topic_id: topicId, media_id, position: pos++ })), { onConflict: "topic_id,media_id" });
    if (error) throw new Error(`topic_media: ${error.message}`);
  }
  const { data: now } = await sb.from("topic_media").select("media_files(id,name)").eq("topic_id", topicId).order("position");
  return { topic: topicId, media: (now ?? []).map((r) => r.media_files as unknown as { id: string; name: string }) };
}
