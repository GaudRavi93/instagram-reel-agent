import { KnowledgeBase } from "@/components/settings/knowledge-base";
import { getProject } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";
import type { KnowledgeFile, LearnedInsight } from "@/lib/supabase/types";

export default async function KnowledgePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const project = (await getProject(slug))!;
  const sb = await createClient();
  const [{ data: files }, { data: learned }] = await Promise.all([
    sb.from("knowledge_files").select("id,project_id,name,kind,storage_path,size_bytes,description,use_in_scripts,created_at,extracted_text").eq("project_id", project.id).order("created_at", { ascending: false }),
    sb.from("learned_insights").select("*").eq("project_id", project.id).order("created_at", { ascending: false }),
  ]);
  const list = ((files ?? []) as (KnowledgeFile & { extracted_text: string | null })[]).map(({ extracted_text, ...f }) => ({ ...f, chars: extracted_text?.length ?? 0 }));
  return <KnowledgeBase project={project} files={list} learned={(learned ?? []) as LearnedInsight[]} />;
}
