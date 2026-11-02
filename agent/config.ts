/**
 * A5 — env & config. One place for every key; validated lazily so `--mock`
 * runs work without any secrets.
 */
import "dotenv/config";
import path from "node:path";
import { z } from "zod";

const envSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.string().url().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(10).optional(),

  ELEVENLABS_API_KEY: z.string().min(10).optional(),
  ELEVENLABS_VOICE_ID: z.string().min(3).optional(),
  ELEVENLABS_MODEL_ID: z.string().default("eleven_multilingual_v2"),

  // Meta app. IG_* names are canonical; FB_* / GRAPH_API_VERSION are accepted aliases (Facebook-login setups).
  IG_AUTH_MODE: z.enum(["facebook", "instagram"]).optional(), // auto: facebook when FB_PAGE_ID / FB_APP_ID is set
  IG_APP_ID: z.string().optional(),
  IG_APP_SECRET: z.string().optional(),
  FB_APP_ID: z.string().optional(),
  FB_APP_SECRET: z.string().optional(),
  FB_PAGE_ID: z.string().optional(), // facebook mode: the Page linked to the Instagram account
  IG_REDIRECT_URI: z.string().url().default("http://localhost:3000/api/instagram/callback"),
  IG_GRAPH_VERSION: z.string().default("v22.0"),
  GRAPH_API_VERSION: z.string().optional(),
  IG_USER_ID: z.string().optional(),
  IG_ACCESS_TOKEN: z.string().optional(), // Phase 0 fallback; the dashboard/CLI connect stores the token encrypted in the DB

  IG_TOKEN_KEY: z.string().optional(),
  IG_WEBHOOK_VERIFY_TOKEN: z.string().optional(), // E9: the "Verify token" typed into the Meta app Webhooks product
  WHISPER_MODEL: z.string().optional(),
  PROJECTS_DIR: z.string().default("./projects"),

  ALERT_WEBHOOK_URL: z.string().url().optional(), // G5 push channel (ntfy.sh topic, Slack/Discord webhook, …)
  ALERT_WEBHOOK_FORMAT: z.enum(["ntfy", "slack", "discord", "json"]).default("ntfy"),

  // C16 — live site capture (Playwright on the Mac): screenshots + clips of the operator's own app for Reels
  SITE_URL: z.string().url().optional(),
  SITE_EMAIL: z.string().optional(),
  SITE_PASSWORD: z.string().optional(),
  SITE_PAGES: z.string().optional(), // comma-separated paths, default "/"
  SITE_LOGIN_PATH: z.string().optional(), // default /login
  SITE_VIEWPORT: z.enum(["mobile", "desktop"]).optional(), // default mobile (portrait fits a Reel)
  SITE_CLIP_SECONDS: z.string().optional(), // 3–15, default 6
  SITE_AUTO_CAPTURE: z.string().optional(), // "0" = only on demand (site:capture / capture: in the description)

  IMA_NOW: z.string().optional(),
  IMA_MOCK: z.string().optional(),
});

export type Env = z.infer<typeof envSchema>;

let cached: Env | undefined;

export function env(): Env {
  if (!cached) {
    // `KEY=` lines in .env arrive as "" — treat them as unset so optional keys with formats (url, min) still validate
    const raw = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined && v.trim() !== ""));
    const parsed = envSchema.safeParse(raw);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
      throw new Error(`Invalid environment: ${issues}`);
    }
    const d = parsed.data;
    // aliases → canonical names
    d.IG_APP_ID = d.IG_APP_ID ?? d.FB_APP_ID;
    d.IG_APP_SECRET = d.IG_APP_SECRET ?? d.FB_APP_SECRET;
    if (d.GRAPH_API_VERSION && raw.IG_GRAPH_VERSION === undefined) d.IG_GRAPH_VERSION = d.GRAPH_API_VERSION;
    cached = d;
  }
  return cached;
}

/** True when running without external services (silent audio, fake publish, no DB). */
export function isMock(): boolean {
  return env().IMA_MOCK === "1" || process.argv.includes("--mock");
}

/** Throws a readable error naming the missing keys for a given capability. */
export function require(keys: (keyof Env)[], capability: string): void {
  const e = env();
  const missing = keys.filter((k) => !e[k]);
  if (missing.length) {
    throw new Error(`${capability} needs ${missing.join(", ")} in .env (or run with --mock)`);
  }
}

export const RENDER = {
  width: 1080,
  height: 1920,
  fps: 30,
  /** silence between scenes, seconds */
  sceneGap: 0.15,
  /** full-screen B-roll clip length when media_usage = broll */
  brollSeconds: 1.5,
  previewSeconds: 3,
  minTotalSeconds: 20,
  maxTotalSeconds: 60,
  maxNarrationChars: 1000,
} as const;

export const INSTAGRAM = {
  captionMaxChars: 2200,
  maxHashtags: 30,
  postsPer24h: 25,
  /** publish anyway if publish_at is at most this late (R10) */
  graceHours: 3,
  containerPollMs: 5000,
  containerPollMaxMs: 10 * 60 * 1000,
} as const;

export function projectsDir(): string {
  return path.resolve(process.cwd(), env().PROJECTS_DIR);
}

export function workDir(slug: string, topicId: string): string {
  return path.join(projectsDir(), slug, "work", topicId);
}

export function videosDir(slug: string): string {
  return path.join(projectsDir(), slug, "videos");
}
