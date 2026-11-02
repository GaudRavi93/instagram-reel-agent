/**
 * Server-side reads used by pages (service of A3). All go through the user's session (RLS).
 * Reads that layouts and pages both need are wrapped in React `cache()` so one navigation issues each
 * query once (layout + project layout + page used to repeat getProject / listRuns / the auth lookup).
 */
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { normalizeInterval } from "../agent/lib/cycle-due-rules";
import type { DailyReport, PostInsight, Project, RunLog, Theme, Topic, TopicBoardRow } from "@/lib/supabase/types";

/** Secrets never reach client components: ciphertexts become booleans. */
function publicProject(row: Record<string, unknown>): Project {
  const { ig_token_ciphertext, site_password_ciphertext, ...rest } = row;
  void ig_token_ciphertext;
  return { ...rest, site_password_set: !!site_password_ciphertext } as Project;
}

export const listProjects = cache(async (): Promise<Project[]> => {
  const sb = await createClient();
  const { data, error } = await sb.from("projects").select("*").neq("status", "archived").order("created_at");
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => publicProject(r as Record<string, unknown>));
});

export const getProject = cache(async (slug: string): Promise<Project | null> => {
  const sb = await createClient();
  const { data } = await sb.from("projects").select("*").eq("slug", slug).maybeSingle();
  return data ? publicProject(data as Record<string, unknown>) : null;
});

export const listThemes = cache(async (): Promise<Theme[]> => {
  const sb = await createClient();
  const { data } = await sb.from("themes").select("id,name,prompt,source,is_builtin,template,pending,reference_media_id,updated_at").order("is_builtin", { ascending: false }).order("name");
  return (data ?? []) as Theme[];
});

export async function listBoard(projectId: string): Promise<TopicBoardRow[]> {
  const sb = await createClient();
  const [{ data: topics, error }, { data: extras }] = await Promise.all([
    sb.from("topics").select("*").eq("project_id", projectId).neq("status", "archived").order("created_at"),
    sb.from("v_topic_board").select("id,theme_id_effective,auto_upload_effective,open_questions,media_count,views").eq("project_id", projectId),
  ]);
  if (error) throw new Error(error.message);
  const byId = new Map((extras ?? []).map((e) => [e.id as string, e]));
  return ((topics ?? []) as Topic[]).map((t) => {
    const e = byId.get(t.id);
    return {
      ...t,
      theme_id_effective: (e?.theme_id_effective as string | null) ?? t.theme_id,
      auto_upload_effective: (e?.auto_upload_effective as boolean | null) ?? t.auto_upload ?? false,
      open_questions: Number(e?.open_questions ?? 0),
      media_count: Number(e?.media_count ?? 0),
      views: (e?.views as number | null) ?? null,
    };
  });
}

/** A4b — admins (table app_admins) see the Logs page, run details, the cycle interval and the webhook inbox. */
export const isAdmin = cache(async (): Promise<boolean> => {
  const sb = await createClient();
  const { data, error } = await sb.from("app_admins").select("email").limit(1);
  if (error) return true; // before migration 0011 there is no app_admins table → single-operator mode
  return (data?.length ?? 0) > 0;
});

/** Runs: full rows for admins; status-only rows (view run_log_status) for everyone else, so "is a cycle running?" still works. */
export const listRuns = cache(async (limit = 50): Promise<RunLog[]> => {
  const sb = await createClient();
  const { data, error } = await sb.from("run_logs").select("*").order("started_at", { ascending: false }).limit(limit);
  if (!error && data?.length) return data as RunLog[];
  const { data: status } = await sb.from("run_log_status").select("*").order("started_at", { ascending: false }).limit(limit);
  return ((status ?? []) as Pick<RunLog, "id" | "kind" | "status" | "started_at" | "ended_at">[]).map((r) => ({ ...r, summary: {}, log_text: null, error: null }));
});

/** G1b — cycle interval chosen on the Logs page (minutes); 60 when unset or before migration 0008. */
export const getCycleInterval = cache(async (): Promise<number> => {
  const sb = await createClient();
  const { data } = await sb.from("app_settings").select("value").eq("key", "cycle_interval_min").maybeSingle();
  return normalizeInterval(data?.value);
});

export const countOpenRequests = cache(async (): Promise<number> => {
  const sb = await createClient();
  const { count } = await sb.from("run_requests").select("id", { count: "exact", head: true }).is("consumed_at", null);
  return count ?? 0;
});

/** Themes with usage counts (projects using it as default + topics overriding to it). */
export async function listThemesWithUsage(): Promise<(Theme & { uses: number })[]> {
  const sb = await createClient();
  const [themes, { data: projects }, { data: topics }] = await Promise.all([
    listThemes(),
    sb.from("projects").select("default_theme_id").neq("status", "archived"),
    sb.from("topics").select("theme_id").not("theme_id", "is", null).neq("status", "archived"),
  ]);
  const count = new Map<string, number>();
  for (const p of projects ?? []) if (p.default_theme_id) count.set(p.default_theme_id, (count.get(p.default_theme_id) ?? 0) + 1);
  for (const t of topics ?? []) if (t.theme_id) count.set(t.theme_id, (count.get(t.theme_id) ?? 0) + 1);
  return themes.map((t) => ({ ...t, uses: count.get(t.id) ?? 0 }));
}

/** All insight snapshots for a project's posts (oldest first), plus the posts themselves — the Report page's raw material. */
export async function listProjectInsights(projectId: string): Promise<{ posts: Topic[]; snapshots: PostInsight[] }> {
  const sb = await createClient();
  const { data: posts } = await sb.from("topics").select("*").eq("project_id", projectId).in("status", ["published", "expired"]).not("published_at", "is", null).order("published_at", { ascending: false });
  const ids = (posts ?? []).map((p) => p.id as string);
  const { data: snapshots } = ids.length ? await sb.from("post_insights").select("*").in("topic_id", ids).order("captured_at", { ascending: true }) : { data: [] };
  return { posts: (posts ?? []) as Topic[], snapshots: ((snapshots ?? []) as PostInsight[]).map((s) => ({ ...s, avg_watch_time_s: s.avg_watch_time_s === null ? null : Number(s.avg_watch_time_s), total_watch_time_s: s.total_watch_time_s === null ? null : Number(s.total_watch_time_s) })) };
}

export async function listDailyReports(projectId: string, limit = 30): Promise<DailyReport[]> {
  const sb = await createClient();
  const { data } = await sb.from("daily_reports").select("*").eq("project_id", projectId).order("report_date", { ascending: false }).limit(limit);
  return (data ?? []) as DailyReport[];
}
