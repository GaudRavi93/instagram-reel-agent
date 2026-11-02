import { Header, PageTitle } from "@/components/shell/header";
import { ThemesGallery } from "@/components/themes/gallery";
import { listRuns, listThemesWithUsage } from "@/lib/data";

/** B9 — Reel themes (global): cards, New theme (write / from video), Edit, Duplicate, Delete. */
export default async function ThemesPage() {
  const [themes, runs] = await Promise.all([listThemesWithUsage(), listRuns(1)]);
  return (
    <>
      <Header crumbs={["Reel themes"]} lastRunAt={runs[0]?.started_at ?? null} />
      <main className="flex w-full max-w-[1280px] flex-col gap-4 p-6">
        <PageTitle title="Reel themes" description="Built-in themes are shared; themes you add are yours. A theme is a prompt that tells Claude how a Reel looks and moves, on top of one of four motion templates." />
        <ThemesGallery themes={themes} />
      </main>
    </>
  );
}
