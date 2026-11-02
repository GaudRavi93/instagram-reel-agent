import Link from "next/link";
import { Header, PageTitle } from "@/components/shell/header";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle, Stat } from "@/components/ui/card";
import { Dot, Tag } from "@/components/ui/table";
import { cardMeta, columnFor, fmtWhen } from "@/components/board/columns";
import { countOpenRequests, getCycleInterval, getProject, listBoard, listProjectInsights, listRuns } from "@/lib/data";
import { BarChart } from "@/components/report/bar-chart";
import { dailySeries, fmtNum } from "@/lib/analytics";

/** B1 — Overview (Phase 1 version: live KPIs, review list, upcoming posts, recent runs; chart lands with analytics in Phase 6). */
export default async function OverviewPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const project = (await getProject(slug))!;
  const [topics, runs, queued, insights, interval] = await Promise.all([listBoard(project.id), listRuns(6), countOpenRequests(), listProjectInsights(project.id), getCycleInterval()]);
  const viewsSeries = dailySeries(insights.snapshots, 7, project.timezone || "Asia/Kolkata", "views");
  const reachSeries = dailySeries(insights.snapshots, 7, project.timezone || "Asia/Kolkata", "reach");
  const views7 = viewsSeries.reduce((a, d) => a + d.value, 0);
  const reach7 = reachSeries.reduce((a, d) => a + d.value, 0);
  const by = (s: string[]) => topics.filter((t) => s.includes(t.status));
  const review = by(["script_ready", "needs_discussion", "rendered"]);
  const upcoming = by(["scheduled", "publishing"]).sort((a, b) => (a.publish_at ?? "").localeCompare(b.publish_at ?? ""));
  const weekAgo = Date.now() - 7 * 86_400_000;
  const publishedWeek = by(["published", "expired"]).filter((t) => t.published_at && new Date(t.published_at).getTime() > weekAgo).length;
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const lastRun = runs[0];
  const nextTick = nextCycle(runs, interval);
  const kindLabel = (k: string) => (k === "hourly" ? "cycle" : k);
  const dayAgo = Date.now() - 86_400_000;
  // G5 — everything that deserves attention right now (same sources as the macOS / push alerts)
  const attention: { tone: "red" | "orange" | "purple"; text: string; href: string }[] = [
    ...runs.filter((r) => (r.status === "failed" || r.status === "partial") && new Date(r.started_at).getTime() > dayAgo).map((r) => ({ tone: r.status === "failed" ? ("red" as const) : ("orange" as const), text: `${kindLabel(r.kind)} run ${new Date(r.started_at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })} ${r.status}${r.error ? ` — ${r.error}` : Array.isArray(r.summary.errors) && r.summary.errors.length ? ` — ${String(r.summary.errors[0])}` : ""}`, href: "/logs" })),
    ...by(["needs_discussion"]).map((t) => ({ tone: "purple" as const, text: `Claude has a question about "${t.title}"`, href: `/p/${slug}/dashboard` })),
    ...by(["rendered"]).filter((t) => t.status_reason === "missed_slot").map((t) => ({ tone: "orange" as const, text: `"${t.title}" missed its publish slot — pick a new time`, href: `/p/${slug}/dashboard` })),
  ];
  const isNew = topics.length === 0;
  const checklist = [
    { done: !!project.rules, label: "Write the project rules", href: `/p/${slug}/settings/rules` },
    { done: !!project.default_cta && !!project.website_url, label: "Add CTA link and default CTA line", href: `/p/${slug}/settings` },
    { done: !!project.voice_id, label: "Pick an ElevenLabs voice", href: `/p/${slug}/settings` },
    { done: !!project.ig_user_id, label: "Connect Instagram", href: `/p/${slug}/settings` },
    { done: topics.length > 0, label: "Add your first topics", href: `/p/${slug}/dashboard` },
  ];

  return (
    <>
      <Header crumbs={[project.name, "Overview"]} lastRunAt={lastRun?.started_at ?? null} />
      <main className="flex w-full max-w-[1280px] flex-col gap-4 p-6">
        <PageTitle title={`${greeting}.`} description={lastRun ? `Last run ${new Date(lastRun.started_at).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit" })} · ${lastRun.status} · next cycle by ${nextTick}` : "The agent has not run yet — on the Mac run `npm run schedule -- install` to start the scheduler (watcher + 5-min tick)."}>
          <Button asChild variant="primary">
            <Link href={`/p/${slug}/dashboard`}>Open dashboard</Link>
          </Button>
        </PageTitle>

        {isNew ? (
          <Card>
            <CardHeader>
              <CardTitle>Set up {project.name}</CardTitle>
              <span className="text-xs text-muted">{checklist.filter((c) => c.done).length} of {checklist.length} done</span>
            </CardHeader>
            <CardBody className="flex flex-col gap-2">
              {checklist.map((c) => (
                <Link key={c.label} href={c.href} className="flex items-center gap-3 rounded-md px-2 py-2 text-ink hover:bg-black/[0.03]">
                  <span className={`flex h-5 w-5 items-center justify-center rounded-full border text-[11px] ${c.done ? "border-success bg-success text-white" : "border-line-strong text-faint"}`}>{c.done ? "✓" : ""}</span>
                  <span className={c.done ? "text-muted line-through" : ""}>{c.label}</span>
                </Link>
              ))}
            </CardBody>
          </Card>
        ) : null}

        {attention.length ? (
          <Card>
            <CardHeader>
              <CardTitle>Needs attention</CardTitle>
              <span className="text-xs text-muted">{attention.length} item{attention.length === 1 ? "" : "s"} · also sent as notifications</span>
            </CardHeader>
            <CardBody className="flex flex-col divide-y divide-line p-0">
              {attention.slice(0, 6).map((a, i) => (
                <Link key={i} href={a.href} className="flex items-center gap-3 px-6 py-3 text-ink hover:bg-black/[0.02]">
                  <Dot color={{ red: "#ff4d4f", orange: "#faad14", purple: "#722ed1" }[a.tone]} />
                  <span className="min-w-0 flex-1 truncate">{a.text}</span>
                  <span className="text-xs text-muted">Open</span>
                </Link>
              ))}
            </CardBody>
          </Card>
        ) : null}

        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <Stat label="Topics in queue" value={by(["pending", "approved"]).length} sub={`${by(["pending"]).length} pending · ${by(["approved"]).length} approved`} />
          <Stat label="Awaiting your review" value={review.length} sub={`${by(["script_ready"]).length} scripts · ${by(["needs_discussion"]).length} questions · ${by(["rendered"]).length} reels`} tone={review.length ? "danger" : undefined} />
          <Stat label="Reels ready" value={by(["rendered", "scheduled"]).length} sub={`${upcoming.length} scheduled`} />
          <Stat label="Published this week" value={publishedWeek} sub={`${by(["published"]).length} in the 7-day window`} tone={publishedWeek ? "success" : undefined} />
        </div>

        {insights.snapshots.length ? (
          <Card>
            <CardHeader>
              <CardTitle>Views · last 7 days</CardTitle>
              <Link href={`/p/${slug}/report`} className="text-xs">
                Report
              </Link>
            </CardHeader>
            <CardBody>
              <BarChart data={viewsSeries} height={140} label="views" />
              <div className="mt-2 text-xs text-muted">{fmtNum(views7)} views · {fmtNum(reach7)} reach in the last 7 days across {insights.posts.length} Reel{insights.posts.length === 1 ? "" : "s"}</div>
            </CardBody>
          </Card>
        ) : null}

        <div className="grid gap-4 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Needs your review</CardTitle>
              <Link href={`/p/${slug}/dashboard`} className="text-xs">
                Open board
              </Link>
            </CardHeader>
            <CardBody className="flex flex-col divide-y divide-line p-0">
              {review.length === 0 ? <p className="px-6 py-6 text-muted">Nothing waiting for you.</p> : null}
              {review.slice(0, 6).map((t) => {
                const col = columnFor(t.status);
                const m = cardMeta(t);
                return (
                  <Link key={t.id} href={`/p/${slug}/dashboard`} className="flex items-center gap-3 px-6 py-3 text-ink hover:bg-black/[0.02]">
                    <Dot color={col.dot} />
                    <span className="min-w-0 flex-1 truncate font-medium">{t.title}</span>
                    <span className="shrink-0 whitespace-nowrap text-xs text-muted">{m.meta}</span>
                    <Tag tone={col.tone}>{col.name}</Tag>
                  </Link>
                );
              })}
            </CardBody>
          </Card>

          <div className="flex flex-col gap-4">
            <Card>
              <CardHeader>
                <CardTitle>Automation</CardTitle>
                <Link href={`/p/${slug}/settings`} className="text-xs">
                  Settings
                </Link>
              </CardHeader>
              <CardBody className="flex flex-col gap-2 text-sm">
                <Row k="Scheduler" v={lastRun ? `instant via watcher · sweep every ${interval === 60 ? "hour" : `${interval} min`} · last ${new Date(lastRun.started_at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : "Not installed"} />
                <Row k="Next cycle" v={`by ${nextTick}${queued ? ` · ${queued} queued` : ""}`} />
                <Row k="Approval" v={project.approval_mode === "auto" ? "Auto-accept" : "Manual review"} />
                <Row k="Auto-upload" v={project.auto_upload ? "On" : "Off"} />
                <Row k="Default slot" v={`${(project.posting_times ?? []).join(", ") || "18:00"} ${project.timezone === "Asia/Kolkata" ? "IST" : project.timezone}`} />
                <Row k="Max posts / day" v={String(project.max_posts_per_day)} />
                <Row k="Per run" v={`${project.scripts_per_run} scripts · ${project.renders_per_run} render`} />
                <Row k="Instagram" v={project.ig_username ? `@${project.ig_username}` : "Not connected"} />
              </CardBody>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Upcoming posts</CardTitle>
              </CardHeader>
              <CardBody className="flex flex-col gap-2 text-sm">
                {upcoming.length === 0 ? <span className="text-muted">Nothing scheduled.</span> : null}
                {upcoming.slice(0, 5).map((t) => (
                  <div key={t.id} className="flex items-center justify-between gap-3">
                    <span className="truncate">{t.title}</span>
                    <span className="shrink-0 text-xs text-muted">{fmtWhen(t.publish_at, "")}</span>
                  </div>
                ))}
              </CardBody>
            </Card>
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Recent runs</CardTitle>
            <Link href="/logs" className="text-xs">
              All logs
            </Link>
          </CardHeader>
          <CardBody className="flex flex-col divide-y divide-line p-0">
            {runs.length === 0 ? <p className="px-6 py-6 text-muted">No runs yet.</p> : null}
            {runs.map((r) => (
              <div key={r.id} className="flex items-center gap-3 px-6 py-3 text-sm">
                <Dot color={{ success: "#52c41a", partial: "#faad14", failed: "#ff4d4f", skipped: "#bfbfbf", running: "#1677ff" }[r.status]} />
                <span className="w-32 text-muted">{new Date(r.started_at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
                <Tag tone={r.kind === "daily" ? "purple" : r.kind === "manual" ? "gray" : "blue"}>{kindLabel(r.kind)}</Tag>
                <span className="min-w-0 flex-1 truncate">{summarize(r.summary)}</span>
                <span className="capitalize text-muted">{r.status}</span>
              </div>
            ))}
          </CardBody>
        </Card>
      </main>
    </>
  );
}

/** Latest the next cycle can start: last cycle + interval, rounded up to the 5-minute tick (the watcher usually starts it sooner). */
function nextCycle(runs: { kind: string; status: string; started_at: string }[], intervalMin: number): string {
  const last = runs.find((r) => r.kind === "hourly" && r.status !== "skipped");
  const earliest = last ? new Date(last.started_at).getTime() + intervalMin * 60_000 : Date.now();
  const d = new Date(Math.max(earliest, Date.now()));
  d.setMinutes(Math.ceil(d.getMinutes() / 5) * 5, 0, 0);
  return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-muted">{k}</span>
      <span className="truncate font-medium">{v}</span>
    </div>
  );
}

function summarize(s: Record<string, unknown>): string {
  const parts: string[] = [];
  const n = (k: string, label: string) => {
    const v = Number(s[k] ?? 0);
    if (v) parts.push(`${v} ${label}`);
  };
  n("scripts_written", "scripts");
  n("reels_rendered", "rendered");
  n("posts_published", "published");
  n("insights_fetched", "insights");
  n("videos_deleted", "expired");
  const errors = Array.isArray(s.errors) ? s.errors.length : 0;
  if (errors) parts.push(`${errors} error${errors === 1 ? "" : "s"}`);
  return parts.join(" · ") || "Nothing to do";
}
