import { Header, PageTitle } from "@/components/shell/header";
import { Board } from "@/components/board/board";
import { AddButtons } from "@/components/board/add-buttons";
import { getProject, listBoard, listRuns, listThemes } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";
import type { MediaFile } from "@/lib/supabase/types";

export default async function DashboardPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const project = (await getProject(slug))!;
  const sb = await createClient();
  const [topics, themes, runs, { data: media }] = await Promise.all([
    listBoard(project.id),
    listThemes(),
    listRuns(1),
    sb.from("media_files").select("*").eq("project_id", project.id).in("kind", ["image", "clip"]).order("created_at", { ascending: false }).limit(200),
  ]);
  const needsYou = topics.filter((t) => ["script_ready", "needs_discussion", "rendered"].includes(t.status)).length;

  return (
    <>
      <Header crumbs={[project.name, "Dashboard"]} lastRunAt={runs[0]?.started_at ?? null} />
      <main className="flex w-full flex-col gap-4 p-6">
        <PageTitle title="Dashboard" description={needsYou ? `${needsYou} topic${needsYou === 1 ? "" : "s"} need${needsYou === 1 ? "s" : ""} your attention · ${topics.length} on the board` : `${topics.length} topic${topics.length === 1 ? "" : "s"} on the board · nothing waiting for you`}>
          <AddButtons />
        </PageTitle>
        <Board project={project} themes={themes} media={(media ?? []) as MediaFile[]} initial={topics} />
      </main>
    </>
  );
}
