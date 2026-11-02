#!/usr/bin/env tsx
/**
 * `ima` — agent CLI (C1, Phase 0 subset). JSON in / JSON out on stdout; step log on stderr.
 *
 *   ima doctor                         check node, ffmpeg, ffprobe, hyperframes, Chrome, env keys
 *   ima script:validate <file>         validate a script JSON (exit 1 when invalid)
 *   ima reel:produce <topic.json>      script → MP4 (+ upload when Supabase is configured)
 *   ima ig:login-url                   print the Instagram OAuth URL to open
 *   ima ig:exchange <code>             code → long-lived token (prints token, user id, expiry)
 *   ima ig:publish --video-url <url>   publish a Reel (idempotent via --resume <container id>)
 *   ima skeleton [--publish] [--mock]  Phase 0: fixture topic → Reel → (optionally) published
 *
 * Phase 2 (database-backed, used by the script-writer / agent-cycle skills):
 *   ima run:start --kind hourly        lock + run_logs row + consume run_requests → { runId }
 *   ima run:log --run <id> "line"      append a step line to the running row
 *   ima run:end --run <id> --summary '{"scripts_written":2}' [--log-file steps.txt]
 *   ima topics:next [--project slug] [--limit 3] [--topic id] [--out dir]   context packs (writes <dir>/<topic>.md)
 *   ima script:save <topicId> --file script.json     validate + store + approval mode
 *   ima script:approve <topicId>
 *   ima topic:ask <topicId> --question "…" [--option "A" --option "B"] [--context "…"]
 *   ima topic:fail <topicId> --reason "…"
 *   ima reel:produce --topic <uuid>   render an approved DB topic (rendering → rendered / failed)
 *
 * Phase 5 (Instagram):
 *   ima ig:connect --project <slug> [--token …]   store a token on the project (encrypted); ig:status / ig:refresh / ig:disconnect
 *   ima post:publish-due [--dry-run]              hourly step: publish due posts, missed_slot after 3 h
 *   ima post:schedule <topicId> [--at now|ISO] [--clear]
 *
 * Phase 6 (daily-analytics skill; analytics:fetch also runs hourly):
 *   ima analytics:fetch [--force]   ima comments:fetch   ima cleanup:expired [--dry-run]
 *   ima comments:auto-reply [--project slug] [--topic id] [--dry-run]   E8: per-post auto replies / DMs / follow gate (hourly)
 *   ima site:capture --project <slug> [--topic id] [--pages /a,/b] [--stills] [--dry-run]   C16: screenshots + clips of the live app
 *   ima webhook:subscribe --project <slug>      E9: subscribe the connected account to comment + message webhooks
 *   ima webhook:handle --event <id> | --pending E9: process a stored Meta webhook delivery (spawned by the dashboard route)
 *   ima report:data                 ima report:daily [--observations notes.txt]
 *
 * Phase 4 (called by scripts/run-cycle.sh after each scheduled run):
 *   ima alerts:send [--dry-run] [--runner-error "…"]   notify once per failed/partial run, question, missed slot
 *   ima alerts:test                                    test notification (macOS + ALERT_WEBHOOK_URL)
 *   ima run:reap [--kind hourly] [--max-age 0]         close run_logs rows stuck in "running"
 *   ima run:due --kind hourly                          exit 0 when the dashboard interval elapsed / Run now queued, else 3
 *   ima watch [--once] [--dry-run]                     G1c: always-on watcher (launchd) — starts a cycle as soon as work appears
 */
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { Command } from "commander";
import { env, isMock, INSTAGRAM } from "./config.js";
import { encrypt } from "./lib/crypto.js";
import { readJson } from "./lib/fs.js";
import { errorMessage, log } from "./lib/log.js";
import { fetchJson } from "./lib/retry.js";
import { authMode, clearConnection, ensureFreshToken, exchangeCode, graphBase, loadConnection, loginUrl, longLivedToken, me, resolveAccount, saveConnection } from "./instagram/auth.js";
import { publishDue, setSchedule, autoSchedule } from "./instagram/publish-due.js";
import { supabase } from "./lib/supabase.js";
import { publishReel } from "./instagram/publish.js";
import { produceReel, type ProduceInput } from "./produce.js";
import { appendRunLog, runEnd, runStart, statusFromSummary, type RunKind, type RunStatus, type RunSummary } from "./run.js";
import { finalCaption, validateScript } from "./schemas/script.js";
import { scriptApprove, scriptSave, topicAsk, topicFail, topicMedia, topicNote, topicsApproved, topicsNext } from "./topics.js";
import { produceFromDb } from "./produce-db.js";
import { captureSite, siteConfig } from "./capture/site.js";
import { analyzeReference, themePending, themeSave } from "./themes.js";
import { validateComposition } from "./compose/validate.js";
import { reapRuns, sendAlerts, sendTestAlert } from "./alerts.js";
import { fetchInsights } from "./instagram/insights.js";
import { fetchComments } from "./instagram/comments.js";
import { autoReplyComments, handleIncomingMessage, messagingToken } from "./instagram/auto-reply.js";
import { handlePendingEvents, handleStoredEvent } from "./instagram/webhook.js";
import { isCycleDue } from "./lib/cycle-due.js";
import { watch } from "./watch.js";
import { cleanupExpired } from "./cleanup/expired.js";
import { reportData, saveDailyReport } from "./report/daily.js";
import type { Timeline } from "./compose/timeline.js";
import { mkdir, readFile, writeFile } from "node:fs/promises";

const execFileP = promisify(execFile);
const program = new Command().name("ima").description("Instagram Marketing Agent CLI").option("--mock", "no external calls");

function out(data: unknown): void {
  process.stdout.write(JSON.stringify(data, null, 2) + "\n");
}

async function run(fn: () => Promise<unknown>): Promise<void> {
  try {
    const result = await fn();
    if (result !== undefined) out(result);
  } catch (err) {
    log.fail("cli", errorMessage(err));
    out({ ok: false, error: errorMessage(err) });
    process.exitCode = 1;
  }
}

interface TopicFile {
  project: { slug: string; name: string; primary?: string; accent?: string; logo?: string; banned_words?: string[]; voice_id?: string; theme?: string };
  topic: { id: string; title: string; media_usage?: ProduceInput["mediaUsage"]; media?: string[] };
  script: unknown;
}

function produceInputFrom(file: string, t: TopicFile, opts: { noPreview?: boolean; composeOnly?: boolean }): ProduceInput {
  const base = path.dirname(path.resolve(file));
  const abs = (p: string) => (path.isAbsolute(p) ? p : path.resolve(base, p));
  return {
    slug: t.project.slug,
    topicId: t.topic.id,
    script: t.script,
    brand: { name: t.project.name, primary: t.project.primary, accent: t.project.accent, logo: t.project.logo ? abs(t.project.logo) : undefined },
    bannedWords: t.project.banned_words ?? [],
    theme: t.project.theme,
    mediaUsage: t.topic.media_usage ?? "auto",
    mediaFiles: (t.topic.media ?? []).map(abs),
    voiceId: t.project.voice_id,
    noPreview: opts.noPreview,
    composeOnly: opts.composeOnly,
    renderEnv: chromeEnv(),
  };
}

/**
 * Points hyperframes at an existing Chrome when it cannot download chrome-headless-shell
 * (HYPERFRAMES_BROWSER_PATH is the variable it reads; we also accept the older names).
 */
function chromeEnv(): NodeJS.ProcessEnv {
  const chrome = process.env.HYPERFRAMES_BROWSER_PATH ?? process.env.PUPPETEER_EXECUTABLE_PATH ?? process.env.ARCHIFY_CHROME;
  return chrome ? { HYPERFRAMES_BROWSER_PATH: chrome, PUPPETEER_EXECUTABLE_PATH: chrome } : {};
}

program
  .command("doctor")
  .description("check local tools and env keys")
  .action(() =>
    run(async () => {
      const checks: Record<string, string> = {};
      const ver = async (cmd: string, args: string[]) => {
        try {
          const { stdout, stderr } = await execFileP(cmd, args);
          return (stdout || stderr).split("\n")[0].trim();
        } catch {
          return "MISSING";
        }
      };
      checks.node = process.version;
      checks.ffmpeg = await ver("ffmpeg", ["-version"]);
      checks.ffprobe = await ver("ffprobe", ["-version"]);
      checks.hyperframes = await ver("npx", ["--yes", "hyperframes@0.8.211", "--version"]);
      checks.whisper = (await ver("whisper-cli", ["--help"])) === "MISSING" ? await ver("whisper-cpp", ["--help"]) : "ok";
      checks.chrome = chromeEnv().HYPERFRAMES_BROWSER_PATH ?? "(hyperframes default: downloads chrome-headless-shell)";
      checks.yt_dlp = (await ver("yt-dlp", ["--version"])) === "MISSING" ? "MISSING (optional: brew install yt-dlp for link references)" : "ok";
      {
        const sc = siteConfig();
        checks.site_capture = sc.ok ? `.env fallback on — ${sc.url} · ${sc.pages.length} page(s)` : "per project (Settings → Live site capture); no .env fallback set";
      }
      checks.claude_cli = (await ver("claude", ["--version"])) === "MISSING" ? "MISSING (npm i -g @anthropic-ai/claude-code, then `claude` once to sign in)" : "ok";
      if (process.platform === "darwin") {
        const loaded = (await ver("launchctl", ["print", `gui/${process.getuid?.() ?? 501}/com.ima.hourly`])) !== "MISSING";
        checks.scheduler = loaded ? "hourly launchd job loaded" : "not installed (npm run schedule -- install)";
      }
      const e = env();
      checks.env_supabase = e.NEXT_PUBLIC_SUPABASE_URL && e.SUPABASE_SERVICE_ROLE_KEY ? "ok" : "missing (local-only mode)";
      checks.env_elevenlabs = e.ELEVENLABS_API_KEY && e.ELEVENLABS_VOICE_ID ? "ok" : "missing (use --mock)";
      checks.env_instagram = e.IG_APP_ID && e.IG_APP_SECRET ? "ok" : "missing";
      checks.ig_auth_mode = authMode();
      checks.env_ig_token = e.IG_USER_ID && e.IG_ACCESS_TOKEN ? "ok (.env fallback; prefer ig:connect)" : "not in .env (fine once ig:connect stored it — see ig:status)";
      checks.env_token_key = e.IG_TOKEN_KEY ? "ok" : "missing (openssl rand -base64 32)";
      checks.alerts = e.ALERT_WEBHOOK_URL ? `mac notification + ${e.ALERT_WEBHOOK_FORMAT} webhook` : "mac notification only (set ALERT_WEBHOOK_URL for push)";
      checks.mock = isMock() ? "on" : "off";
      return checks;
    }),
  );

program
  .command("voices")
  .description("list ElevenLabs voices usable with your API key (premade = free plan OK)")
  .option("--all", "include library/cloned voices too")
  .action((opts: { all?: boolean }) =>
    run(async () => {
      const e = env();
      if (!e.ELEVENLABS_API_KEY) throw new Error("ELEVENLABS_API_KEY missing in .env");
      const res = await fetchJson<{ voices: { voice_id: string; name: string; category: string; labels?: Record<string, string> }[] }>(
        "https://api.elevenlabs.io/v1/voices",
        { headers: { "xi-api-key": e.ELEVENLABS_API_KEY } },
      );
      const voices = res.voices
        .filter((v) => opts.all || v.category === "premade")
        .map((v) => ({
          voice_id: v.voice_id,
          name: v.name,
          category: v.category,
          accent: v.labels?.accent,
          gender: v.labels?.gender,
          age: v.labels?.age,
          use_case: v.labels?.use_case ?? v.labels?.["use case"],
        }));
      log.ok("voices", `${voices.length} voice(s)${opts.all ? "" : " (premade — free plan OK)"}; paste a voice_id into ELEVENLABS_VOICE_ID`);
      return voices;
    }),
  );

program
  .command("script:validate")
  .argument("<file>", "script JSON (or a topic file with a `script` field)")
  .option("--banned <words>", "comma-separated banned words")
  .action((file: string, opts: { banned?: string }) =>
    run(async () => {
      const j = await readJson<Record<string, unknown>>(file);
      const script = "script" in j && "topic" in j ? j.script : j;
      const banned = opts.banned?.split(",").map((s) => s.trim()) ?? ((j.project as { banned_words?: string[] } | undefined)?.banned_words ?? []);
      const v = validateScript(script, banned);
      if (!v.ok) process.exitCode = 1;
      return { ok: v.ok, errors: v.errors, warnings: v.warnings, stats: v.stats, caption_preview: v.script ? finalCaption(v.script) : undefined };
    }),
  );

program
  .command("reel:produce")
  .argument("<topic.json>", "project + topic + script (see agent/fixtures/skeleton-topic.json)")
  .option("--no-preview", "skip the 3 s preview render")
  .option("--compose-only", "stop after composition validation")
  .action((file: string, opts: { preview: boolean; composeOnly?: boolean }) =>
    run(async () => {
      const t = await readJson<TopicFile>(file);
      const r = await produceReel(produceInputFrom(file, t, { noPreview: !opts.preview, composeOnly: opts.composeOnly }));
      return { ok: true, workDir: r.workDir, composition: r.compositionPath, total_s: r.timeline.total, captions: r.captions.length, reel: r.reel };
    }),
  );

program
  .command("ig:login-url")
  .description("print the Instagram OAuth URL (open it, approve, copy ?code= from the redirect)")
  .action(() => run(async () => ({ url: loginUrl(), redirect_uri: env().IG_REDIRECT_URI })));

program
  .command("ig:exchange")
  .argument("<code>", "the ?code= value from the redirect")
  .option("--project <slug>", "store the token on this project (encrypted) instead of printing it")
  .action((code: string, opts: { project?: string }) =>
    run(async () => {
      const short = await exchangeCode(code);
      const long = await longLivedToken(short.access_token);
      const acct = await resolveAccount(long.access_token);
      log.ok("ig", `token for @${acct.username} (${acct.igUserId}), expires ${long.expiresAt.toISOString()}`);
      if (opts.project) {
        const id = await projectIdBySlug(opts.project);
        await saveConnection(id, { igUserId: acct.igUserId, username: acct.username, accessToken: long.access_token, expiresAt: long.expiresAt });
        return { ok: true, project: opts.project, ig_user_id: acct.igUserId, username: acct.username, expires_at: long.expiresAt.toISOString() };
      }
      const e = env();
      return {
        ig_user_id: acct.igUserId,
        username: acct.username,
        page: acct.pageName,
        access_token: long.access_token,
        expires_at: long.expiresAt.toISOString(),
        token_ciphertext: e.IG_TOKEN_KEY ? encrypt(long.access_token, e.IG_TOKEN_KEY) : undefined,
        next: "Re-run with --project <slug> to store it, or put ig_user_id → IG_USER_ID and access_token → IG_ACCESS_TOKEN in .env",
      };
    }),
  );

async function projectIdBySlug(slug: string): Promise<string> {
  const sb = supabase();
  if (!sb) throw new Error("Supabase is not configured");
  const { data } = await sb.from("projects").select("id").eq("slug", slug).maybeSingle();
  if (!data) throw new Error(`no project with slug "${slug}"`);
  return data.id as string;
}

program
  .command("ig:connect")
  .description("store an Instagram token on a project (encrypted): --token, else IG_ACCESS_TOKEN from .env")
  .requiredOption("--project <slug>", "project slug")
  .option("--token <token>", "a user access token (short- or long-lived); exchanged for a 60-day token")
  .option("--page <id>", "facebook mode: Page id when the token sees several Pages (default FB_PAGE_ID)")
  .action((opts: { project: string; token?: string; page?: string }) =>
    run(async () => {
      const token = opts.token ?? env().IG_ACCESS_TOKEN;
      if (!token) throw new Error("pass --token or set IG_ACCESS_TOKEN in .env");
      const id = await projectIdBySlug(opts.project);
      const long = await longLivedToken(token);
      const acct = await resolveAccount(long.access_token, opts.page ?? env().FB_PAGE_ID);
      await saveConnection(id, { igUserId: acct.igUserId, username: acct.username, accessToken: long.access_token, expiresAt: long.expiresAt });
      return { ok: true, mode: authMode(), project: opts.project, ig_user_id: acct.igUserId, username: acct.username, page: acct.pageName, expires_at: long.expiresAt.toISOString(), next: "remove IG_ACCESS_TOKEN from .env — the agent now reads the stored token" };
    }),
  );

program
  .command("ig:status")
  .description("connection status per project (+ a live profile check)")
  .option("--project <slug>", "one project")
  .action((opts: { project?: string }) =>
    run(async () => {
      const sb = supabase();
      if (!sb) throw new Error("Supabase is not configured");
      let q = sb.from("projects").select("id,slug,ig_user_id,ig_username,ig_token_ciphertext,ig_token_expires_at,ig_connected_at").neq("status", "archived");
      if (opts.project) q = q.eq("slug", opts.project);
      const { data } = await q;
      const out: Record<string, unknown>[] = [];
      for (const p of data ?? []) {
        const row: Record<string, unknown> = { project: p.slug, connected: !!p.ig_user_id, username: p.ig_username, expires_at: p.ig_token_expires_at, mode: authMode() };
        if (p.ig_user_id && p.ig_token_ciphertext) {
          try {
            const c = await loadConnection(p);
            const prof = await me(c!.accessToken, c!.igUserId);
            row.live = `ok (@${prof.username})`;
          } catch (err) {
            row.live = `FAILED: ${errorMessage(err)}`;
          }
        }
        out.push(row);
      }
      return out;
    }),
  );

program
  .command("ig:refresh")
  .description("refresh stored tokens that expire within 7 days (--force: all)")
  .option("--project <slug>", "one project")
  .option("--force", "refresh even if not close to expiry")
  .action((opts: { project?: string; force?: boolean }) =>
    run(async () => {
      const sb = supabase();
      if (!sb) throw new Error("Supabase is not configured");
      let q = sb.from("projects").select("id,slug,ig_user_id,ig_username,ig_token_ciphertext,ig_token_expires_at").neq("status", "archived").not("ig_user_id", "is", null);
      if (opts.project) q = q.eq("slug", opts.project);
      const { data } = await q;
      const refreshed: string[] = [];
      for (const p of data ?? []) if (await ensureFreshToken(p, opts.force)) refreshed.push(p.slug);
      return { ok: true, refreshed };
    }),
  );

program
  .command("ig:disconnect")
  .requiredOption("--project <slug>", "project slug")
  .action((opts: { project: string }) =>
    run(async () => {
      await clearConnection(await projectIdBySlug(opts.project));
      return { ok: true };
    }),
  );

program
  .command("ig:publish")
  .requiredOption("--video-url <url>", "public MP4 URL")
  .option("--caption <text>", "caption", "")
  .option("--cover-url <url>", "public cover JPEG URL")
  .option("--resume <containerId>", "resume a container from a previous attempt (idempotent)")
  .option("--dry-run", "create + poll the container, skip media_publish (H3)")
  .action((opts: { videoUrl: string; caption: string; coverUrl?: string; resume?: string; dryRun?: boolean }) =>
    run(async () => {
      const e = env();
      if (!isMock() && (!e.IG_USER_ID || !e.IG_ACCESS_TOKEN)) throw new Error("IG_USER_ID / IG_ACCESS_TOKEN missing — run ig:login-url then ig:exchange");
      const r = await publishReel({
        igUserId: e.IG_USER_ID ?? "mock",
        accessToken: e.IG_ACCESS_TOKEN ?? "mock",
        videoUrl: opts.videoUrl,
        caption: opts.caption,
        coverUrl: opts.coverUrl,
        resumeContainerId: opts.resume,
        dryRun: opts.dryRun,
        onContainer: async (id) => log.step("publish", `container id ${id} — pass --resume ${id} if this run dies`),
      });
      return { ok: true, ...r };
    }),
  );

// ---------------------------------------------------------------- Phase 2: database-backed commands
program
  .command("run:start")
  .requiredOption("--kind <kind>", "hourly | daily | manual")
  .action((opts: { kind: RunKind }) => run(async () => runStart(opts.kind)));

program
  .command("run:log")
  .requiredOption("--run <id>", "run id from run:start")
  .argument("<line>", "step line")
  .action((line: string, opts: { run: string }) => run(async () => { await appendRunLog(Number(opts.run), line); return { ok: true }; }));

program
  .command("run:end")
  .requiredOption("--run <id>", "run id from run:start (or 'none')")
  .option("--kind <kind>", "hourly | daily | manual", "hourly")
  .option("--summary <json>", "counts JSON", "{}")
  .option("--status <status>", "override: success | partial | failed")
  .option("--log-file <path>", "file with the step lines to store")
  .option("--error <text>", "error message")
  .action((opts: { run: string; kind: RunKind; summary: string; status?: RunStatus; logFile?: string; error?: string }) =>
    run(async () => {
      const summary = JSON.parse(opts.summary) as RunSummary;
      const status = opts.status ?? statusFromSummary(summary);
      const text = opts.logFile ? await readFile(opts.logFile, "utf8") : log.text();
      await runEnd(opts.kind, opts.run === "none" ? null : Number(opts.run), status, summary, text, opts.error);
      return { ok: true, status };
    }),
  );

program
  .command("topics:next")
  .description("pending topics with full context, in priority / deadline order")
  .option("--project <slug>", "only this project")
  .option("--limit <n>", "max topics per project (default: project.scripts_per_run)")
  .option("--topic <id>", "one specific topic")
  .option("--out <dir>", "also write one <topic id>.md context file per topic")
  .action((opts: { project?: string; limit?: string; topic?: string; out?: string }) =>
    run(async () => {
      const packs = await topicsNext({ slug: opts.project, limit: opts.limit ? Number(opts.limit) : undefined, topicId: opts.topic });
      if (opts.out) {
        await mkdir(opts.out, { recursive: true });
        for (const p of packs) await writeFile(path.join(opts.out, `${p.topic_id}.md`), p.markdown, "utf8");
      }
      return packs.map((p) => ({ topic_id: p.topic_id, title: p.title, mode: p.mode, approval_mode: p.approval_mode, open_question: p.open_question, context_file: opts.out ? path.join(opts.out, `${p.topic_id}.md`) : undefined, markdown: opts.out ? undefined : p.markdown }));
    }),
  );

program
  .command("topics:approved")
  .description("approved topics to render this run (renders_per_run per project)")
  .option("--project <slug>")
  .action((opts: { project?: string }) => run(async () => topicsApproved(opts.project)));

program
  .command("script:save")
  .argument("<topicId>")
  .requiredOption("--file <path>", "script JSON written by Claude")
  .action((topicId: string, opts: { file: string }) =>
    run(async () => {
      const r = await scriptSave(topicId, await readJson(opts.file));
      if (r.warnings.length) log.warn("script", r.warnings.join(" | "));
      return { ok: true, ...r };
    }),
  );

program
  .command("script:approve")
  .argument("<topicId>")
  .action((topicId: string) => run(async () => { await scriptApprove(topicId); return { ok: true }; }));

program
  .command("topic:ask")
  .argument("<topicId>")
  .requiredOption("--question <text>")
  .option("--option <text>", "answer option (repeatable)", (v: string, prev: string[]) => [...prev, v], [] as string[])
  .option("--context <text>", "what you found that makes this a question")
  .action((topicId: string, opts: { question: string; option: string[]; context?: string }) => run(async () => { await topicAsk(topicId, opts.question, opts.option, opts.context); return { ok: true, status: "needs_discussion" }; }));

program
  .command("topic:note")
  .description("leave a note on a topic (assumption made) without changing its status")
  .argument("<topicId>")
  .argument("<text>")
  .action((topicId: string, text: string) => run(async () => { await topicNote(topicId, text); return { ok: true }; }));

program
  .command("topic:media")
  .description("attach / detach collection files to a topic (ids from the brief's Project collection list)")
  .argument("<topicId>")
  .option("--add <id...>", "media ids to attach (in scene order)")
  .option("--remove <id...>", "media ids to detach")
  .option("--clear", "detach everything first")
  .action((topicId: string, opts: { add?: string[]; remove?: string[]; clear?: boolean }) => run(() => topicMedia(topicId, opts)));

program
  .command("topic:fail")
  .argument("<topicId>")
  .requiredOption("--reason <text>")
  .action((topicId: string, opts: { reason: string }) => run(async () => { await topicFail(topicId, opts.reason); return { ok: true }; }));

program
  .command("reel:produce-db")
  .description("render an approved topic from the database (status rendering → rendered / failed)")
  .requiredOption("--topic <uuid>")
  .option("--no-preview", "skip the 3 s preview render")
  .action((opts: { topic: string; preview: boolean }) => run(async () => produceFromDb(opts.topic, { noPreview: !opts.preview, renderEnv: chromeEnv() })));

// ---------------------------------------------------------------- Phase 3: themes + reference videos + composition
program
  .command("theme:pending")
  .description("themes created from a reference video that still need analysis + a prompt")
  .action(() => run(async () => themePending()));

program
  .command("theme:analyze")
  .description("extract key frames, cuts and transcript from a reference video (writes analysis.md + frames/)")
  .option("--theme <id>", "theme whose reference video to analyse")
  .option("--topic <id>", "topic whose reference video to analyse (pacing notes for the script)")
  .option("--media <id>", "media_files id")
  .option("--file <path>", "local video file")
  .option("--url <url>", "Instagram / YouTube / TikTok link (needs yt-dlp)")
  .option("--no-transcript", "skip whisper")
  .action((opts: { theme?: string; topic?: string; media?: string; file?: string; url?: string; transcript: boolean }) =>
    run(async () => analyzeReference({ themeId: opts.theme, topicId: opts.topic, mediaId: opts.media, file: opts.file, url: opts.url, noTranscript: !opts.transcript })),
  );

program
  .command("theme:save")
  .requiredOption("--theme <id>")
  .requiredOption("--prompt-file <path>", "the prompt Claude wrote (≤ 4,000 chars)")
  .option("--name <name>")
  .option("--template <folder>", "bold-type | clean-minimal | neon-night | paper-notes")
  .action((opts: { theme: string; promptFile: string; name?: string; template?: string }) =>
    run(async () => {
      await themeSave(opts.theme, { prompt: await readFile(opts.promptFile, "utf8"), name: opts.name, template: opts.template });
      return { ok: true };
    }),
  );

program
  .command("compose:validate")
  .description("re-check a (hand-edited) composition against its timeline before rendering")
  .argument("<workDir>", "projects/<slug>/work/<topic>")
  .action((workDir: string) =>
    run(async () => {
      const html = await readFile(path.join(workDir, "index.html"), "utf8");
      const timeline = await readJson<Timeline>(path.join(workDir, "timeline.json"));
      const r = await validateComposition(html, timeline, workDir);
      if (!r.ok) process.exitCode = 1;
      return r;
    }),
  );

program
  .command("skeleton")
  .description("Phase 0 walking skeleton: fixture topic → Reel → (with --publish) Instagram")
  .option("--publish", "publish the rendered Reel (needs Supabase public URL + IG token)")
  .option("--dry-run", "with --publish: stop before media_publish")
  .option("--no-preview", "skip the 3 s preview render")
  .option("--compose-only", "stop after composition validation (no Chrome needed)")
  .option("--topic <file>", "topic file", path.join(path.dirname(new URL(import.meta.url).pathname), "fixtures", "skeleton-topic.json"))
  .action((opts: { publish?: boolean; dryRun?: boolean; preview: boolean; composeOnly?: boolean; topic: string }) =>
    run(async () => {
      log.step("skeleton", `mock=${isMock()} topic=${path.basename(opts.topic)}`);
      const t = await readJson<TopicFile>(opts.topic);
      const r = await produceReel(produceInputFrom(opts.topic, t, { noPreview: !opts.preview, composeOnly: opts.composeOnly }));
      const summary: Record<string, unknown> = {
        ok: true,
        workDir: r.workDir,
        total_s: r.timeline.total,
        captions: r.captions.length,
        video: r.reel?.videoLocalPath,
        video_url: r.reel?.videoUrl,
      };
      if (opts.publish && r.reel) {
        if (!r.reel.videoUrl && !isMock()) throw new Error("no public video URL — configure Supabase so the MP4 can be uploaded to the reels bucket (R1)");
        const e = env();
        const pub = await publishReel({
          igUserId: e.IG_USER_ID ?? "mock",
          accessToken: e.IG_ACCESS_TOKEN ?? "mock",
          videoUrl: r.reel.videoUrl ?? "mock://video",
          coverUrl: r.reel.coverUrl ?? undefined,
          caption: finalCaption(r.script).slice(0, INSTAGRAM.captionMaxChars),
          dryRun: opts.dryRun,
          onContainer: async (id) => log.step("publish", `container ${id}`),
        });
        summary.publish = pub;
      }
      log.ok("skeleton", "complete");
      return summary;
    }),
  );

/* ---------------------------------------------------------------- Phase 5: publishing (E2/E5) */

program
  .command("post:publish-due")
  .description("publish scheduled posts whose time has come (≤ 3 h late); later ones → rendered + missed_slot")
  .option("--project <slug>", "one project")
  .option("--topic <id>", "one topic")
  .option("--dry-run", "create + poll the container, skip media_publish (H3)")
  .action((opts: { project?: string; topic?: string; dryRun?: boolean }) => run(() => publishDue(opts)));

program
  .command("post:schedule")
  .description("operator scheduling of a rendered Reel")
  .argument("<topicId>")
  .option("--at <when>", "'now', an ISO time, or omit for the next free slot")
  .option("--clear", "unschedule (back to rendered)")
  .action((topicId: string, opts: { at?: string; clear?: boolean }) => run(() => setSchedule(topicId, opts.at ?? null, { clear: opts.clear })));

program
  .command("post:plan")
  .description("apply the auto-upload rule to a rendered topic (what produce-db does after a render)")
  .argument("<topicId>")
  .action((topicId: string) => run(() => autoSchedule(topicId)));

/* ---------------------------------------------------------------- Phase 6: analytics (E3/E4/E7/G4) */

program
  .command("analytics:fetch")
  .description("store a Reel insights snapshot for posts ≥ 24 h old (one per day, 7-day window)")
  .option("--project <slug>", "one project")
  .option("--topic <id>", "one topic")
  .option("--force", "ignore the once-a-day rule")
  .action((opts: { project?: string; topic?: string; force?: boolean }) => run(() => fetchInsights(opts)));

program
  .command("comments:fetch")
  .description("upsert the latest comments of posts in their 7-day window")
  .option("--project <slug>", "one project")
  .option("--topic <id>", "one topic")
  .action((opts: { project?: string; topic?: string }) => run(() => fetchComments(opts)));

program
  .command("comments:auto-reply")
  .description("E8 hourly step: for posts with comment automation on, reply publicly or DM new commenters (follow gate optional)")
  .option("--project <slug>", "one project")
  .option("--topic <id>", "one topic")
  .option("--dry-run", "plan and log, send nothing")
  .action((opts: { project?: string; topic?: string; dryRun?: boolean }) => run(() => autoReplyComments(opts)));

program
  .command("site:capture")
  .description("C16: sign in to SITE_URL and capture screenshots + scrolling clips of SITE_PAGES into the Collection (and onto a topic)")
  .requiredOption("--project <slug>", "project slug")
  .option("--topic <id>", "attach the captures to this topic")
  .option("--pages <list>", "comma-separated paths, overrides SITE_PAGES")
  .option("--stills", "screenshots only")
  .option("--dry-run", "show the plan, capture nothing")
  .action((opts: { project: string; topic?: string; pages?: string; stills?: boolean; dryRun?: boolean }) =>
    run(() => captureSite({ project: opts.project, topic: opts.topic, pages: opts.pages?.split(",").map((s) => s.trim()).filter(Boolean), stills: opts.stills, dryRun: opts.dryRun })),
  );

program
  .command("webhook:subscribe")
  .description("E9: subscribe the connected Instagram account / Page to the app's webhooks (comments, messages)")
  .requiredOption("--project <slug>", "project slug")
  .action((opts: { project: string }) =>
    run(async () => {
      const sb = supabase();
      if (!sb) throw new Error("Supabase is not configured");
      const { data: p } = await sb.from("projects").select("id,slug,ig_user_id,ig_username,ig_token_ciphertext,ig_token_expires_at").eq("slug", opts.project).maybeSingle();
      if (!p) throw new Error(`no project with slug "${opts.project}"`);
      const conn = await loadConnection(p);
      if (!conn) throw new Error("Instagram is not connected for this project");
      const fb = authMode() === "facebook";
      const owner = fb ? env().FB_PAGE_ID : conn.igUserId;
      if (!owner) throw new Error("FB_PAGE_ID is needed in .env with Facebook Login");
      const u = new URL(`${graphBase()}/${owner}/subscribed_apps`);
      // facebook mode: a Page field must be listed (Instagram fields are chosen in the app dashboard); instagram mode: the IG fields
      u.searchParams.set("subscribed_fields", fb ? "feed" : "comments,messages");
      u.searchParams.set("access_token", fb ? await messagingToken(conn) : conn.accessToken);
      const res = await fetchJson<{ success?: boolean }>(u.toString(), { method: "POST" });
      const check = new URL(`${graphBase()}/${owner}/subscribed_apps`);
      check.searchParams.set("access_token", fb ? await messagingToken(conn) : conn.accessToken);
      const list = await fetchJson<{ data?: unknown[] }>(check.toString());
      return { ok: res.success === true, mode: authMode(), owner, subscribed_apps: list.data ?? [], next: "in the Meta app dashboard → Webhooks → Instagram: callback https://<public-host>/api/instagram/webhook, verify token = IG_WEBHOOK_VERIFY_TOKEN, subscribe to comments + messages" };
    }),
  );

program
  .command("webhook:handle")
  .description("E9: process stored Meta webhook deliveries — one (--event) or everything unprocessed (--pending)")
  .option("--event <id>", "webhook_events.id")
  .option("--pending", "all unprocessed events, oldest first")
  .option("--dry-run", "route and log, send nothing")
  .action((opts: { event?: string; pending?: boolean; dryRun?: boolean }) =>
    run(async () => {
      if (opts.event) return handleStoredEvent(Number(opts.event), { dryRun: opts.dryRun });
      if (opts.pending) return handlePendingEvents({ dryRun: opts.dryRun });
      throw new Error("pass --event <id> or --pending");
    }),
  );

program
  .command("comments:dm-reply")
  .description("E9 helper: a DM arrived from <igsid> — send the real DM to a follow-gated commenter if they follow now")
  .requiredOption("--sender <igsid>", "messaging-scoped id of the sender")
  .option("--project <slug>", "one project")
  .option("--dry-run", "check only")
  .action((opts: { sender: string; project?: string; dryRun?: boolean }) => run(() => handleIncomingMessage(opts.sender, opts)));

program
  .command("cleanup:expired")
  .description("day 7: delete videos (Storage + local unless kept), mark topics expired; stats stay")
  .option("--project <slug>", "one project")
  .option("--dry-run", "list what would expire")
  .action((opts: { project?: string; dryRun?: boolean }) => run(() => cleanupExpired(opts)));

program
  .command("report:data")
  .description("the numbers behind today's daily report (read this before writing observations)")
  .option("--project <slug>", "one project")
  .action((opts: { project?: string }) => run(() => reportData(opts.project)));

program
  .command("report:daily")
  .description("write today's daily report → daily_reports + projects/<slug>/reports/<date>.md")
  .option("--project <slug>", "one project")
  .option("--observations <file>", "text file: one observation per line, appended by Claude")
  .action((opts: { project?: string; observations?: string }) =>
    run(async () => {
      const notes = opts.observations ? (await readFile(opts.observations, "utf8")).split("\n").map((l) => l.replace(/^\s*[-*•]\s*/, "").trim()).filter(Boolean) : [];
      return saveDailyReport({ project: opts.project, claudeNotes: notes });
    }),
  );

/* ---------------------------------------------------------------- Phase 4: alerts + reaping (G5) */

program
  .command("alerts:send")
  .description("notify about failed/partial runs, new questions, missed slots (once each)")
  .option("--dry-run", "print what would be sent, remember nothing")
  .option("--runner-error <text>", "also raise a scheduler problem (used by scripts/run-cycle.sh)")
  .action((opts: { dryRun?: boolean; runnerError?: string }) => run(() => sendAlerts({ dryRun: opts.dryRun, runnerError: opts.runnerError })));

program
  .command("alerts:test")
  .description("send a test notification through every configured channel")
  .action(() => run(() => sendTestAlert()));

program
  .command("watch")
  .description("G1c: listen to Realtime and start an agent cycle the moment there is work (run by launchd, KeepAlive)")
  .option("--once", "evaluate once and exit (prints the work snapshot)")
  .option("--dry-run", "say what would start, start nothing")
  .action(async (opts: { once?: boolean; dryRun?: boolean }) => {
    if (opts.once) return run(() => watch({ once: true, dryRun: opts.dryRun }) as Promise<unknown>);
    await watch({ dryRun: opts.dryRun });
  });

program
  .command("run:due")
  .description("G1b: should this 5-minute tick start a cycle? prints the decision; exit 0 = run, 3 = not yet")
  .option("--kind <kind>", "hourly|daily", "hourly")
  .action(async (opts: { kind: string }) => {
    try {
      const r = await isCycleDue(opts.kind === "daily" ? "daily" : "hourly");
      console.log(JSON.stringify(r));
      process.exit(r.due ? 0 : 3);
    } catch (err) {
      // never block the cycle on a settings lookup failure
      console.log(JSON.stringify({ due: true, reason: "check_failed", error: errorMessage(err) }));
      process.exit(0);
    }
  });

program
  .command("run:reap")
  .description("close run_logs rows stuck in 'running' (default: older than 2 h)")
  .option("--kind <kind>", "only this run kind")
  .option("--max-age <min>", "minutes; 0 = every running row of that kind", "120")
  .option("--reason <text>", "error text stored on the closed rows")
  .action((opts: { kind?: string; maxAge: string; reason?: string }) => run(() => reapRuns({ kind: opts.kind, maxAgeMin: Number(opts.maxAge), reason: opts.reason })));

program.parseAsync(process.argv).catch((err) => {
  log.fail("cli", errorMessage(err));
  process.exitCode = 1;
});

