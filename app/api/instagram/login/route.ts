import { NextResponse } from "next/server";
import { publicOrigin } from "@/lib/utils";
import { randomBytes } from "node:crypto";
import { createClient } from "@/lib/supabase/server";
import { connectConfig, loginUrl } from "@/lib/instagram";

export const runtime = "nodejs";

/** B5a — start the Instagram connect flow for a project: ?project=<id> → Meta login dialog. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const origin = publicOrigin(req);
  const projectId = url.searchParams.get("project");
  if (!projectId) return NextResponse.json({ error: "project required" }, { status: 400 });
  const sb = await createClient();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user) return NextResponse.redirect(new URL("/login", origin));
  const { data: project } = await sb.from("projects").select("id,slug").eq("id", projectId).maybeSingle();
  if (!project) return NextResponse.json({ error: "project not found" }, { status: 404 });

  const cfg = connectConfig();
  if (!cfg.ok) return NextResponse.redirect(new URL(`/p/${project.slug}/settings?ig=error&msg=${encodeURIComponent(`missing in .env: ${cfg.missing.join(", ")}`)}`, origin));

  const nonce = randomBytes(12).toString("hex");
  const state = `${project.id}.${nonce}`;
  const res = NextResponse.redirect(loginUrl(state));
  res.cookies.set("ima_ig_state", state, { httpOnly: true, sameSite: "lax", maxAge: 600, path: "/" });
  return res;
}
