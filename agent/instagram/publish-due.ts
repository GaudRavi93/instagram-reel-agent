/**
 * E2/E5 (DB-backed) — the "publish due posts" step of the hourly cycle and the auto-upload hook after a render.
 *   publishDue()      scheduled/publishing topics whose publish_at has passed: publish (≤ 3 h late, idempotent
 *                     on ig_container_id) or mark missed_slot; refreshes tokens that expire within 7 days.
 *   autoSchedule()    after a render: when auto-upload is on (topic override, else project) pick publish_at
 *                     with planPublish() and move the topic to `scheduled`; otherwise it stays `rendered`.
 *   setSchedule()     operator actions (Publish now / Schedule / Unschedule) — also used by the dashboard.
 */
import { INSTAGRAM } from "../config.js";
import { now } from "../lib/clock.js";
import { errorMessage, log } from "../lib/log.js";
import { supabase } from "../lib/supabase.js";
import { finalCaption, type Script } from "../schemas/script.js";
import { ensureFreshToken, loadConnection } from "./auth.js";
import { publishReel } from "./publish.js";
import { decideDue, planPublish, quotaLeft } from "./schedule.js";

interface ProjectRow {
  id: string;
  slug: string;
  name: string;
  status: string;
  auto_upload: boolean;
  posting_times: string[];
  timezone: string;
  max_posts_per_day: number;
  ig_user_id: string | null;
  ig_username: string | null;
  ig_token_ciphertext: string | null;
  ig_token_expires_at: string | null;
}

interface TopicRow {
  id: string;
  project_id: string;
  title: string;
  status: string;
  publish_at: string | null;
  auto_upload: boolean | null;
  script: Script | null;
  caption_final: string | null;
  video_url: string | null;
  cover_url: string | null;
  ig_container_id: string | null;
  ig_media_id: string | null;
  published_at: string | null;
}

const PROJECT_FIELDS = "id,slug,name,status,auto_upload,posting_times,timezone,max_posts_per_day,ig_user_id,ig_username,ig_token_ciphertext,ig_token_expires_at";
const TOPIC_FIELDS = "id,project_id,title,status,publish_at,auto_upload,script,caption_final,video_url,cover_url,ig_container_id,ig_media_id,published_at";

function db() {
  const sb = supabase();
  if (!sb) throw new Error("Supabase is not configured");
  return sb;
}

export interface PublishDueResult {
  published: { topic: string; title: string; mediaId: string | null; permalink: string | null; dryRun: boolean }[];
  missed: { topic: string; title: string; lateHours: number }[];
  errors: string[];
  waiting: number;
}

export async function publishDue(opts: { project?: string; topic?: string; dryRun?: boolean } = {}): Promise<PublishDueResult> {
  const sb = db();
  const at = now();
  const result: PublishDueResult = { published: [], missed: [], errors: [], waiting: 0 };

  let pq = sb.from("projects").select(PROJECT_FIELDS).neq("status", "archived");
  if (opts.project) pq = pq.eq("slug", opts.project);
  const { data: projects, error: pe } = await pq;
  if (pe) throw new Error(`projects: ${pe.message}`);

  for (const p of (projects ?? []) as ProjectRow[]) {
    let tq = sb.from("topics").select(TOPIC_FIELDS).eq("project_id", p.id).in("status", ["scheduled", "publishing"]).not("publish_at", "is", null).order("publish_at");
    if (opts.topic) tq = tq.eq("id", opts.topic);
    const { data: topics, error: te } = await tq;
    if (te) {
      result.errors.push(`${p.slug}: topics query: ${te.message}`);
      continue;
    }
    const due = ((topics ?? []) as TopicRow[]).filter((t) => decideDue(t.publish_at!, at).action !== "wait");
    result.waiting += (topics?.length ?? 0) - due.length;
    if (!due.length) continue;

    // token housekeeping + connection
    try {
      await ensureFreshToken(p);
    } catch (err) {
      log.warn("publish", `${p.slug}: token refresh failed: ${errorMessage(err)}`);
    }
    const conn = await loadConnection(p).catch((err) => {
      result.errors.push(`${p.slug}: ${errorMessage(err)}`);
      return null;
    });
    if (!conn) {
      result.errors.push(`${p.slug}: Instagram is not connected — ${due.length} due post(s) waiting (Settings → Instagram → Connect)`);
      continue;
    }

    const { data: recent } = await sb.from("topics").select("published_at").eq("project_id", p.id).not("published_at", "is", null).gte("published_at", new Date(at.getTime() - 86_400_000).toISOString());
    let quota = quotaLeft((recent ?? []).map((r) => r.published_at as string), at);

    for (const t of due) {
      const d = decideDue(t.publish_at!, at);
      if (d.action === "missed" && !t.ig_container_id) {
        await sb.from("topics").update({ status: "rendered", status_reason: "missed_slot" }).eq("id", t.id);
        log.warn("publish", `"${t.title}" missed its slot by ${d.lateHours} h → rendered (missed_slot)`);
        result.missed.push({ topic: t.id, title: t.title, lateHours: d.lateHours });
        continue;
      }
      if (quota <= 0) {
        result.errors.push(`${p.slug}: 25 posts / 24 h quota reached — "${t.title}" stays scheduled`);
        continue;
      }
      if (!t.video_url) {
        result.errors.push(`"${t.title}": no video_url (render it again)`);
        continue;
      }
      const caption = (t.caption_final ?? (t.script ? finalCaption(t.script) : "")).slice(0, INSTAGRAM.captionMaxChars);
      await sb.from("topics").update({ status: "publishing", status_reason: null, caption_final: caption }).eq("id", t.id);
      try {
        const r = await publishReel({
          igUserId: conn.igUserId,
          accessToken: conn.accessToken,
          videoUrl: t.video_url,
          coverUrl: t.cover_url ?? undefined,
          caption,
          resumeContainerId: t.ig_container_id ?? undefined,
          dryRun: opts.dryRun,
          onContainer: async (id) => {
            if (id !== t.ig_container_id) await sb.from("topics").update({ ig_container_id: id }).eq("id", t.id);
          },
        });
        if (r.dryRun) {
          await sb.from("topics").update({ status: "scheduled", status_reason: `dry-run ${at.toISOString()}: container ${r.containerId} FINISHED, not published` }).eq("id", t.id);
          result.published.push({ topic: t.id, title: t.title, mediaId: null, permalink: null, dryRun: true });
          continue;
        }
        await sb
          .from("topics")
          .update({ status: "published", status_reason: null, ig_media_id: r.mediaId, permalink: r.permalink, published_at: at.toISOString() })
          .eq("id", t.id);
        quota -= 1;
        log.ok("publish", `"${t.title}" published${r.permalink ? ` → ${r.permalink}` : ""}${d.action === "publish" && d.lateMinutes > 5 ? ` (${d.lateMinutes} min late)` : ""}`);
        result.published.push({ topic: t.id, title: t.title, mediaId: r.mediaId, permalink: r.permalink, dryRun: false });
      } catch (err) {
        const msg = errorMessage(err);
        // keep `publishing` when a container exists (next tick resumes it); otherwise back to scheduled for a clean retry
        const { data: fresh } = await sb.from("topics").select("ig_container_id").eq("id", t.id).single();
        const status = fresh?.ig_container_id ? "publishing" : "scheduled";
        await sb.from("topics").update({ status, status_reason: `publish failed ${at.toISOString()}: ${msg.slice(0, 300)}` }).eq("id", t.id);
        log.fail("publish", `"${t.title}": ${msg}`);
        result.errors.push(`"${t.title}": ${msg}`);
      }
    }
  }
  return result;
}

export interface ScheduleResult {
  topic: string;
  status: string;
  publish_at: string | null;
  reason: string;
}

/** After a render: auto-upload on → `scheduled` at the planned time; off → stays `rendered` for the operator. */
export async function autoSchedule(topicId: string): Promise<ScheduleResult> {
  const sb = db();
  const { data: t, error } = await sb.from("topics").select(`${TOPIC_FIELDS},projects(${PROJECT_FIELDS})`).eq("id", topicId).single();
  if (error || !t) throw new Error(`topic ${topicId}: ${error?.message ?? "not found"}`);
  const topic = t as unknown as TopicRow & { projects: ProjectRow };
  const p = topic.projects;
  const on = topic.auto_upload ?? p.auto_upload;
  if (!on) {
    log.step("schedule", `"${topic.title}": auto-upload off → waits for you (rendered)`);
    return { topic: topicId, status: "rendered", publish_at: topic.publish_at, reason: "auto_upload_off" };
  }
  const { data: others } = await sb.from("topics").select("publish_at").eq("project_id", p.id).neq("id", topicId).in("status", ["scheduled", "publishing", "published"]).not("publish_at", "is", null);
  const plan = planPublish(p, topic.publish_at, (others ?? []) as { publish_at: string }[], now());
  if (!plan) throw new Error("no free slot in the next 60 days (raise max posts/day or add posting times)");
  const { error: ue } = await sb.from("topics").update({ status: "scheduled", status_reason: null, publish_at: plan.publishAt.toISOString() }).eq("id", topicId);
  if (ue) throw new Error(`topics update: ${ue.message}`);
  log.ok("schedule", `"${topic.title}" → scheduled ${plan.publishAt.toISOString()} (${plan.reason})`);
  return { topic: topicId, status: "scheduled", publish_at: plan.publishAt.toISOString(), reason: plan.reason };
}

/** Operator actions on a rendered / scheduled Reel. `at` = "now" | ISO | null (next free slot); clear → back to rendered. */
export async function setSchedule(topicId: string, at: string | null, opts: { clear?: boolean } = {}): Promise<ScheduleResult> {
  const sb = db();
  const { data: t, error } = await sb.from("topics").select(`${TOPIC_FIELDS},projects(${PROJECT_FIELDS})`).eq("id", topicId).single();
  if (error || !t) throw new Error(`topic ${topicId}: ${error?.message ?? "not found"}`);
  const topic = t as unknown as TopicRow & { projects: ProjectRow };
  if (opts.clear) {
    if (!["scheduled", "publishing"].includes(topic.status) || topic.ig_container_id) throw new Error(`cannot unschedule a topic that is ${topic.status}${topic.ig_container_id ? " with a container in flight" : ""}`);
    await sb.from("topics").update({ status: "rendered", status_reason: null }).eq("id", topicId);
    return { topic: topicId, status: "rendered", publish_at: topic.publish_at, reason: "unscheduled" };
  }
  if (!["rendered", "scheduled"].includes(topic.status)) throw new Error(`only rendered or scheduled topics can be (re)scheduled — this one is ${topic.status}`);
  let publishAt: Date;
  let reason: string;
  if (at === "now") {
    publishAt = now();
    reason = "publish_now";
  } else if (at) {
    publishAt = new Date(at);
    if (Number.isNaN(publishAt.getTime())) throw new Error(`bad time: ${at}`);
    reason = "operator_time";
  } else {
    const { data: others } = await sb.from("topics").select("publish_at").eq("project_id", topic.projects.id).neq("id", topicId).in("status", ["scheduled", "publishing", "published"]).not("publish_at", "is", null);
    const plan = planPublish(topic.projects, null, (others ?? []) as { publish_at: string }[], now());
    if (!plan) throw new Error("no free slot in the next 60 days");
    publishAt = plan.publishAt;
    reason = plan.reason;
  }
  const { error: ue } = await sb.from("topics").update({ status: "scheduled", status_reason: null, publish_at: publishAt.toISOString() }).eq("id", topicId);
  if (ue) throw new Error(`topics update: ${ue.message}`);
  return { topic: topicId, status: "scheduled", publish_at: publishAt.toISOString(), reason };
}
