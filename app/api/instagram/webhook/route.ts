import { execFile } from "node:child_process";
import { createHmac, timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { NextResponse, after } from "next/server";

export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * E9 — Meta webhook receiver for Instagram comments + messages.
 *   GET  : subscription handshake (hub.verify_token must equal IG_WEBHOOK_VERIFY_TOKEN).
 *   POST : verify X-Hub-Signature-256 with the app secret, store the delivery in `webhook_events`, answer 200 at
 *          once, then hand the event to the agent (`ima webhook:handle --event <id>`) after the response.
 * The route never talks to Instagram itself; the agent CLI does, with the stored (encrypted) token.
 */

const env = (k: string) => {
  const v = process.env[k];
  return v && v.trim() ? v.trim() : undefined;
};
const appSecret = () => env("IG_APP_SECRET") ?? env("FB_APP_SECRET");

function service() {
  const url = env("NEXT_PUBLIC_SUPABASE_URL");
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false } });
}

export async function GET(req: Request) {
  const u = new URL(req.url);
  const mode = u.searchParams.get("hub.mode");
  const token = u.searchParams.get("hub.verify_token");
  const challenge = u.searchParams.get("hub.challenge");
  const expected = env("IG_WEBHOOK_VERIFY_TOKEN");
  if (mode === "subscribe" && expected && token === expected && challenge) return new Response(challenge, { status: 200, headers: { "content-type": "text/plain" } });
  return NextResponse.json({ error: expected ? "verify token mismatch" : "IG_WEBHOOK_VERIFY_TOKEN is not set in .env" }, { status: 403 });
}

export async function POST(req: Request) {
  const raw = await req.text();
  const secret = appSecret();
  if (!secret) return NextResponse.json({ error: "app secret missing" }, { status: 500 });
  const sig = req.headers.get("x-hub-signature-256");
  if (!sig?.startsWith("sha256=")) return NextResponse.json({ error: "missing signature" }, { status: 401 });
  const expected = createHmac("sha256", secret).update(raw, "utf8").digest("hex");
  const got = sig.slice(7);
  if (got.length !== expected.length || !timingSafeEqual(Buffer.from(got, "hex"), Buffer.from(expected, "hex"))) return NextResponse.json({ error: "bad signature" }, { status: 401 });

  let payload: { object?: string; entry?: { id?: string; changes?: { field?: string }[]; messaging?: unknown[] }[] };
  try {
    payload = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "not json" }, { status: 400 });
  }
  const entry = payload.entry?.[0];
  const field = entry?.changes?.[0]?.field ?? (entry?.messaging?.length ? "messages" : null);

  const sb = service();
  if (!sb) return NextResponse.json({ error: "Supabase service key missing" }, { status: 500 });
  const { data, error } = await sb.from("webhook_events").insert({ object: payload.object ?? null, field, entry_id: entry?.id ?? null, payload }).select("id").single();
  if (error) {
    console.error("[webhook] store failed:", error.message);
    return NextResponse.json({ error: "store failed" }, { status: 500 });
  }

  // Meta wants a fast 200; the agent handles the event after the response is sent
  after(() => handoff(data.id as number));
  return NextResponse.json({ ok: true, event: data.id });
}

function handoff(id: number): Promise<void> {
  return new Promise((resolve) => {
    const child = execFile("npm", ["run", "ima", "--silent", "--", "webhook:handle", "--event", String(id)], { cwd: process.cwd(), timeout: 120_000 }, (err, stdout, stderr) => {
      if (err) console.error(`[webhook] event ${id} handler failed:`, err.message, stderr?.slice(-400));
      else console.log(`[webhook] event ${id} handled`, stdout?.trim().split("\n").slice(-1)[0] ?? "");
      resolve();
    });
    child.on("error", () => resolve());
  });
}
