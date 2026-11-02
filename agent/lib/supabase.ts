/**
 * Service-role Supabase client for the agent (never used in the browser).
 * Returns null in --mock mode or when the keys are missing so Phase 0 can run locally.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { env, isMock } from "../config.js";

let client: SupabaseClient | null | undefined;

export function supabase(): SupabaseClient | null {
  if (client !== undefined) return client;
  const e = env();
  if (isMock() || !e.NEXT_PUBLIC_SUPABASE_URL || !e.SUPABASE_SERVICE_ROLE_KEY) {
    client = null;
    return client;
  }
  client = createClient(e.NEXT_PUBLIC_SUPABASE_URL, e.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return client;
}

/** Uploads a local file to a bucket and returns its public URL (reels) or path (uploads). */
export async function uploadFile(
  bucket: "reels" | "uploads",
  objectPath: string,
  data: Buffer,
  contentType: string,
): Promise<{ path: string; publicUrl: string | null }> {
  const sb = supabase();
  if (!sb) throw new Error("Supabase is not configured");
  const { error } = await sb.storage.from(bucket).upload(objectPath, data, { contentType, upsert: true });
  if (error) throw new Error(`storage upload ${bucket}/${objectPath}: ${error.message}`);
  const publicUrl = bucket === "reels" ? sb.storage.from(bucket).getPublicUrl(objectPath).data.publicUrl : null;
  return { path: objectPath, publicUrl };
}
