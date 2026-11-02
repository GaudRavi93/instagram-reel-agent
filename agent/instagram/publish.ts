/**
 * E2 — publish a Reel: create container → poll until FINISHED → media_publish → permalink.
 * Idempotent (R11): the caller stores the container id as soon as it exists and passes it back
 * on retry via `resumeContainerId`, so a crash between "container created" and "published"
 * never creates a second post.
 * --mock returns fake ids without calling Instagram.
 */
import { INSTAGRAM } from "../config.js";
import { isMock } from "../config.js";
import { sleep } from "../lib/clock.js";
import { log } from "../lib/log.js";
import { fetchJson, HttpError, withRetry } from "../lib/retry.js";
import { graphBase } from "./auth.js";

export interface PublishInput {
  igUserId: string;
  accessToken: string;
  /** public URL of the MP4 (Supabase `reels` bucket) */
  videoUrl: string;
  caption: string;
  coverUrl?: string;
  shareToFeed?: boolean;
  /** container id from a previous attempt (idempotent retry) */
  resumeContainerId?: string;
  /** called the moment a container exists so the caller can persist it */
  onContainer?: (containerId: string) => Promise<void> | void;
  dryRun?: boolean;
}

export interface PublishResult {
  containerId: string;
  mediaId: string | null;
  permalink: string | null;
  dryRun: boolean;
}

type ContainerStatus = "EXPIRED" | "ERROR" | "FINISHED" | "IN_PROGRESS" | "PUBLISHED";

export async function publishReel(input: PublishInput): Promise<PublishResult> {
  if (isMock()) {
    const containerId = input.resumeContainerId ?? `mock-container-${Date.now()}`;
    await input.onContainer?.(containerId);
    log.ok("publish", `[mock] container ${containerId}`);
    if (input.dryRun) return { containerId, mediaId: null, permalink: null, dryRun: true };
    const mediaId = `mock-media-${Date.now()}`;
    log.ok("publish", `[mock] published ${mediaId}`);
    return { containerId, mediaId, permalink: `https://www.instagram.com/reel/MOCK${mediaId.slice(-6)}/`, dryRun: false };
  }

  const base = graphBase();
  const token = input.accessToken;

  let containerId = input.resumeContainerId;
  if (containerId) {
    log.step("publish", `resuming container ${containerId}`);
  } else {
    const params = new URLSearchParams({
      media_type: "REELS",
      video_url: input.videoUrl,
      caption: input.caption.slice(0, INSTAGRAM.captionMaxChars),
      share_to_feed: String(input.shareToFeed ?? true),
      access_token: token,
    });
    if (input.coverUrl) params.set("cover_url", input.coverUrl);
    const res = await withRetry(() => fetchJson<{ id: string }>(`${base}/${input.igUserId}/media`, { method: "POST", body: params }), {
      onRetry: (err, a, d) => log.warn("publish", `container retry ${a} in ${d / 1000}s: ${(err as Error).message}`),
    });
    containerId = res.id;
    log.ok("publish", `container ${containerId}`);
  }
  await input.onContainer?.(containerId);

  const status = await waitForContainer(containerId, token);
  if (status === "PUBLISHED") {
    // a previous attempt already published it — find the media id instead of publishing twice
    log.warn("publish", "container already PUBLISHED on a previous attempt; looking up media");
    const media = await findMediaByContainer(input.igUserId, token, containerId);
    return { containerId, mediaId: media?.id ?? null, permalink: media?.permalink ?? null, dryRun: false };
  }
  if (status !== "FINISHED") throw new Error(`container ${containerId} ended in status ${status}`);

  if (input.dryRun) {
    log.ok("publish", "dry-run: container FINISHED, media_publish skipped");
    return { containerId, mediaId: null, permalink: null, dryRun: true };
  }

  const pub = await withRetry(
    () =>
      fetchJson<{ id: string }>(`${base}/${input.igUserId}/media_publish`, {
        method: "POST",
        body: new URLSearchParams({ creation_id: containerId!, access_token: token }),
      }),
    { attempts: 2 }, // never hammer media_publish: a 5xx here may still have published
  );
  log.ok("publish", `published media ${pub.id}`);

  const permalink = await getPermalink(pub.id, token).catch(() => null);
  return { containerId, mediaId: pub.id, permalink, dryRun: false };
}

export async function waitForContainer(containerId: string, token: string): Promise<ContainerStatus> {
  const started = Date.now();
  let delay: number = INSTAGRAM.containerPollMs;
  for (;;) {
    const u = new URL(`${graphBase()}/${containerId}`);
    u.searchParams.set("fields", "status_code,status");
    u.searchParams.set("access_token", token);
    const res = await withRetry(() => fetchJson<{ status_code: ContainerStatus; status?: string }>(u.toString()));
    log.step("publish", `container ${containerId}: ${res.status_code}`);
    if (res.status_code !== "IN_PROGRESS") return res.status_code;
    if (Date.now() - started > INSTAGRAM.containerPollMaxMs) throw new Error(`container ${containerId} still IN_PROGRESS after ${INSTAGRAM.containerPollMaxMs / 60000} min`);
    await sleep(delay);
    delay = Math.min(delay * 1.5, 30_000);
  }
}

export async function getPermalink(mediaId: string, token: string): Promise<string | null> {
  const u = new URL(`${graphBase()}/${mediaId}`);
  u.searchParams.set("fields", "id,permalink");
  u.searchParams.set("access_token", token);
  const res = await withRetry(() => fetchJson<{ id: string; permalink?: string }>(u.toString()));
  return res.permalink ?? null;
}

/** Recent media carries no container id, so match the newest Reel published in the last hour. */
async function findMediaByContainer(igUserId: string, token: string, _containerId: string): Promise<{ id: string; permalink: string | null } | null> {
  const u = new URL(`${graphBase()}/${igUserId}/media`);
  u.searchParams.set("fields", "id,permalink,media_product_type,timestamp");
  u.searchParams.set("limit", "5");
  u.searchParams.set("access_token", token);
  try {
    const res = await fetchJson<{ data: { id: string; permalink?: string; media_product_type?: string; timestamp: string }[] }>(u.toString());
    const recent = res.data.find((m) => m.media_product_type === "REELS" && Date.now() - new Date(m.timestamp).getTime() < 3_600_000);
    return recent ? { id: recent.id, permalink: recent.permalink ?? null } : null;
  } catch (err) {
    if (err instanceof HttpError) return null;
    throw err;
  }
}
