import { NextResponse } from "next/server";
import { publicOrigin } from "@/lib/utils";
import { createClient } from "@/lib/supabase/server";
import { completeLogin, encryptToken } from "@/lib/instagram";

export const runtime = "nodejs";
export const maxDuration = 60;

/** E1 — Meta redirects here with ?code=&state=; exchange, resolve the IG account, store the token encrypted. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const origin = publicOrigin(req);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state") ?? "";
  const denied = url.searchParams.get("error_description") ?? url.searchParams.get("error");
  const cookie = req.headers.get("cookie") ?? "";
  const stored = /(?:^|;\s*)ima_ig_state=([^;]+)/.exec(cookie)?.[1];
  const projectId = state.split(".")[0];

  const sb = await createClient();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user) return NextResponse.redirect(new URL(`/login?next=${encodeURIComponent(url.pathname + url.search)}`, origin));
  const { data: project } = projectId ? await sb.from("projects").select("id,slug").eq("id", projectId).maybeSingle() : { data: null };
  const back = (q: string) => {
    const res = NextResponse.redirect(new URL(`/p/${project?.slug ?? ""}/settings?${q}`, origin));
    res.cookies.set("ima_ig_state", "", { maxAge: 0, path: "/" });
    return res;
  };
  if (!project) return NextResponse.json({ error: "unknown project in state" }, { status: 400 });
  if (denied) return back(`ig=error&msg=${encodeURIComponent(denied)}`);
  if (!code) return back(`ig=error&msg=${encodeURIComponent("no code in the redirect")}`);
  if (!stored || stored !== state) return back(`ig=error&msg=${encodeURIComponent("login state mismatch — start again from Settings")}`);

  try {
    const c = await completeLogin(code);
    const { error } = await sb
      .from("projects")
      .update({ ig_user_id: c.igUserId, ig_username: c.username, ig_token_ciphertext: encryptToken(c.accessToken), ig_token_expires_at: c.expiresAt.toISOString(), ig_connected_at: new Date().toISOString() })
      .eq("id", project.id);
    if (error) throw new Error(error.message);
    return back(`ig=connected&user=${encodeURIComponent(c.username)}`);
  } catch (err) {
    return back(`ig=error&msg=${encodeURIComponent((err as Error).message.slice(0, 300))}`);
  }
}
