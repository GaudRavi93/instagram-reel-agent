import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

/** A4 — refreshes the Supabase session cookie and guards every page except /login. */
export async function middleware(request: NextRequest) {
  let response = NextResponse.next({ request });
  const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (cookiesToSet: { name: string; value: string; options?: Record<string, unknown> }[]) => {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options as Parameters<typeof response.cookies.set>[2]);
      },
    },
  });

  // getClaims() verifies the JWT against the project's public keys (cached) — no Auth round-trip per page
  const { data: claims } = await supabase.auth.getClaims();
  const user = claims?.claims?.sub ? claims.claims : null;
  const { pathname } = request.nextUrl;
  const isPublic = pathname.startsWith("/login") || pathname.startsWith("/auth/callback") || pathname.startsWith("/api/instagram/callback") || pathname.startsWith("/api/instagram/webhook") || pathname === "/privacy"; // webhook: Meta calls it, signature-checked in the route

  if (!user && !isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("next", pathname);
    return NextResponse.redirect(url);
  }
  // A4 — allowlist: only operators named in OPERATOR_EMAILS may use the dashboard (sign-up / Google are open)
  if (user && !pathname.startsWith("/not-invited") && !isAllowed(typeof user.email === "string" ? user.email : null)) {
    const url = request.nextUrl.clone();
    url.pathname = "/not-invited";
    url.search = "";
    return NextResponse.redirect(url);
  }
  if (user && pathname.startsWith("/login")) {
    const url = request.nextUrl.clone();
    url.pathname = "/";
    url.search = "";
    return NextResponse.redirect(url);
  }
  return response;
}

/** Comma-separated OPERATOR_EMAILS in .env; unset = everyone who can sign in (single-operator setups). */
function isAllowed(email: string | null): boolean {
  const raw = process.env.OPERATOR_EMAILS;
  if (!raw || !raw.trim()) return true;
  if (!email) return false;
  const list = raw.split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  return list.includes(email.toLowerCase());
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|mp4)$).*)"],
};
