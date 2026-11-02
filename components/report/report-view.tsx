"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { subscribeLive, type LiveStatus } from "@/lib/supabase/client";
import { LiveDot } from "@/components/ui/live-dot";
import Link from "next/link";
import { Download, RefreshCw, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/form";
import { Empty, Table, Tag, Td, Th } from "@/components/ui/table";
import { BarChart } from "@/components/report/bar-chart";
import { Markdown } from "@/components/report/markdown";
import { addLearnedFromReport, refreshInsightsNow } from "@/lib/actions";
import { dailySeries, delta, fmtNum, latestByTopic, periodTotals, toCsv, windowDay, type Metric } from "@/lib/analytics";
import type { DailyReport, PostInsight, Project, Topic } from "@/lib/supabase/types";

type Period = 7 | 30;

/** B3 — Report: period KPIs with deltas, daily views chart, latest-snapshot table, daily reports, CSV. */
export function ReportView({ project, posts, snapshots, reports, slug }: { project: Project; posts: Topic[]; snapshots: PostInsight[]; reports: DailyReport[]; slug: string }) {
  const router = useRouter();
  const [period, setPeriod] = useState<Period>(7);
  const [refreshing, setRefreshing] = useState(false);
  const [live, setLive] = useState<LiveStatus>("connecting");
  // live: a new snapshot (daily run, cycle, or Refresh now) re-renders the page with the fresh numbers
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null;
    const stop = subscribeLive(
      `insights-${project.id}`,
      (ch) =>
        ch.on("postgres_changes", { event: "INSERT", schema: "public", table: "post_insights" }, () => {
          if (t) clearTimeout(t);
          t = setTimeout(() => router.refresh(), 600);
        }),
      setLive,
    );
    return () => {
      stop();
      if (t) clearTimeout(t);
    };
  }, [project.id, router]);
  const refreshNow = async () => {
    setRefreshing(true);
    const r = await refreshInsightsNow(project.id);
    setRefreshing(false);
    if (!r.ok) return void toast.error(r.error);
    const d = r.data!;
    if (d.errors.length) toast.warning(`${d.refreshed} Reel${d.refreshed === 1 ? "" : "s"} refreshed · ${d.errors.length} failed: ${d.errors[0]}`);
    else toast.success(d.refreshed ? `${d.refreshed} Reel${d.refreshed === 1 ? "" : "s"} refreshed from Instagram` : "No Reels in the 7-day window");
    router.refresh();
  };
  const [metric, setMetric] = useState<Metric>("views");
  const [reportIdx, setReportIdx] = useState(0);
  const [added, setAdded] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const tz = project.timezone || "Asia/Kolkata";

  const latest = useMemo(() => latestByTopic(snapshots), [snapshots]);
  const now = new Date();
  const from = new Date(now.getTime() - period * 86_400_000);
  const prevFrom = new Date(from.getTime() - period * 86_400_000);
  const cur = periodTotals(posts, latest, from, now);
  const prev = periodTotals(posts, latest, prevFrom, from);
  const series = useMemo(() => dailySeries(snapshots, period === 7 ? 14 : 30, tz, metric), [snapshots, period, tz, metric]);

  const rows = posts.map((p) => {
    const s = latest.get(p.id);
    const day = windowDay(p.published_at!);
    return { p, s, day };
  });

  function exportCsv() {
    const csv = toCsv(
      rows.map(({ p, s, day }) => ({
        title: p.title,
        published_at: p.published_at,
        status: p.status,
        window_day: Math.min(day, 7),
        captured_at: s?.captured_at ?? null,
        views: s?.views ?? null,
        reach: s?.reach ?? null,
        likes: s?.likes ?? null,
        comments: s?.comments ?? null,
        shares: s?.shares ?? null,
        saves: s?.saves ?? null,
        avg_watch_time_s: s?.avg_watch_time_s ?? null,
        permalink: p.permalink,
      })),
    );
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = `${slug}-reels-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
  }

  if (!posts.length) {
    return (
      <Empty title="No published Reels yet" action={<Button asChild variant="primary"><Link href={`/p/${slug}/dashboard`}>Open the board</Link></Button>}>
        Insights are fetched 24 h after a Reel is published and refreshed daily for 7 days. The daily report is written at 08:30.
      </Empty>
    );
  }

  const kpi = (label: string, key: keyof typeof cur) => {
    const d = delta(cur[key], prev[key]);
    return (
      <div key={label} className="rounded-card border border-line bg-card px-4 py-3">
        <div className="text-xs text-muted">{label}</div>
        <div className="mt-1 text-xl font-semibold">{fmtNum(cur[key])}</div>
        <div className={`text-xs ${d.pct === null ? "text-faint" : d.up ? "text-success" : "text-danger-text"}`}>{d.pct === null ? "no previous period" : `${d.up ? "▲" : "▼"} ${Math.abs(d.pct)}% vs previous ${period} d`}</div>
      </div>
    );
  };

  const report = reports[reportIdx];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Tabs value={String(period)} onValueChange={(v) => setPeriod(Number(v) as Period)}>
          <TabsList>
            <TabsTrigger value="7">Last 7 days</TabsTrigger>
            <TabsTrigger value="30">Last 30 days</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="flex flex-wrap items-center gap-2">
          <LiveDot status={live} label="Live" />
          <Button onClick={refreshNow} disabled={refreshing} title="Fetch today's numbers from Instagram for every Reel in its 7-day window and store them as a snapshot">
            <RefreshCw size={14} className={refreshing ? "animate-spin" : undefined} /> {refreshing ? "Refreshing…" : "Refresh now"}
          </Button>
          <Button onClick={exportCsv}>
            <Download size={14} /> Export CSV
          </Button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {kpi("Reels published", "posts")}
        {kpi("Views", "views")}
        {kpi("Reach", "reach")}
        {kpi("Likes", "likes")}
        {kpi("Comments", "comments")}
        {kpi("Shares", "shares")}
        {kpi("Saves", "saves")}
        <div className="rounded-card border border-line bg-card px-4 py-3">
          <div className="text-xs text-muted">Avg views / Reel</div>
          <div className="mt-1 text-xl font-semibold">{fmtNum(cur.posts ? Math.round(cur.views / cur.posts) : 0)}</div>
          <div className="text-xs text-faint">latest snapshot per Reel</div>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>New {metric} per day</CardTitle>
          <Tabs value={metric} onValueChange={(v) => setMetric(v as Metric)}>
            <TabsList>
              {(["views", "reach", "likes", "saves"] as Metric[]).map((m) => (
                <TabsTrigger key={m} value={m} className="capitalize">
                  {m}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </CardHeader>
        <CardBody>
          <BarChart data={series} label={metric} />
          <p className="mt-2 text-xs text-muted">Increase between daily snapshots, summed over every Reel in its 7-day window. Days without a snapshot show 0.</p>
        </CardBody>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Latest snapshot per Reel</CardTitle>
          <span className="text-xs text-muted">{rows.length} Reels · window day x of 7</span>
        </CardHeader>
        <CardBody className="overflow-x-auto p-0">
          <Table>
            <thead>
              <tr>
                <Th>Reel</Th>
                <Th>Published</Th>
                <Th>Day</Th>
                <Th>Status</Th>
                <Th className="text-right">Views</Th>
                <Th className="text-right">Reach</Th>
                <Th className="text-right">Likes</Th>
                <Th className="text-right">Comments</Th>
                <Th className="text-right">Shares</Th>
                <Th className="text-right">Saves</Th>
                <Th className="text-right">Avg watch</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ p, s, day }) => (
                <tr key={p.id}>
                  <Td className="max-w-[280px]">
                    <div className="truncate font-medium" title={p.title}>
                      {p.permalink ? (
                        <a href={p.permalink} target="_blank" rel="noreferrer">
                          {p.title}
                        </a>
                      ) : (
                        p.title
                      )}
                    </div>
                  </Td>
                  <Td className="whitespace-nowrap text-muted">{new Date(p.published_at!).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</Td>
                  <Td>{day <= 7 ? `${day}/7` : "done"}</Td>
                  <Td>
                    <Tag tone={p.status === "expired" ? "gray" : "green"}>{p.status === "expired" ? "Expired" : s ? "Tracking" : "Awaiting 24 h"}</Tag>
                  </Td>
                  <Td className="text-right">{fmtNum(s?.views)}</Td>
                  <Td className="text-right">{fmtNum(s?.reach)}</Td>
                  <Td className="text-right">{fmtNum(s?.likes)}</Td>
                  <Td className="text-right">{fmtNum(s?.comments)}</Td>
                  <Td className="text-right">{fmtNum(s?.shares)}</Td>
                  <Td className="text-right">{fmtNum(s?.saves)}</Td>
                  <Td className="text-right">{s?.avg_watch_time_s != null ? `${s.avg_watch_time_s} s` : "—"}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </CardBody>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Daily reports</CardTitle>
          {reports.length ? (
            <select value={reportIdx} onChange={(e) => setReportIdx(Number(e.target.value))} className="h-8 rounded-md border border-line bg-card px-2 text-sm">
              {reports.map((r, i) => (
                <option key={r.id} value={i}>
                  {r.report_date}
                  {i === 0 ? " (latest)" : ""}
                </option>
              ))}
            </select>
          ) : null}
        </CardHeader>
        <CardBody>
          {!report ? (
            <p className="text-muted">The first daily report is written by the 08:30 run (or `npm run ima -- report:daily`).</p>
          ) : (
            <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
              <Markdown text={report.body_md} />
              <aside className="flex flex-col gap-3">
                <div className="rounded-card border border-line bg-[#fafafa] p-3 text-sm">
                  <div className="mb-2 flex items-center gap-2 font-medium">
                    <Sparkles size={14} /> What worked
                  </div>
                  {report.summary.what_worked?.length ? (
                    report.summary.what_worked.map((w) => (
                      <div key={w} className="mb-2 flex flex-col gap-1 rounded-md border border-line bg-card p-2 text-xs">
                        <span>{w}</span>
                        <Button
                          size="sm"
                          disabled={pending || added.has(w)}
                          onClick={() => {
                            setAdding(w);
                            start(async () => {
                              const r = await addLearnedFromReport(project.id, w, report.report_date);
                              setAdding(null);
                              if (r.ok) {
                                setAdded((s) => new Set(s).add(w));
                                toast.success("Added to brand memory — switch it on under Knowledge base → Learned from reports");
                              } else toast.error(r.error);
                            });
                          }}
                        >
                          {added.has(w) ? "Added ✓" : adding === w ? "Adding…" : "Add to brand memory"}
                        </Button>
                      </div>
                    ))
                  ) : (
                    <p className="text-xs text-muted">No candidates yet — they appear once one Reel clearly beats the average.</p>
                  )}
                  <CustomLearned projectId={project.id} date={report.report_date} />
                </div>
              </aside>
            </div>
          )}
        </CardBody>
      </Card>
    </div>
  );
}

function CustomLearned({ projectId, date }: { projectId: string; date: string }) {
  const [text, setText] = useState("");
  const [pending, start] = useTransition();
  return (
    <div className="mt-2 flex flex-col gap-1">
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} placeholder="Your own note, e.g. “Questions in the hook beat statements for us”" className="w-full rounded-md border border-line bg-card px-2 py-1 text-xs" />
      <Button
        size="sm"
        disabled={pending || !text.trim()}
        onClick={() =>
          start(async () => {
            const r = await addLearnedFromReport(projectId, text, date);
            if (r.ok) {
              toast.success("Added to brand memory");
              setText("");
            } else toast.error(r.error);
          })
        }
      >
        Add note
      </Button>
    </div>
  );
}
