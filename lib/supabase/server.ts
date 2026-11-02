import { cache } from "react";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

/** One client per request (React cache) — layouts and pages share it instead of re-reading cookies. */
export const createClient = cache(async () => {
  const cookieStore = await cookies();
  return createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (cookiesToSet: { name: string; value: string; options?: Record<string, unknown> }[]) => {
        try {
          for (const { name, value, options } of cookiesToSet) cookieStore.set(name, value, options as Parameters<typeof cookieStore.set>[2]);
        } catch {
          // called from a Server Component — middleware refreshes the session instead
        }
      },
    },
  });
});

/**
 * Signed-in user for the current request, once. The middleware already verified the session with the
 * Auth server; here the JWT claims are read locally (no network) and only fall back to getUser() when
 * the project still uses a symmetric JWT secret.
 */
export const currentUser = cache(async (): Promise<{ id: string; email: string | null } | null> => {
  const sb = await createClient();
  const { data } = await sb.auth.getClaims();
  const c = data?.claims;
  if (c?.sub) return { id: c.sub, email: typeof c.email === "string" ? c.email : null };
  const {
    data: { user },
  } = await sb.auth.getUser();
  return user ? { id: user.id, email: user.email ?? null } : null;
});
