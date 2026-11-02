import { Header, PageTitle } from "@/components/shell/header";
import { SettingsTabs } from "@/components/settings/tabs";
import { getProject, listRuns } from "@/lib/data";

export default async function SettingsLayout({ params, children }: { params: Promise<{ slug: string }>; children: React.ReactNode }) {
  const { slug } = await params;
  const project = (await getProject(slug))!;
  const runs = await listRuns(1);
  return (
    <>
      <Header crumbs={[project.name, "Project settings"]} lastRunAt={runs[0]?.started_at ?? null} />
      <main className="flex w-full max-w-[1100px] flex-col gap-4 p-6">
        <PageTitle title="Project settings" description="Product content, rules for Claude, knowledge, media and automation for this brand." />
        <SettingsTabs slug={slug} />
        {children}
      </main>
    </>
  );
}
