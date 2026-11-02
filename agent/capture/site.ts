/**
 * C16 — live site capture. Signs in to the operator's own web app (SITE_URL / SITE_EMAIL / SITE_PASSWORD in
 * .env), opens the pages in SITE_PAGES (or the ones a topic asks for with `capture: /a, /b` in its description),
 * takes a screenshot and a short scrolling clip of each, uploads them to the project's Collection and attaches
 * them to the topic. `reel:produce-db` calls this right before a render when SITE_AUTO_CAPTURE is on, so the
 * Reel always shows the current UI. Runs on the Mac with Playwright's Chromium; the session is cached so the
 * login happens once.
 *
 * Lessons kept from the first version: "networkidle" never settles on SPAs (use load + a short wait); the
 * login form hides behind a "Sign in with Email" button; the session lives in IndexedDB (storageState with
 * indexedDB: true); page.evaluate gets a *string* (tsx wraps functions with __name helpers that break in-page).
 */
import { mkdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { env, projectsDir, require as requireEnv } from "../config.js";
import { decrypt } from "../lib/crypto.js";
import { exists } from "../lib/fs.js";
import { errorMessage, log } from "../lib/log.js";
import { supabase, uploadFile } from "../lib/supabase.js";

const run = promisify(execFile);

export interface CaptureOptions {
  project: string;
  /** attach the captures to this topic (topic_media, after existing media) */
  topic?: string;
  /** override SITE_PAGES */
  pages?: string[];
  /** screenshots only, no clips (faster) */
  stills?: boolean;
  /** log the plan, touch nothing */
  dryRun?: boolean;
}
export interface Captured {
  page: string;
  kind: "image" | "clip";
  media_id: string | null;
  storage_path: string;
  bytes: number;
}
export interface CaptureResult {
  pages: string[];
  captured: Captured[];
  attached: number;
  errors: string[];
}

/** `capture: /week, /year` anywhere in a topic description → ["/week", "/year"]; null when absent. */
export function pagesFromText(text: string | null | undefined): string[] | null {
  if (!text) return null;
  const m = /capture\s*:\s*([^\n]+)/i.exec(text);
  if (!m) return null;
  const pages = m[1]
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter((s) => s.startsWith("/") || /^https?:\/\//i.test(s));
  return pages.length ? pages : null;
}

export function pageSlug(page: string): string {
  const p = page.replace(/^https?:\/\/[^/]+/i, "") || "/";
  return (p === "/" ? "home" : p.replace(/^\/+|\/+$/g, "").replace(/[^a-z0-9]+/gi, "-").toLowerCase()) || "home";
}

/** The project's capture settings (Settings → Live site capture); `.env` SITE_* only as a fallback. */
export interface SiteProjectRow {
  site_url?: string | null;
  site_login_path?: string | null;
  site_pages?: string[] | null;
  site_viewport?: string | null;
  site_clip_seconds?: number | null;
  site_auto_capture?: boolean | null;
  site_email?: string | null;
  site_password_ciphertext?: string | null;
}
export interface SiteConfig {
  ok: boolean;
  missing: string[];
  source: "project" | "env" | "none";
  url: string;
  pages: string[];
  loginPath: string;
  viewport: "mobile" | "desktop";
  clipSeconds: number;
  auto: boolean;
  email: string;
  password: () => string;
}
export const SITE_PROJECT_COLUMNS = "site_url,site_login_path,site_pages,site_viewport,site_clip_seconds,site_auto_capture,site_email,site_password_ciphertext";

export function siteConfig(project?: SiteProjectRow | null): SiteConfig {
  const e = env();
  const clamp = (n: unknown) => Math.min(15, Math.max(3, Number(n ?? 6) || 6));
  if (project?.site_url) {
    const missing = [!project.site_email && "email", !project.site_password_ciphertext && "password"].filter(Boolean) as string[];
    const pages = (project.site_pages ?? []).map((s) => s.trim()).filter(Boolean);
    return {
      ok: missing.length === 0,
      missing: missing.map((m) => `${m} (Settings → Live site capture)`),
      source: "project",
      url: project.site_url.replace(/\/+$/, ""),
      pages: pages.length ? pages : ["/"],
      loginPath: project.site_login_path || "/login",
      viewport: project.site_viewport === "desktop" ? "desktop" : "mobile",
      clipSeconds: clamp(project.site_clip_seconds),
      auto: project.site_auto_capture !== false,
      email: project.site_email ?? "",
      password: () => {
        requireEnv(["IG_TOKEN_KEY"], "site password storage");
        return decrypt(project.site_password_ciphertext!, e.IG_TOKEN_KEY!);
      },
    };
  }
  const missing = (["SITE_URL", "SITE_EMAIL", "SITE_PASSWORD"] as const).filter((k) => !e[k]);
  const pages = (e.SITE_PAGES ?? "/").split(",").map((s) => s.trim()).filter(Boolean);
  return {
    ok: missing.length === 0,
    missing: missing.length === 3 ? ["site URL, email and password (Settings → Live site capture, or SITE_* in .env)"] : missing.map((m) => `${m} in .env`),
    source: e.SITE_URL ? "env" : "none",
    url: (e.SITE_URL ?? "").replace(/\/+$/, ""),
    pages: pages.length ? pages : ["/"],
    loginPath: e.SITE_LOGIN_PATH ?? "/login",
    viewport: e.SITE_VIEWPORT === "desktop" ? "desktop" : "mobile",
    clipSeconds: clamp(e.SITE_CLIP_SECONDS),
    auto: e.SITE_AUTO_CAPTURE !== "0",
    email: e.SITE_EMAIL ?? "",
    password: () => e.SITE_PASSWORD ?? "",
  };
}

const VIEWPORTS = { mobile: { width: 430, height: 932, scale: 2 }, desktop: { width: 1440, height: 900, scale: 1 } } as const;
const SETTLE_MS = 2000;

export async function captureSite(opts: CaptureOptions): Promise<CaptureResult> {
  const sb = supabase();
  if (!sb) throw new Error("Supabase is not configured");
  const { data: project, error: pErr } = await sb.from("projects").select(`id,slug,${SITE_PROJECT_COLUMNS}`).eq("slug", opts.project).maybeSingle();
  if (pErr && /site_url/.test(pErr.message)) throw new Error(`${pErr.message} — run supabase/migrations/0012_site_capture.sql first`);
  if (!project) throw new Error(`no project with slug "${opts.project}"`);
  const cfg = siteConfig(project as SiteProjectRow);
  if (!cfg.ok) throw new Error(`site capture needs ${cfg.missing.join(", ")}`);
  const pages = (opts.pages?.length ? opts.pages : cfg.pages).map((p) => (/^https?:\/\//i.test(p) ? p : `${cfg.url}${p.startsWith("/") ? p : `/${p}`}`));
  const out: CaptureResult = { pages, captured: [], attached: 0, errors: [] };
  if (opts.dryRun) {
    log.step("capture", `would sign in to ${cfg.url} as ${cfg.email} (${cfg.source} settings) and capture ${pages.length} page(s) (${cfg.viewport}, ${opts.stills ? "stills" : `${cfg.clipSeconds} s clips`}): ${pages.join(", ")}`);
    return out;
  }

  const { chromium } = await import("playwright");
  const work = path.join(projectsDir(), project.slug, "work", ".site");
  const shots = path.join(work, "shots");
  await mkdir(shots, { recursive: true });
  const sessionFile = path.join(work, "session.json");
  const vp = VIEWPORTS[cfg.viewport];
  const browser = await chromium.launch({ headless: true });
  const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 13).replace("T", "-");

  try {
    // 1. session: reuse, else sign in once and store it (cookies + localStorage + IndexedDB)
    let state: string | undefined = (await exists(sessionFile)) ? sessionFile : undefined;
    const ok = state ? await sessionValid(browser, state, cfg, vp) : false;
    if (!ok) {
      await login(browser, cfg, vp, sessionFile);
      state = sessionFile;
      log.ok("capture", `signed in to ${cfg.url} (session cached)`);
    } else log.step("capture", "reusing the cached session");

    // 2. each page: screenshot + scrolling clip (own context so the recording is just that page)
    for (const url of pages) {
      const slug = pageSlug(url);
      try {
        const ctx = await browser.newContext({
          storageState: state,
          viewport: { width: vp.width, height: vp.height },
          deviceScaleFactor: vp.scale,
          isMobile: cfg.viewport === "mobile",
          recordVideo: opts.stills ? undefined : { dir: shots, size: { width: vp.width, height: vp.height } },
        });
        const page = await ctx.newPage();
        await page.goto(url, { waitUntil: "load", timeout: 45_000 });
        await page.waitForTimeout(SETTLE_MS);
        if (page.url().includes(cfg.loginPath)) throw new Error("landed on the login page — session expired; delete projects/<slug>/work/.site/session.json and retry");
        const png = path.join(shots, `site-${slug}-${stamp}.png`);
        await page.screenshot({ path: png, type: "png" });
        if (!opts.stills) {
          // smooth scroll down then back for the clip — a string, not a function (see header)
          const ms = cfg.clipSeconds * 1000;
          await page.evaluate(`(async () => { const total = Math.max(0, document.documentElement.scrollHeight - innerHeight); const t0 = performance.now(); const dur = ${ms}; while (performance.now() - t0 < dur) { const k = (performance.now() - t0) / dur; const y = k < 0.5 ? total * (k * 2) : total * (1 - (k - 0.5) * 2); scrollTo(0, y * 0.9); await new Promise(r => requestAnimationFrame(r)); } scrollTo(0, 0); })()`);
          await page.waitForTimeout(300);
        }
        const video = opts.stills ? null : await page.video();
        await ctx.close(); // flushes the recording
        const uploaded: Captured[] = [];
        uploaded.push(await store(sb, project, slug, url, png, "image", "image/png", stamp));
        if (video) {
          const webm = await video.path();
          const mp4 = path.join(shots, `site-${slug}-${stamp}.mp4`);
          await run("ffmpeg", ["-y", "-loglevel", "error", "-i", webm, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an", mp4]);
          await rm(webm, { force: true });
          uploaded.push(await store(sb, project, slug, url, mp4, "clip", "video/mp4", stamp));
        }
        out.captured.push(...uploaded);
        log.ok("capture", `${url} → ${uploaded.map((u) => `${u.kind} ${(u.bytes / 1024).toFixed(0)} KB`).join(" + ")}`);
      } catch (err) {
        const msg = errorMessage(err);
        out.errors.push(`${url}: ${msg}`);
        log.warn("capture", `${url}: ${msg}`);
      }
    }
  } finally {
    await browser.close();
  }

  // 3. attach to the topic (after whatever is already attached)
  if (opts.topic && out.captured.length) {
    const { data: existing } = await sb.from("topic_media").select("position").eq("topic_id", opts.topic).order("position", { ascending: false }).limit(1).maybeSingle();
    let pos = (existing?.position ?? -1) + 1;
    for (const c of out.captured) {
      if (!c.media_id) continue;
      const { error } = await sb.from("topic_media").upsert({ topic_id: opts.topic, media_id: c.media_id, position: pos++ }, { onConflict: "topic_id,media_id" });
      if (error) out.errors.push(`attach ${c.storage_path}: ${error.message}`);
      else out.attached++;
    }
  }
  return out;
}

async function sessionValid(browser: import("playwright").Browser, state: string, cfg: SiteConfig, vp: { width: number; height: number; scale: number }): Promise<boolean> {
  const ctx = await browser.newContext({ storageState: state, viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: vp.scale });
  try {
    const page = await ctx.newPage();
    await page.goto(`${cfg.url}${cfg.pages[0].startsWith("/") ? cfg.pages[0] : "/"}`, { waitUntil: "load", timeout: 45_000 });
    await page.waitForTimeout(SETTLE_MS);
    return !page.url().includes(cfg.loginPath);
  } catch {
    return false;
  } finally {
    await ctx.close();
  }
}

async function login(browser: import("playwright").Browser, cfg: SiteConfig, vp: { width: number; height: number; scale: number }, sessionFile: string): Promise<void> {
  const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: vp.scale });
  try {
    const page = await ctx.newPage();
    await page.goto(`${cfg.url}${cfg.loginPath}`, { waitUntil: "load", timeout: 45_000 });
    await page.waitForTimeout(SETTLE_MS);
    // some apps hide the form behind a "Sign in with Email" / "Continue with email" button
    const reveal = page.getByRole("button", { name: /with e-?mail|continue with e-?mail|sign in with e-?mail/i }).first();
    if (await reveal.isVisible().catch(() => false)) {
      await reveal.click();
      await page.waitForTimeout(800);
    }
    const emailBox = page.locator('input[type="email"], input[name*="email" i], input[autocomplete="username"]').first();
    const passBox = page.locator('input[type="password"]').first();
    await emailBox.waitFor({ state: "visible", timeout: 15_000 });
    await emailBox.fill(cfg.email);
    await passBox.fill(cfg.password());
    await Promise.all([page.waitForLoadState("load").catch(() => undefined), passBox.press("Enter")]);
    await page.waitForTimeout(SETTLE_MS * 2);
    if (page.url().includes(cfg.loginPath)) {
      const msg = await page.locator('[role="alert"], .error, [class*="error" i]').first().textContent().catch(() => null);
      throw new Error(`login did not leave ${cfg.loginPath}${msg ? ` — ${msg.trim().slice(0, 120)}` : ""}`);
    }
    await mkdir(path.dirname(sessionFile), { recursive: true });
    await ctx.storageState({ path: sessionFile, indexedDB: true });
  } finally {
    await ctx.close();
  }
}

/** Upload one capture into the Collection (replacing the previous capture of the same page + kind). */
async function store(sb: NonNullable<ReturnType<typeof supabase>>, project: { id: string; slug: string }, slug: string, url: string, file: string, kind: "image" | "clip", mime: string, stamp: string): Promise<Captured> {
  const name = `Site: ${new URL(url).pathname || "/"} (${kind === "image" ? "screenshot" : "clip"})`;
  const objectPath = `${project.slug}/collection/${path.basename(file)}`;
  const data = await readFile(file);
  const up = await uploadFile("uploads", objectPath, data, mime);
  const { size } = await stat(file);
  // previous capture of this page/kind → gone (its storage object too); already-rendered Reels keep their mp4
  const { data: old } = await sb.from("media_files").select("id,storage_path").eq("project_id", project.id).eq("name", name);
  for (const o of old ?? []) {
    if (o.storage_path) await sb.storage.from("uploads").remove([o.storage_path]).catch(() => undefined);
    await sb.from("media_files").delete().eq("id", o.id);
  }
  const { data: row, error } = await sb
    .from("media_files")
    .insert({ project_id: project.id, kind, name, storage_path: up.path, mime_type: mime, size_bytes: size, description: `Live ${kind === "image" ? "screenshot" : `${kind} (scrolling)`} of the app page ${new URL(url).pathname || "/"}, captured ${stamp.slice(0, 8)} — shows the real product UI` })
    .select("id")
    .single();
  if (error) throw new Error(`media_files: ${error.message}`);
  return { page: url, kind, media_id: row?.id ?? null, storage_path: up.path, bytes: size };
}
