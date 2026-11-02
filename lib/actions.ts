"use server";

/**
 * Server actions for Phase 1 screens. Every write goes through the signed-in user's session (RLS),
 * never the service-role key. Each action revalidates the pages that show the changed rows.
 */
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import type { ApprovalMode, Instructions, MediaUsage, Project, Script, TopicPriority } from "@/lib/supabase/types";
import { slugify } from "@/lib/utils";
import { parseAutomation, validateAutomation, type CommentAutomation } from "../agent/instagram/auto-reply-rules";
import { CYCLE_INTERVALS_MIN, normalizeInterval } from "../agent/lib/cycle-due-rules";

type Result<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };

const LEAD_HOURS = 3; // SRS 2.4: manual mode rejects a publish time closer than the script + render lead time

// ---------------------------------------------------------------- projects
export async function createProject(form: { name: string; slug?: string; tagline?: string }): Promise<Result<{ slug: string }>> {
  const sb = await createClient();
  const slug = slugify(form.slug || form.name);
  const { data: themes } = await sb.from("themes").select("id").eq("name", "Bold Type").limit(1);
  const { error } = await sb.from("projects").insert({
    name: form.name.trim(),
    slug,
    tagline: form.tagline?.trim() || null,
    default_theme_id: themes?.[0]?.id ?? null,
  });
  if (error) return { ok: false, error: error.code === "23505" ? `A project with slug "${slug}" already exists` : error.message };
  revalidatePath("/", "layout");
  return { ok: true, data: { slug } };
}

export async function updateProject(id: string, patch: Partial<Pick<Project, "name" | "tagline" | "website_url" | "default_cta" | "default_theme_id" | "voice_id" | "approval_mode" | "auto_upload" | "posting_times" | "max_posts_per_day" | "banned_words" | "status" | "rules" | "instructions" | "learned_enabled" | "keep_local_video" | "logo_path" | "visual_identity">>): Promise<Result> {
  const sb = await createClient();
  if (patch.rules !== undefined && (patch.rules?.length ?? 0) > 20000) return { ok: false, error: "Rules are limited to 20,000 characters" };
  if (patch.instructions) {
    for (const k of ["common", "draft", "video"] as (keyof Instructions)[]) {
      if ((patch.instructions[k]?.length ?? 0) > 2000) return { ok: false, error: `${k} instructions are limited to 2,000 characters` };
    }
  }
  if (patch.approval_mode && !(["manual", "auto"] as ApprovalMode[]).includes(patch.approval_mode)) return { ok: false, error: "bad approval mode" };
  const { error } = await sb.from("projects").update(patch).eq("id", id);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/", "layout");
  return { ok: true };
}

// ---------------------------------------------------------------- topics
export interface TopicInput {
  title: string;
  description?: string;
  publish_at?: string | null; // ISO
  priority?: TopicPriority;
  theme_id?: string | null;
  media_usage?: MediaUsage;
  auto_upload?: boolean | null;
  reference_url?: string | null;
  media_ids?: string[];
}

function validateTopic(t: TopicInput, approval: ApprovalMode): string | null {
  if (!t.title?.trim()) return "Title is required";
  if (t.title.length > 200) return "Title is limited to 200 characters";
  if (t.publish_at) {
    const when = new Date(t.publish_at);
    if (Number.isNaN(when.getTime())) return "Publish time is not a valid date";
    const lead = (when.getTime() - Date.now()) / 3_600_000;
    if (lead < 0) return "Publish time is in the past";
    if (approval === "manual" && lead < LEAD_HOURS) return `In manual approval mode the publish time must be at least ${LEAD_HOURS} h ahead (script + review + render)`;
  }
  return null;
}

export async function createTopics(projectId: string, inputs: TopicInput[]): Promise<Result<{ ids: string[] }>> {
  const sb = await createClient();
  const { data: project } = await sb.from("projects").select("approval_mode,slug").eq("id", projectId).single();
  if (!project) return { ok: false, error: "Project not found" };
  for (const [i, t] of inputs.entries()) {
    const err = validateTopic(t, project.approval_mode as ApprovalMode);
    if (err) return { ok: false, error: inputs.length > 1 ? `Row ${i + 1}: ${err}` : err };
  }
  const ids: string[] = [];
  for (const t of inputs) {
    let reference_media_id: string | null = null;
    if (t.reference_url?.trim()) {
      const { data: ref, error: refErr } = await sb
        .from("media_files")
        .insert({ project_id: projectId, kind: "reference_video", name: t.reference_url.trim().slice(0, 120), source_url: t.reference_url.trim() })
        .select("id")
        .single();
      if (refErr) return { ok: false, error: refErr.message };
      reference_media_id = ref.id;
    }
    const { data, error } = await sb
      .from("topics")
      .insert({
        project_id: projectId,
        title: t.title.trim(),
        description: t.description?.trim() || null,
        publish_at: t.publish_at || null,
        priority: t.priority ?? "normal",
        theme_id: t.theme_id || null,
        media_usage: t.media_usage ?? "auto",
        auto_upload: t.auto_upload ?? null,
        reference_media_id,
      })
      .select("id")
      .single();
    if (error) return { ok: false, error: error.message };
    ids.push(data.id);
    if (t.media_ids?.length) {
      const { error: mErr } = await sb.from("topic_media").insert(t.media_ids.map((media_id, position) => ({ topic_id: data.id, media_id, position })));
      if (mErr) return { ok: false, error: mErr.message };
    }
  }
  revalidatePath(`/p/${project.slug}`, "layout");
  return { ok: true, data: { ids } };
}

export async function updateTopic(id: string, patch: TopicInput & { status?: "pending" | "archived" }): Promise<Result> {
  const sb = await createClient();
  const { data: topic } = await sb.from("topics").select("project_id, projects(approval_mode, slug)").eq("id", id).single();
  if (!topic) return { ok: false, error: "Topic not found" };
  const project = topic.projects as unknown as { approval_mode: ApprovalMode; slug: string };
  const err = validateTopic({ ...patch, title: patch.title }, project.approval_mode);
  if (err) return { ok: false, error: err };
  const { media_ids, reference_url: _ref, ...rest } = patch;
  const { error } = await sb
    .from("topics")
    .update({
      title: rest.title.trim(),
      description: rest.description?.trim() || null,
      publish_at: rest.publish_at || null,
      priority: rest.priority ?? "normal",
      theme_id: rest.theme_id || null,
      media_usage: rest.media_usage ?? "auto",
      auto_upload: rest.auto_upload ?? null,
      ...(rest.status ? { status: rest.status } : {}),
    })
    .eq("id", id);
  if (error) return { ok: false, error: error.message };
  if (media_ids) {
    await sb.from("topic_media").delete().eq("topic_id", id);
    if (media_ids.length) await sb.from("topic_media").insert(media_ids.map((media_id, position) => ({ topic_id: id, media_id, position })));
  }
  revalidatePath(`/p/${project.slug}`, "layout");
  return { ok: true };
}

export async function retryTopic(id: string): Promise<Result> {
  const sb = await createClient();
  // retry resumes at the failed step: the agent decides from what already exists (script / video)
  const { data: t } = await sb.from("topics").select("script,video_url,projects(slug)").eq("id", id).single();
  if (!t) return { ok: false, error: "Topic not found" };
  const status = t.video_url ? "rendered" : t.script ? "approved" : "pending";
  const { error } = await sb.from("topics").update({ status, status_reason: null }).eq("id", id);
  if (error) return { ok: false, error: error.message };
  revalidatePath(`/p/${(t.projects as unknown as { slug: string }).slug}`, "layout");
  return { ok: true };
}

export async function archiveTopic(id: string): Promise<Result> {
  const sb = await createClient();
  const { data: t } = await sb.from("topics").select("projects(slug)").eq("id", id).single();
  const { error } = await sb.from("topics").update({ status: "archived" }).eq("id", id);
  if (error) return { ok: false, error: error.message };
  if (t) revalidatePath(`/p/${(t.projects as unknown as { slug: string }).slug}`, "layout");
  return { ok: true };
}

// ---------------------------------------------------------------- script review (B2e) + discussion (B2d)
const SCRIPT_LIMITS = { hookWords: 12, minScenes: 4, maxScenes: 9, minTotal: 20, maxTotal: 60, captionMax: 2200, maxHashtags: 30 };

/** Light validation for operator edits (the agent-side validator is the authority; this gives instant feedback). */
export async function checkScript(script: Script, banned: string[] = []): Promise<string[]> {
  const errors: string[] = [];
  const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;
  if (!script.hook?.trim()) errors.push("Hook is required");
  else if (words(script.hook) > SCRIPT_LIMITS.hookWords) errors.push(`Hook: ${words(script.hook)} words (max ${SCRIPT_LIMITS.hookWords})`);
  if (script.scenes.length < SCRIPT_LIMITS.minScenes || script.scenes.length > SCRIPT_LIMITS.maxScenes) errors.push(`Scenes: ${script.scenes.length} (need ${SCRIPT_LIMITS.minScenes}–${SCRIPT_LIMITS.maxScenes})`);
  const total = script.scenes.reduce((a, s) => a + (Number(s.seconds) || 0), 0);
  if (total < SCRIPT_LIMITS.minTotal || total > SCRIPT_LIMITS.maxTotal) errors.push(`Total ${total} s (need ${SCRIPT_LIMITS.minTotal}–${SCRIPT_LIMITS.maxTotal} s)`);
  script.scenes.forEach((sc, i) => {
    if (!sc.on_screen?.trim() || !sc.narration?.trim()) errors.push(`Scene ${i + 1}: on-screen text and narration are required`);
    if (sc.seconds < 2 || sc.seconds > 15) errors.push(`Scene ${i + 1}: ${sc.seconds} s (2–15)`);
  });
  const caption = `${script.caption}\n\n${script.hashtags.map((h) => (h.startsWith("#") ? h : `#${h}`)).join(" ")}`;
  if (caption.length > SCRIPT_LIMITS.captionMax) errors.push(`Caption + hashtags ${caption.length} chars (max ${SCRIPT_LIMITS.captionMax})`);
  if (script.hashtags.length > SCRIPT_LIMITS.maxHashtags) errors.push(`${script.hashtags.length} hashtags (max ${SCRIPT_LIMITS.maxHashtags})`);
  const all = [script.hook, script.caption, script.cta, ...script.scenes.flatMap((s) => [s.on_screen, s.narration])].join("\n").toLowerCase();
  const hits = banned.filter((w) => w.trim() && new RegExp(`(^|[^\\p{L}\\p{N}])${w.trim().toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[^\\p{L}\\p{N}])`, "iu").test(all));
  if (hits.length) errors.push(`Banned words used: ${hits.join(", ")}`);
  return errors;
}

async function topicWithProject(id: string) {
  const sb = await createClient();
  const { data } = await sb.from("topics").select("id,status,script,script_version,script_history,projects(slug,banned_words)").eq("id", id).single();
  return { sb, topic: data as (typeof data & { projects: { slug: string; banned_words: string[] } }) | null };
}

/** Approve as-is, or with operator edits (saved as a new version first). */
export async function approveScript(id: string, edited?: Script): Promise<Result> {
  const { sb, topic } = await topicWithProject(id);
  if (!topic) return { ok: false, error: "Topic not found" };
  if (topic.status !== "script_ready") return { ok: false, error: `Topic is ${topic.status}` };
  const patch: Record<string, unknown> = { status: "approved", approved_at: new Date().toISOString(), approved_by: "operator", status_reason: null };
  if (edited) {
    const errors = await checkScript(edited, topic.projects.banned_words ?? []);
    if (errors.length) return { ok: false, error: errors.join(" · ") };
    const history = Array.isArray(topic.script_history) ? (topic.script_history as unknown[]) : [];
    if (topic.script) history.push({ version: topic.script_version, script: topic.script, saved_at: new Date().toISOString(), by: "claude" });
    Object.assign(patch, { script: edited, script_version: (topic.script_version ?? 0) + 1, script_history: history.slice(-10) });
  }
  const { error } = await sb.from("topics").update(patch).eq("id", id);
  if (error) return { ok: false, error: error.message };
  revalidatePath(`/p/${topic.projects.slug}`, "layout");
  return { ok: true };
}

/** Regenerate with an instruction, or reject with a note: both send the topic back to pending with the note attached (SRS 3.3). */
export async function sendBackScript(id: string, note: string, kind: "regenerate" | "reject"): Promise<Result> {
  const { sb, topic } = await topicWithProject(id);
  if (!topic) return { ok: false, error: "Topic not found" };
  if (!note.trim()) return { ok: false, error: kind === "regenerate" ? "Tell Claude what to change" : "Add a short note so the next attempt is better" };
  const { error } = await sb.from("topics").update({ status: "pending", status_reason: `${kind === "regenerate" ? "Regenerate" : "Rejected"}: ${note.trim().slice(0, 400)}` }).eq("id", id);
  if (error) return { ok: false, error: error.message };
  await sb.from("topic_discussion").insert({ topic_id: id, author: "operator", scene_index: null, text: `${kind === "regenerate" ? "Regenerate" : "Rejected"}: ${note.trim()}`, resolved: true });
  revalidatePath(`/p/${topic.projects.slug}`, "layout");
  return { ok: true };
}

/** Per-scene comment in Script review (kept for the next revision). */
export async function addSceneComment(id: string, sceneIndex: number, text: string): Promise<Result> {
  const { sb, topic } = await topicWithProject(id);
  if (!topic) return { ok: false, error: "Topic not found" };
  if (!text.trim()) return { ok: false, error: "Empty comment" };
  const { error } = await sb.from("topic_discussion").insert({ topic_id: id, author: "operator", scene_index: sceneIndex, text: text.trim(), resolved: true });
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

/** Answer Claude's question: resolves it and sends the topic back to pending so the next run continues (SRS 2.6). */
export async function answerQuestion(id: string, answer: string): Promise<Result> {
  const { sb, topic } = await topicWithProject(id);
  if (!topic) return { ok: false, error: "Topic not found" };
  if (!answer.trim()) return { ok: false, error: "Write an answer" };
  const { error } = await sb.from("topic_discussion").insert({ topic_id: id, author: "operator", scene_index: null, text: answer.trim(), resolved: true });
  if (error) return { ok: false, error: error.message };
  await sb.from("topic_discussion").update({ resolved: true }).eq("topic_id", id).eq("author", "claude").eq("resolved", false);
  const { error: ue } = await sb.from("topics").update({ status: "pending", status_reason: null }).eq("id", id);
  if (ue) return { ok: false, error: ue.message };
  revalidatePath(`/p/${topic.projects.slug}`, "layout");
  return { ok: true };
}

// ---------------------------------------------------------------- runs
export async function requestRun(kind: "hourly" | "daily", projectId?: string | null): Promise<Result<{ started: boolean }>> {
  const sb = await createClient();
  const { count } = await sb.from("run_requests").select("id", { count: "exact", head: true }).is("consumed_at", null).eq("kind", kind);
  if ((count ?? 0) > 0) return { ok: false, error: "A run is already queued for the next tick" };
  const { error } = await sb.from("run_requests").insert({ kind, project_id: projectId ?? null });
  if (error) return { ok: false, error: error.message };
  const started = await kickLaunchdJob(kind);
  revalidatePath("/logs");
  return { ok: true, data: { started } };
}

/** C16 — Settings → Live site capture. The password is encrypted with IG_TOKEN_KEY; blank keeps the stored one. */
export async function updateSiteCapture(
  projectId: string,
  input: { site_url: string; site_login_path: string; site_pages: string[]; site_viewport: "mobile" | "desktop"; site_clip_seconds: number; site_auto_capture: boolean; site_email: string; site_password?: string; clear_password?: boolean },
): Promise<Result> {
  const sb = await createClient();
  const url = input.site_url.trim();
  if (url && !/^https?:\/\//i.test(url)) return { ok: false, error: "Site URL must start with http:// or https://" };
  const pages = input.site_pages.map((s) => s.trim()).filter(Boolean).map((s) => (s.startsWith("/") || /^https?:\/\//i.test(s) ? s : `/${s}`));
  const patch: Record<string, unknown> = {
    site_url: url || null,
    site_login_path: input.site_login_path.trim() || "/login",
    site_pages: pages.length ? pages : ["/"],
    site_viewport: input.site_viewport === "desktop" ? "desktop" : "mobile",
    site_clip_seconds: Math.min(15, Math.max(3, Math.round(input.site_clip_seconds) || 6)),
    site_auto_capture: !!input.site_auto_capture,
    site_email: input.site_email.trim() || null,
  };
  if (input.clear_password) patch.site_password_ciphertext = null;
  else if (input.site_password) {
    try {
      const { encryptToken } = await import("@/lib/instagram");
      patch.site_password_ciphertext = encryptToken(input.site_password);
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }
  const { error } = await sb.from("projects").update(patch).eq("id", projectId);
  if (error) return { ok: false, error: /site_url/.test(error.message) ? "Run supabase/migrations/0012_site_capture.sql first" : error.message };
  revalidatePath(`/p`, "layout");
  return { ok: true };
}

/** G1b — how often the Mac runs an agent cycle (minutes). The launchd tick reads this before each cycle. */
export async function updateCycleInterval(minutes: number): Promise<Result<{ minutes: number }>> {
  if (!(CYCLE_INTERVALS_MIN as readonly number[]).includes(minutes)) return { ok: false, error: `Choose one of ${CYCLE_INTERVALS_MIN.join(", ")} minutes` };
  const sb = await createClient();
  const { error } = await sb.from("app_settings").upsert({ key: "cycle_interval_min", value: minutes, updated_at: new Date().toISOString() }, { onConflict: "key" });
  if (error) return { ok: false, error: /app_settings/.test(error.message) ? "Run supabase/migrations/0008_app_settings.sql first" : error.message };
  revalidatePath("/logs");
  return { ok: true, data: { minutes: normalizeInterval(minutes) } };
}

/**
 * G1 — when the dashboard runs on the same Mac as the launchd jobs, start the job right away instead of
 * waiting for the next tick (the run still consumes the run_requests row). Best effort: false elsewhere.
 */
async function kickLaunchdJob(kind: "hourly" | "daily"): Promise<boolean> {
  if (process.platform !== "darwin") return false;
  try {
    const { execFile } = await import("node:child_process");
    const { promisify } = await import("node:util");
    const uid = process.getuid?.() ?? 501;
    await promisify(execFile)("launchctl", ["kickstart", `gui/${uid}/com.ima.${kind}`]);
    return true;
  } catch {
    return false;
  }
}

/**
 * "Run now" on one card: queues a run request naming the topic (the run then handles only the named topics —
 * writes the script when pending, renders when approved, publishes when due) and starts the launchd job
 * right away when the dashboard runs on the Mac.
 */
export async function requestTopicRun(topicId: string): Promise<Result<{ started: boolean; action: string }>> {
  const sb = await createClient();
  const { data: t } = await sb.from("topics").select("id,status,project_id,projects(slug)").eq("id", topicId).single();
  if (!t) return { ok: false, error: "Topic not found" };
  const action = { pending: "write the script", approved: "render the Reel", failed: "retry", rendered: "publish if due", scheduled: "publish if due" }[t.status as string];
  if (!action) return { ok: false, error: t.status === "script_ready" ? "Approve the script first, then Run now renders it" : t.status === "needs_discussion" ? "Answer Claude's question first" : `Nothing to run for a ${t.status} topic` };
  const { count } = await sb.from("run_requests").select("id", { count: "exact", head: true }).is("consumed_at", null).eq("kind", "hourly").eq("topic_id", topicId);
  if (!count) {
    const { error } = await sb.from("run_requests").insert({ kind: "hourly", project_id: t.project_id, topic_id: topicId });
    if (error) return { ok: false, error: error.message.includes("topic_id") ? "Run migration 0005_run_requests_topic.sql in Supabase first" : error.message };
  }
  const started = await kickLaunchdJob("hourly");
  revalidatePath(`/p/${(t.projects as unknown as { slug: string }).slug}`, "layout");
  revalidatePath("/logs");
  return { ok: true, data: { started, action } };
}

// ---------------------------------------------------------------- analytics (B3 / B2g)
/** 7.5 — "Add what worked to brand memory": a learned_insights note (enabled; Knowledge base lists it). */
export async function addLearnedFromReport(projectId: string, text: string, reportDate?: string): Promise<Result> {
  const sb = await createClient();
  const clean = text.trim();
  if (!clean) return { ok: false, error: "Empty note" };
  const { data: dup } = await sb.from("learned_insights").select("id").eq("project_id", projectId).eq("text", clean).maybeSingle();
  if (dup) return { ok: false, error: "Already in brand memory" };
  const { error } = await sb.from("learned_insights").insert({ project_id: projectId, text: clean, source_report_date: reportDate ?? null, enabled: true });
  if (error) return { ok: false, error: error.message };
  const { data: p } = await sb.from("projects").select("slug").eq("id", projectId).single();
  if (p) revalidatePath(`/p/${p.slug}`, "layout");
  return { ok: true };
}

/** 7.6 — reply / hide / unhide a comment live on Instagram and mirror it in post_comments. */
export async function commentAction(commentRowId: number, action: "reply" | "hide" | "unhide", text?: string): Promise<Result> {
  const sb = await createClient();
  const { data: c } = await sb.from("post_comments").select("id,ig_comment_id,topic_id,topics(project_id,projects(ig_token_ciphertext,ig_user_id))").eq("id", commentRowId).single();
  if (!c) return { ok: false, error: "Comment not found" };
  const project = (c.topics as unknown as { projects: { ig_token_ciphertext: string | null; ig_user_id: string | null } }).projects;
  if (!project?.ig_token_ciphertext) return { ok: false, error: "Instagram is not connected" };
  const { decryptToken, graphBase } = await import("@/lib/instagram");
  let token: string;
  try {
    token = decryptToken(project.ig_token_ciphertext);
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
  const call = async (url: string, body: Record<string, string>) => {
    const res = await fetch(url, { method: "POST", body: new URLSearchParams({ ...body, access_token: token }) });
    if (!res.ok) throw new Error((await res.text()).slice(0, 300));
    return res.json() as Promise<{ id?: string }>;
  };
  try {
    if (action === "reply") {
      if (!text?.trim()) return { ok: false, error: "Reply text is empty" };
      await call(`${graphBase()}/${c.ig_comment_id}/replies`, { message: text.trim() });
      await sb.from("post_comments").update({ replied: true, reply_text: text.trim() }).eq("id", commentRowId);
    } else {
      await call(`${graphBase()}/${c.ig_comment_id}`, { hide: String(action === "hide") });
      await sb.from("post_comments").update({ hidden: action === "hide" }).eq("id", commentRowId);
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: `Instagram: ${(err as Error).message}` };
  }
}

// ---------------------------------------------------------------- Instagram (B5a) + publishing (B2f)
/** Live numbers straight from Instagram for the Published popup (B2g); null fields = metric unavailable. */
export interface LiveInsights {
  captured_at: string;
  views: number | null;
  reach: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
  total_interactions: number | null;
  avg_watch_time_s: number | null;
  total_watch_time_s: number | null;
  comments_fetched: number;
}

const LIVE_METRICS = "views,reach,likes,comments,shares,saved,total_interactions,ig_reels_avg_watch_time,ig_reels_video_view_total_time";

/**
 * Called when the Published popup opens: fetches the post's insights and comments from the Graph API right now
 * (instead of waiting for the daily snapshot), upserts the comments into post_comments so reply / hide work on
 * them, and returns the live numbers. The daily snapshot history is untouched.
 */
/**
 * Report page → "Refresh now": fetch live insights for every Reel still in its 7-day window (plus the ones
 * younger than 24 h that have no snapshot yet) and store each as a snapshot right now. Same metrics as the
 * daily run, so the chart / deltas / CSV all see the new numbers at once.
 */
export async function refreshInsightsNow(projectId: string): Promise<Result<{ refreshed: number; skipped: number; errors: string[] }>> {
  const sb = await createClient();
  const { data: project } = await sb.from("projects").select("id,slug,ig_token_ciphertext,ig_user_id").eq("id", projectId).single();
  if (!project?.ig_token_ciphertext) return { ok: false, error: "Instagram is not connected" };
  const { decryptToken, graphBase } = await import("@/lib/instagram");
  let token: string;
  try {
    token = decryptToken(project.ig_token_ciphertext);
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
  const since = new Date(Date.now() - 8 * 86_400_000).toISOString();
  const { data: posts } = await sb.from("topics").select("id,title,ig_media_id,published_at").eq("project_id", projectId).eq("status", "published").not("ig_media_id", "is", null).gte("published_at", since);
  const out = { refreshed: 0, skipped: 0, errors: [] as string[] };
  type Metric = { name: string; values?: { value: number }[]; total_value?: { value: number } };
  const at = new Date().toISOString();
  for (const t of posts ?? []) {
    try {
      const u = new URL(`${graphBase()}/${t.ig_media_id}/insights`);
      u.searchParams.set("metric", LIVE_METRICS);
      u.searchParams.set("access_token", token);
      const res = await fetch(u, { cache: "no-store" });
      if (!res.ok) throw new Error((await res.text()).slice(0, 200));
      const ins = (await res.json()) as { data?: Metric[] };
      const metric = (name: string): number | null => {
        const m = ins.data?.find((x) => x.name === name);
        const v = m?.total_value?.value ?? m?.values?.[0]?.value;
        return typeof v === "number" ? v : null;
      };
      const ms = (v: number | null) => (v == null ? null : Math.round(v / 100) / 10);
      let likes = metric("likes");
      let comments = metric("comments");
      if (likes === null || comments === null) {
        const m = new URL(`${graphBase()}/${t.ig_media_id}`);
        m.searchParams.set("fields", "like_count,comments_count");
        m.searchParams.set("access_token", token);
        const media = (await fetch(m, { cache: "no-store" }).then((r) => (r.ok ? r.json() : {})).catch(() => ({}))) as { like_count?: number; comments_count?: number };
        likes ??= media.like_count ?? null;
        comments ??= media.comments_count ?? null;
      }
      const { error } = await sb.from("post_insights").insert({
        topic_id: t.id,
        captured_at: at,
        views: metric("views"),
        reach: metric("reach"),
        likes,
        comments,
        shares: metric("shares"),
        saves: metric("saved"),
        total_interactions: metric("total_interactions"),
        avg_watch_time_s: ms(metric("ig_reels_avg_watch_time")),
        total_watch_time_s: ms(metric("ig_reels_video_view_total_time")),
        raw: ins,
      });
      if (error) throw new Error(error.message);
      out.refreshed++;
    } catch (err) {
      out.errors.push(`"${t.title}": ${(err as Error).message}`);
    }
  }
  revalidatePath(`/p/${project.slug}/report`);
  revalidatePath(`/p/${project.slug}`);
  return { ok: true, data: out };
}

export async function fetchLiveInstagram(topicId: string): Promise<Result<LiveInsights>> {
  const sb = await createClient();
  const { data: t } = await sb.from("topics").select("id,ig_media_id,projects(ig_token_ciphertext,ig_user_id)").eq("id", topicId).single();
  if (!t?.ig_media_id) return { ok: false, error: "This topic has no Instagram media id yet" };
  const project = t.projects as unknown as { ig_token_ciphertext: string | null; ig_user_id: string | null } | null;
  if (!project?.ig_token_ciphertext) return { ok: false, error: "Instagram is not connected" };
  const { decryptToken, graphBase } = await import("@/lib/instagram");
  let token: string;
  try {
    token = decryptToken(project.ig_token_ciphertext);
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
  const get = async <T,>(path: string, params: Record<string, string>): Promise<T> => {
    const u = new URL(`${graphBase()}/${path}`);
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    u.searchParams.set("access_token", token);
    const res = await fetch(u, { cache: "no-store" });
    if (!res.ok) {
      const body = (await res.text()).slice(0, 300);
      throw new Error(/\(#10\)|permission/i.test(body) ? `Instagram denied the request — reconnect the account in Settings (${body})` : body);
    }
    return res.json() as Promise<T>;
  };
  type Metric = { name: string; values?: { value: number }[]; total_value?: { value: number } };
  type GraphComment = { id: string; text?: string; username?: string; timestamp?: string; hidden?: boolean; from?: { id?: string; username?: string } };
  try {
    const [ins, media, cm] = await Promise.all([
      get<{ data?: Metric[] }>(`${t.ig_media_id}/insights`, { metric: LIVE_METRICS }).catch((err: Error) => ({ data: [], error: err.message })),
      get<{ like_count?: number; comments_count?: number }>(t.ig_media_id, { fields: "like_count,comments_count" }).catch((): { like_count?: number; comments_count?: number } => ({})),
      get<{ data?: GraphComment[] }>(`${t.ig_media_id}/comments`, { fields: "id,text,username,timestamp,hidden,from{id,username}", limit: "50" }),
    ]);
    if ("error" in ins && !cm.data) return { ok: false, error: ins.error as string };
    const metric = (name: string): number | null => {
      const m = ins.data?.find((x) => x.name === name);
      const v = m?.total_value?.value ?? m?.values?.[0]?.value;
      return typeof v === "number" ? v : null;
    };
    const ms = (v: number | null) => (v == null ? null : Math.round(v / 100) / 10);
    const now = new Date().toISOString();
    const rows = (cm.data ?? []).map((c) => ({
      topic_id: topicId,
      ig_comment_id: c.id,
      username: c.username ?? c.from?.username ?? null,
      ig_user_id: c.from?.id ?? null,
      text: c.text ?? null,
      commented_at: c.timestamp ?? null,
      hidden: !!c.hidden,
      fetched_at: now,
    }));
    if (rows.length) {
      const { error } = await sb.from("post_comments").upsert(rows, { onConflict: "ig_comment_id" });
      if (error && /ig_user_id/.test(error.message)) {
        // migration 0006 not applied yet — store without the new column
        await sb.from("post_comments").upsert(rows.map((r) => { const { ig_user_id, ...rest } = r; void ig_user_id; return rest; }), { onConflict: "ig_comment_id" });
      }
    }
    return {
      ok: true,
      data: {
        captured_at: now,
        views: metric("views"),
        reach: metric("reach"),
        likes: metric("likes") ?? media.like_count ?? null,
        comments: metric("comments") ?? media.comments_count ?? null,
        shares: metric("shares"),
        saves: metric("saved"),
        total_interactions: metric("total_interactions"),
        avg_watch_time_s: ms(metric("ig_reels_avg_watch_time")),
        total_watch_time_s: ms(metric("ig_reels_video_view_total_time")),
        comments_fetched: rows.length,
      },
    };
  } catch (err) {
    return { ok: false, error: `Instagram: ${(err as Error).message}` };
  }
}

/** E8 — per-post comment automation (Publish / Published popups). */
export async function updateCommentAutomation(topicId: string, input: CommentAutomation): Promise<Result> {
  const sb = await createClient();
  const a = parseAutomation(input);
  const problem = validateAutomation(a);
  if (problem) return { ok: false, error: problem };
  const { data: t, error } = await sb.from("topics").update({ comment_automation: a }).eq("id", topicId).select("project_id, projects(slug)").single();
  if (error) return { ok: false, error: error.message };
  const slug = (t?.projects as unknown as { slug: string } | null)?.slug;
  if (slug) revalidatePath(`/p/${slug}/dashboard`);
  return { ok: true };
}

export async function disconnectInstagram(projectId: string): Promise<Result> {
  const sb = await createClient();
  const { data: p } = await sb.from("projects").select("slug").eq("id", projectId).single();
  const { error } = await sb.from("projects").update({ ig_user_id: null, ig_username: null, ig_token_ciphertext: null, ig_token_expires_at: null, ig_connected_at: null }).eq("id", projectId);
  if (error) return { ok: false, error: error.message };
  if (p) revalidatePath(`/p/${p.slug}`, "layout");
  return { ok: true };
}

/**
 * Publish now ("now"), at a time (ISO) or at the next free default slot (null). The hourly run publishes it
 * (within the 3 h grace window); "now" also starts the job when the dashboard runs on the Mac.
 */
export async function scheduleReel(id: string, at: "now" | string | null): Promise<Result<{ publish_at: string; started: boolean }>> {
  const sb = await createClient();
  const { data: t } = await sb.from("topics").select("id,status,publish_at,project_id,ig_container_id,projects(slug,posting_times,timezone,max_posts_per_day)").eq("id", id).single();
  if (!t) return { ok: false, error: "Topic not found" };
  if (!["rendered", "scheduled"].includes(t.status)) return { ok: false, error: `Only rendered or scheduled Reels can be scheduled (this one is ${t.status})` };
  const project = t.projects as unknown as { slug: string; posting_times: string[]; timezone: string; max_posts_per_day: number };
  let publishAt: Date;
  if (at === "now") publishAt = new Date();
  else if (at) {
    publishAt = new Date(at);
    if (Number.isNaN(publishAt.getTime())) return { ok: false, error: "Invalid time" };
    if (publishAt.getTime() < Date.now() - 3 * 3_600_000) return { ok: false, error: "That time is more than 3 h in the past — use Publish now" };
  } else {
    const { data: others } = await sb.from("topics").select("publish_at").eq("project_id", t.project_id).neq("id", id).in("status", ["scheduled", "publishing", "published"]).not("publish_at", "is", null);
    const { nextFreeSlot } = await import("@/agent/instagram/schedule");
    const slot = nextFreeSlot(project, (others ?? []) as { publish_at: string }[], new Date());
    if (!slot) return { ok: false, error: "No free slot in the next 60 days — raise max posts/day or add posting times" };
    publishAt = slot;
  }
  const { error } = await sb.from("topics").update({ status: "scheduled", status_reason: null, publish_at: publishAt.toISOString() }).eq("id", id);
  if (error) return { ok: false, error: error.message };
  let started = false;
  if (at === "now") {
    const { count } = await sb.from("run_requests").select("id", { count: "exact", head: true }).is("consumed_at", null).eq("kind", "hourly");
    if (!count) await sb.from("run_requests").insert({ kind: "hourly", project_id: t.project_id });
    started = await kickLaunchdJob("hourly");
  }
  revalidatePath(`/p/${project.slug}`, "layout");
  return { ok: true, data: { publish_at: publishAt.toISOString(), started } };
}

/** Re-render a rendered / scheduled Reel with the current script, theme, media and colours: back to approved + run now. */
export async function rerenderReel(id: string): Promise<Result<{ started: boolean }>> {
  const sb = await createClient();
  const { data: t } = await sb.from("topics").select("status,script,projects(slug)").eq("id", id).single();
  if (!t) return { ok: false, error: "Topic not found" };
  if (!["rendered", "scheduled", "failed"].includes(t.status)) return { ok: false, error: t.status === "publishing" ? "Publishing is in progress" : `Cannot re-render a ${t.status} topic` };
  if (!t.script) return { ok: false, error: "No script on this topic" };
  const { error } = await sb.from("topics").update({ status: "approved", status_reason: null }).eq("id", id);
  if (error) return { ok: false, error: error.message };
  const r = await requestTopicRun(id);
  revalidatePath(`/p/${(t.projects as unknown as { slug: string }).slug}`, "layout");
  return r.ok ? { ok: true, data: { started: r.data?.started ?? false } } : r;
}

export async function unscheduleReel(id: string): Promise<Result> {
  const sb = await createClient();
  const { data: t } = await sb.from("topics").select("status,ig_container_id,projects(slug)").eq("id", id).single();
  if (!t) return { ok: false, error: "Topic not found" };
  if (t.status !== "scheduled") return { ok: false, error: t.status === "publishing" ? "Publishing is in progress — it cannot be stopped now" : `Not scheduled (${t.status})` };
  const { error } = await sb.from("topics").update({ status: "rendered", status_reason: null }).eq("id", id);
  if (error) return { ok: false, error: error.message };
  revalidatePath(`/p/${(t.projects as unknown as { slug: string }).slug}`, "layout");
  return { ok: true };
}

export async function signOut(): Promise<void> {
  const sb = await createClient();
  await sb.auth.signOut();
  redirect("/login");
}

// ---------------------------------------------------------------- knowledge base (B7)
export async function updateKnowledgeFile(id: string, patch: { use_in_scripts?: boolean; description?: string }): Promise<Result> {
  const sb = await createClient();
  const { error } = await sb.from("knowledge_files").update(patch).eq("id", id);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function removeKnowledgeFile(id: string): Promise<Result> {
  const sb = await createClient();
  const { data: f } = await sb.from("knowledge_files").select("storage_path").eq("id", id).single();
  if (f?.storage_path) await sb.storage.from("uploads").remove([f.storage_path]);
  const { error } = await sb.from("knowledge_files").delete().eq("id", id);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function setLearned(projectId: string, enabled: boolean): Promise<Result> {
  return updateProject(projectId, { learned_enabled: enabled });
}

export async function updateLearnedInsight(id: string, patch: { enabled?: boolean }): Promise<Result> {
  const sb = await createClient();
  const { error } = await sb.from("learned_insights").update(patch).eq("id", id);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function removeLearnedInsight(id: string): Promise<Result> {
  const sb = await createClient();
  const { error } = await sb.from("learned_insights").delete().eq("id", id);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

// ---------------------------------------------------------------- Reel themes (B9)
const THEME_PROMPT_MAX = 4000;

export async function createTheme(input: { name: string; prompt: string; template: string }): Promise<Result<{ id: string }>> {
  const sb = await createClient();
  if (!input.name.trim()) return { ok: false, error: "Name is required" };
  if (!input.prompt.trim()) return { ok: false, error: "Prompt is required" };
  if (input.prompt.length > THEME_PROMPT_MAX) return { ok: false, error: `Prompt is limited to ${THEME_PROMPT_MAX.toLocaleString()} characters` };
  const { data, error } = await sb.from("themes").insert({ name: input.name.trim(), prompt: input.prompt.trim(), template: input.template, source: "written" }).select("id").single();
  if (error) return { ok: false, error: error.code === "23505" ? "A theme with that name already exists" : error.message };
  revalidatePath("/themes");
  return { ok: true, data: { id: data.id } };
}

/** "New theme from video": the file is already in Storage; create the media row + a pending theme the agent fills in. */
export async function createThemeFromVideo(input: { name: string; template: string; storage_path?: string; source_url?: string; size_bytes?: number; mime_type?: string }): Promise<Result<{ id: string }>> {
  const sb = await createClient();
  if (!input.name.trim()) return { ok: false, error: "Name is required" };
  if (!input.storage_path && !input.source_url?.trim()) return { ok: false, error: "Upload a video or paste a link" };
  const { data: media, error: mErr } = await sb
    .from("media_files")
    .insert({ project_id: null, kind: "reference_video", name: input.storage_path ? input.storage_path.split("/").pop() : input.source_url, storage_path: input.storage_path ?? null, source_url: input.source_url?.trim() || null, size_bytes: input.size_bytes ?? null, mime_type: input.mime_type ?? null })
    .select("id")
    .single();
  if (mErr) return { ok: false, error: mErr.message };
  const { data, error } = await sb
    .from("themes")
    .insert({ name: input.name.trim(), prompt: "[pending] The agent analyses the reference video in its next run and writes this prompt.", template: input.template, source: "video", pending: true, reference_media_id: media.id })
    .select("id")
    .single();
  if (error) return { ok: false, error: error.code === "23505" ? "A theme with that name already exists" : error.message };
  revalidatePath("/themes");
  return { ok: true, data: { id: data.id } };
}

export async function updateTheme(id: string, patch: { name?: string; prompt?: string; template?: string }): Promise<Result> {
  const sb = await createClient();
  if (patch.prompt !== undefined && patch.prompt.length > THEME_PROMPT_MAX) return { ok: false, error: `Prompt is limited to ${THEME_PROMPT_MAX.toLocaleString()} characters` };
  if (patch.name !== undefined && !patch.name.trim()) return { ok: false, error: "Name is required" };
  const { error } = await sb.from("themes").update({ ...patch, ...(patch.prompt !== undefined ? { pending: false } : {}) }).eq("id", id);
  if (error) return { ok: false, error: error.code === "23505" ? "A theme with that name already exists" : error.message };
  revalidatePath("/themes");
  return { ok: true };
}

export async function duplicateTheme(id: string): Promise<Result<{ id: string }>> {
  const sb = await createClient();
  const { data: t } = await sb.from("themes").select("name,prompt,template").eq("id", id).single();
  if (!t) return { ok: false, error: "Theme not found" };
  let name = `${t.name} copy`;
  for (let i = 2; i < 20; i++) {
    const { count } = await sb.from("themes").select("id", { count: "exact", head: true }).eq("name", name);
    if (!count) break;
    name = `${t.name} copy ${i}`;
  }
  const { data, error } = await sb.from("themes").insert({ name, prompt: t.prompt, template: t.template, source: "written" }).select("id").single();
  if (error) return { ok: false, error: error.message };
  revalidatePath("/themes");
  return { ok: true, data: { id: data.id } };
}

export async function deleteTheme(id: string): Promise<Result> {
  const sb = await createClient();
  const { data: t } = await sb.from("themes").select("is_builtin").eq("id", id).single();
  if (!t) return { ok: false, error: "Theme not found" };
  if (t.is_builtin) return { ok: false, error: "Built-in themes cannot be deleted — duplicate and edit instead" };
  const [{ count: p }, { count: c }] = await Promise.all([
    sb.from("projects").select("id", { count: "exact", head: true }).eq("default_theme_id", id),
    sb.from("topics").select("id", { count: "exact", head: true }).eq("theme_id", id).not("status", "in", "(published,expired,archived)"),
  ]);
  if ((p ?? 0) + (c ?? 0) > 0) return { ok: false, error: `Theme is in use by ${p ?? 0} project(s) and ${c ?? 0} active topic(s)` };
  const { error } = await sb.from("themes").delete().eq("id", id);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/themes");
  return { ok: true };
}

// ---------------------------------------------------------------- Collection (B8)
export async function updateMediaDescription(id: string, description: string): Promise<Result> {
  const sb = await createClient();
  const { error } = await sb.from("media_files").update({ description: description.trim() || null }).eq("id", id);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function deleteMedia(id: string): Promise<Result> {
  const sb = await createClient();
  const [{ count: used }, { data: m }] = await Promise.all([sb.from("topic_media").select("topic_id", { count: "exact", head: true }).eq("media_id", id), sb.from("media_files").select("storage_path").eq("id", id).single()]);
  if ((used ?? 0) > 0) return { ok: false, error: `Used by ${used} topic(s) — detach it from those topics first` };
  if (m?.storage_path) await sb.storage.from("uploads").remove([m.storage_path]);
  const { error } = await sb.from("media_files").delete().eq("id", id);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}
