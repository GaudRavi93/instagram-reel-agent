import { Header, PageTitle } from "@/components/shell/header";
import { ReportView } from "@/components/report/report-view";
import { getProject, listDailyReports, listProjectInsights, listRuns } from "@/lib/data";

/** B3 — Report: period KPIs + deltas, daily views chart, latest-snapshot table, daily reports, CSV (SRS 7.3–7.5). */
export default async function ReportPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const project = (await getProject(slug))!;
  const [runs, { posts, snapshots }, reports] = await Promise.all([listRuns(1), listProjectInsights(project.id), listDailyReports(project.id)]);
  return (
    <>
      <Header crumbs={[project.name, "Report"]} lastRunAt={runs[0]?.started_at ?? null} />
      <main className="flex w-full max-w-[1280px] flex-col gap-4 p-6">
        <PageTitle title="Report" description="Snapshots: first 24 h after each Reel, then daily for 7 days — or any time with Refresh now. The daily report is written at 08:30." />
        <ReportView project={project} posts={posts} snapshots={snapshots} reports={reports} slug={slug} />
      </main>
    </>
  );
}
