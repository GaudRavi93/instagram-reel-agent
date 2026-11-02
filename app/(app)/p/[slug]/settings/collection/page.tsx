import { CollectionGrid, type CollectionItem } from "@/components/settings/collection-grid";
import { getProject } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";
import type { MediaFile } from "@/lib/supabase/types";

/** B8 — Collection: every uploaded image / clip / reference video for the project, with "used in" and storage usage. */
export default async function CollectionPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const project = (await getProject(slug))!;
  const sb = await createClient();
  const [{ data: files }, { data: links }] = await Promise.all([
    sb.from("media_files").select("*").eq("project_id", project.id).order("created_at", { ascending: false }),
    sb.from("topic_media").select("media_id, topics(id,title)").eq("topics.project_id", project.id),
  ]);
  const usedIn = new Map<string, { id: string; title: string }[]>();
  for (const l of links ?? []) {
    const t = l.topics as unknown as { id: string; title: string } | null;
    if (!t) continue;
    usedIn.set(l.media_id, [...(usedIn.get(l.media_id) ?? []), t]);
  }
  // reference videos attached directly to topics
  const { data: refs } = await sb.from("topics").select("id,title,reference_media_id").eq("project_id", project.id).not("reference_media_id", "is", null);
  for (const r of refs ?? []) usedIn.set(r.reference_media_id, [...(usedIn.get(r.reference_media_id) ?? []), { id: r.id, title: r.title }]);

  const paths = ((files ?? []) as MediaFile[]).filter((f) => f.storage_path && f.kind !== "clip").map((f) => f.storage_path!);
  const { data: signed } = paths.length ? await sb.storage.from("uploads").createSignedUrls(paths, 3600) : { data: [] };
  const urlByPath = new Map((signed ?? []).filter((s) => s.signedUrl).map((s) => [s.path, s.signedUrl]));

  const items: CollectionItem[] = ((files ?? []) as MediaFile[]).map((f) => ({ ...f, thumb: f.storage_path ? (urlByPath.get(f.storage_path) ?? null) : null, used_in: usedIn.get(f.id) ?? [] }));
  return <CollectionGrid project={project} items={items} />;
}
