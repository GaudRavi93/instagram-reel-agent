import { Header, PageTitle } from "@/components/shell/header";
import { Stat } from "@/components/ui/card";
import { RunsTable } from "@/components/logs/runs-table";
import { RunNowButton } from "@/components/logs/run-now";
import { CycleIntervalSelect } from "@/components/logs/cycle-interval";
import { redirect } from "next/navigation";
import { countOpenRequests, getCycleInterval, isAdmin, listRuns } from "@/lib/data";

export default async function LogsPage() {
  if (!(await isAdmin())) redirect("/");
  const [runs, queued, interval] = await Promise.all([listRuns(100), countOpenRequests(), getCycleInterval()]);
  const today = new Date().toDateString();
  const todayRuns = runs.filter((r) => new Date(r.started_at).toDateString() === today);
  const withErrors = todayRuns.filter((r) => r.status === "failed" || r.status === "partial");
  const durations = todayRuns.filter((r) => r.ended_at).map((r) => (new Date(r.ended_at!).getTime() - new Date(r.started_at).getTime()) / 1000);
  const avg = durations.length ? durations.reduce((a, b) => a + b, 0) / durations.length : 0;
  // G1b — the launchd job ticks every 5 min and starts a cycle once `interval` has elapsed since the last one
  const lastCycle = runs.find((r) => r.kind === "hourly" && r.status !== "skipped");
  const earliest = lastCycle ? new Date(new Date(lastCycle.started_at).getTime() + interval * 60_000) : new Date();
  const next = new Date(Math.max(earliest.getTime(), Date.now()));
  next.setMinutes(Math.ceil(next.getMinutes() / 5) * 5, 0, 0); // the tick after it is due

  return (
    <>
      <Header crumbs={["Logs"]} lastRunAt={runs[0]?.started_at ?? null} />
      <main className="flex w-full max-w-[1280px] flex-col gap-4 p-6">
        <PageTitle title="Logs" description="Every agent cycle, daily and manual run: what it did, how long it took and what went wrong.">
          <CycleIntervalSelect value={interval} />
          <RunNowButton queued={queued} />
        </PageTitle>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <Stat label="Runs today" value={todayRuns.length} sub={`${todayRuns.filter((r) => r.kind === "hourly").length} cycles · ${todayRuns.filter((r) => r.kind === "daily").length} daily`} />
          <Stat label="With errors" value={withErrors.length} sub={withErrors[0] ? `Last at ${new Date(withErrors[0].started_at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : "None today"} tone={withErrors.length ? "danger" : undefined} />
          <Stat label="Avg duration" value={avg ? fmtDur(avg) : "—"} sub="Limit 30 min per run" />
          <Stat label="Next run" value={next.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })} sub={queued ? `Within 5 min · ${queued} request${queued === 1 ? "" : "s"} queued` : `Every ${interval === 60 ? "hour" : `${interval} min`} · tick every 5 min`} />
        </div>
        <RunsTable runs={runs} />
      </main>
    </>
  );
}

function fmtDur(s: number): string {
  if (s < 60) return `${Math.round(s)} s`;
  const m = Math.floor(s / 60);
  return `${m} m ${String(Math.round(s % 60)).padStart(2, "0")} s`;
}
