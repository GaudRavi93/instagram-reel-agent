import { NextResponse } from "next/server";
import { publicOrigin } from "@/lib/utils";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

/** A4 — Supabase Auth lands here after Google sign-in or an email confirmation link: exchange the code for a session. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const origin = publicOrigin(req);
  const code = url.searchParams.get("code");
  const next = url.searchParams.get("next") || "/";
  const safeNext = next.startsWith("/") && !next.startsWith("//") ? next : "/";
  if (!code) return NextResponse.redirect(new URL(`/login?error=${encodeURIComponent(url.searchParams.get("error_description") ?? "missing code")}`, origin));
  const sb = await createClient();
  const { error } = await sb.auth.exchangeCodeForSession(code);
  if (error) return NextResponse.redirect(new URL(`/login?error=${encodeURIComponent(error.message)}`, origin));
  return NextResponse.redirect(new URL(safeNext, origin));
}
