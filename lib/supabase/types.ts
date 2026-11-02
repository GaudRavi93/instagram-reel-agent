/**
 * Hand-maintained row types for the tables the dashboard touches (mirror supabase/migrations).
 * Regenerate with `supabase gen types` once the CLI is linked; until then keep these in sync with SCHEMA.md.
 */
export type ProjectStatus = "active" | "paused" | "archived";
export type ApprovalMode = "manual" | "auto";
export type TopicStatus =
  | "pending"
  | "needs_discussion"
  | "script_ready"
  | "approved"
  | "rendering"
  | "rendered"
  | "scheduled"
  | "publishing"
  | "published"
  | "expired"
  | "failed"
  | "archived";
export type TopicPriority = "low" | "normal" | "high";
export type MediaUsage = "auto" | "background" | "broll" | "last_scene";
export type MediaKind = "image" | "clip" | "reference_video" | "logo";
import type { CommentAutomation } from "../../agent/instagram/auto-reply-rules";
export type { CommentAutomation };
export type RunKind = "hourly" | "daily" | "manual";
export type RunStatus = "running" | "success" | "partial" | "failed" | "skipped";

export interface Instructions {
  common: string;
  draft: string;
  video: string;
}

export interface Project {
  id: string;
  slug: string;
  name: string;
  status: ProjectStatus;
  language: string;
  tagline: string | null;
  website_url: string | null;
  default_cta: string | null;
  logo_path: string | null;
  owner_id?: string;
  visual_identity: { primary_color?: string; secondary_color?: string; font?: string };
  default_theme_id: string | null;
  voice_id: string | null;
  music: string | null;
  rules: string | null;
  instructions: Instructions;
  learned_enabled: boolean;
  banned_words: string[];
  approval_mode: ApprovalMode;
  auto_upload: boolean;
  posting_times: string[];
  timezone: string;
  max_posts_per_day: number;
  scripts_per_run: number;
  renders_per_run: number;
  keep_local_video: boolean;
  ig_user_id: string | null;
  ig_username: string | null;
  ig_token_expires_at: string | null;
  ig_connected_at: string | null;
  // C16 — live site capture (password ciphertext is never sent to the browser)
  site_url?: string | null;
  site_login_path?: string | null;
  site_pages?: string[] | null;
  site_viewport?: "mobile" | "desktop" | null;
  site_clip_seconds?: number | null;
  site_auto_capture?: boolean | null;
  site_email?: string | null;
  site_password_set?: boolean;
  created_at: string;
  updated_at: string;
}

export interface Theme {
  id: string;
  name: string;
  prompt: string;
  source: "written" | "video";
  is_builtin: boolean;
  template: string;
  pending: boolean;
  reference_media_id: string | null;
  updated_at: string;
}

export const THEME_TEMPLATES: { value: string; label: string; blurb: string }[] = [
  { value: "bold-type", label: "Bold Type", blurb: "dark ground, huge condensed type, hard cuts" },
  { value: "clean-minimal", label: "Clean Minimal", blurb: "light ground, serif line, dissolves" },
  { value: "neon-night", label: "Neon Night", blurb: "dark grid, glowing gradient type, whip cuts" },
  { value: "paper-notes", label: "Paper Notes", blurb: "paper texture, marker headlines, page turns" },
];

export interface Scene {
  on_screen: string;
  narration: string;
  seconds: number;
  style?: string;
}
export interface Script {
  title: string;
  hook: string;
  scenes: Scene[];
  caption: string;
  hashtags: string[];
  cta: string;
}

export interface Topic {
  id: string;
  project_id: string;
  title: string;
  description: string | null;
  priority: TopicPriority;
  publish_at: string | null;
  theme_id: string | null;
  reference_media_id: string | null;
  media_usage: MediaUsage;
  auto_upload: boolean | null;
  status: TopicStatus;
  status_reason: string | null;
  script: Script | null;
  script_version: number;
  approved_at: string | null;
  video_url: string | null;
  cover_url: string | null;
  duration_s: number | null;
  rendered_at: string | null;
  caption_final: string | null;
  ig_container_id: string | null;
  ig_media_id: string | null;
  permalink: string | null;
  published_at: string | null;
  video_deleted_at: string | null;
  /** E8 per-post comment automation ({} = off) */
  comment_automation: Record<string, unknown> | CommentAutomation;
  created_at: string;
  updated_at: string;
}

export interface MediaFile {
  id: string;
  project_id: string | null;
  kind: MediaKind;
  name: string;
  storage_path: string | null;
  source_url: string | null;
  mime_type: string | null;
  description?: string | null;
  size_bytes: number | null;
  duration_s?: number | null;
  analysis?: Record<string, unknown> | null;
  created_at: string;
}

export interface RunLog {
  id: number;
  kind: RunKind;
  status: RunStatus;
  started_at: string;
  ended_at: string | null;
  summary: Record<string, unknown>;
  log_text: string | null;
  error: string | null;
}

export interface RunRequest {
  id: number;
  kind: "hourly" | "daily";
  project_id: string | null;
  requested_at: string;
  consumed_at: string | null;
}

/** topics row + the extras from v_topic_board (counts, latest views, effective settings) */
export interface TopicBoardRow extends Topic {
  theme_id_effective: string | null;
  auto_upload_effective: boolean;
  open_questions: number;
  media_count: number;
  views: number | null;
}

export type KnowledgeKind = "pdf" | "docx" | "md" | "txt" | "csv" | "image";

export interface KnowledgeFile {
  id: string;
  project_id: string;
  name: string;
  kind: KnowledgeKind;
  storage_path: string;
  size_bytes: number | null;
  description: string | null;
  use_in_scripts: boolean;
  created_at: string;
}

export interface PostInsight {
  id: number;
  topic_id: string;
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
}

export interface PostComment {
  id: number;
  topic_id: string;
  ig_comment_id: string;
  username: string | null;
  text: string | null;
  commented_at: string | null;
  hidden: boolean;
  replied: boolean;
  suggested_reply: string | null;
  reply_text: string | null;
  auto_action?: "reply" | "dm" | "follow_gate" | "skipped" | "failed" | null;
  auto_at?: string | null;
  dm_status?: "sent" | "follow_pending" | "follow_reminded" | "failed" | null;
  auto_error?: string | null;
  fetched_at: string;
}

export interface DailyReport {
  id: number;
  project_id: string;
  report_date: string;
  body_md: string;
  summary: { new_posts?: number; views_24h?: number; expired?: number; active?: number; what_worked?: string[] };
  created_at: string;
}

export interface LearnedInsight {
  id: string;
  project_id: string;
  text: string;
  source_report_date: string | null;
  enabled: boolean;
  created_at: string;
}
