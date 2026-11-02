"use client";

import { createBrowserClient } from "@supabase/ssr";
import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";

let client: SupabaseClient | undefined;

export function createClient(): SupabaseClient {
  if (!client) client = createBrowserClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
  return client;
}

export type LiveStatus = "connecting" | "live" | "reconnecting" | "error";

/**
 * Realtime with the signed-in user's token. postgres_changes go through row-level security, so a channel
 * opened before the session token reaches the realtime socket subscribes fine but never receives a row —
 * which is what made the board look static. This waits for the session, attaches the token (and keeps it
 * fresh on refresh), then subscribes. Returns a cleanup for useEffect.
 */
export function subscribeLive(name: string, setup: (ch: RealtimeChannel) => RealtimeChannel, onStatus?: (s: LiveStatus) => void): () => void {
  const sb = createClient();
  let ch: RealtimeChannel | null = null;
  let alive = true;
  onStatus?.("connecting");
  const { data: sub } = sb.auth.onAuthStateChange((_e, session) => {
    if (session?.access_token) sb.realtime.setAuth(session.access_token);
  });
  (async () => {
    const { data } = await sb.auth.getSession();
    if (!alive) return;
    if (data.session?.access_token) sb.realtime.setAuth(data.session.access_token);
    ch = setup(sb.channel(name)).subscribe((status, err) => {
      if (!alive) return;
      if (status === "SUBSCRIBED") onStatus?.("live");
      else if (status === "CHANNEL_ERROR") {
        onStatus?.("error");
        if (err) console.warn(`[live] ${name}:`, err.message);
      } else if (status === "TIMED_OUT" || status === "CLOSED") onStatus?.("reconnecting");
    });
  })();
  return () => {
    alive = false;
    sub.subscription.unsubscribe();
    if (ch) void sb.removeChannel(ch);
  };
}
