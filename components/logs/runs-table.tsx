"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/form";
import { Dot, Table, Tag, Td, Th } from "@/components/ui/table";
import { subscribeLive, type LiveStatus } from "@/lib/supabase/client";
import { LiveDot } from "@/components/ui/live-dot";
import type { RunLog } from "@/lib/supabase/types";
import { cn } from "@/lib/utils";

const DOT: Record<RunLog["status"], string> = { success: "#52c41a", partial: "#faad14", failed: "#ff4d4f", skipped: "#bfbfbf", running: "#1677ff" };

export function RunsTable({ runs }: { runs: RunLog[] }) {
  const router = useRouter();
  const [kind, setKind] = useState<"all" | RunLog["kind"]>("all");
  const [onlyErrors, setOnlyErrors] = useState(false);
  const [open, setOpen] = useState<Record<number, boolean>>({});

  const [live, setLive] = useState<LiveStatus>("connecting");
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null;
    const stop = subscribeLive(
      "runs",
      (ch) =>
        ch.on("postgres_changes", { event: "*", schema: "public", table: "run_logs" }, () => {
          if (t) clearTimeout(t);
          t = setTimeout(() => router.refresh(), 500); // log lines arrive several times a minute while a run is on
        }),
      setLive,
    );
    return () => {
      stop();
      if (t) clearTimeout(t);
    };
  }, [router]);

  const list = runs.filter((r) => (kind === "all" || r.kind === kind) && (!onlyErrors || r.status === "failed" || r.status === "partial"));

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-6 py-3">
        <Tabs value={kind} onValueChange={(v) => setKind(v as typeof kind)}>
          <TabsList>
            <TabsTrigger value="all">All</TabsTrigger>
            <TabsTrigger value="hourly">Cycle</TabsTrigger>
            <TabsTrigger value="daily">Daily</TabsTrigger>
            <TabsTrigger value="manual">Manual</TabsTrigger>
          </TabsList>
        </Tabs>
        <label className="flex h-9 items-center gap-2 rounded-md border border-line-strong px-3 text-[13px] text-muted">
          <input type="checkbox" checked={onlyErrors} onChange={(e) => setOnlyErrors(e.target.checked)} className="h-4 w-4" /> Errors only
        </label>
        <LiveDot status={live} label="Live" />
      </div>
      <Table className="min-w-[820px]">
        <thead>
          <tr>
            <Th className="w-8 pl-6"><span className="sr-only">Expand</span></Th>
            <Th>Started</Th>
            <Th>Kind</Th>
            <Th>Duration</Th>
            <Th>What happened</Th>
            <Th className="pr-6">Status</Th>
          </tr>
        </thead>
        <tbody>
          {list.length === 0 ? (
            <tr>
              <Td colSpan={6} className="py-10 text-center text-muted">
                {runs.length ? "No runs match this filter." : "No runs yet. The agent cycle on the Mac writes a row here every time it runs."}
              </Td>
            </tr>
          ) : null}
          {list.map((r) => {
            const isOpen = !!open[r.id];
            const dur = r.ended_at ? (new Date(r.ended_at).getTime() - new Date(r.started_at).getTime()) / 1000 : null;
            const bad = r.status === "failed" || r.status === "partial";
            return (
              <RowGroup key={r.id}>
                <tr className={bad ? "bg-[#fffbf0]" : undefined}>
                  <Td className="pl-6">
                    <button type="button" aria-expanded={isOpen} aria-label={isOpen ? "Hide steps" : "Show steps"} onClick={() => setOpen((o) => ({ ...o, [r.id]: !isOpen }))} className="flex h-8 w-8 items-center justify-center rounded-md text-muted hover:bg-black/5">
                      <ChevronRight size={14} className={cn("transition-transform", isOpen && "rotate-90")} />
                    </button>
                  </Td>
                  <Td className="whitespace-nowrap">{new Date(r.started_at).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</Td>
                  <Td>
                    <Tag tone={r.kind === "daily" ? "purple" : r.kind === "manual" ? "gray" : "blue"}>{r.kind === "hourly" ? "cycle" : r.kind}</Tag>
                  </Td>
                  <Td className="whitespace-nowrap">{dur === null ? (r.status === "running" ? "running…" : "—") : dur < 60 ? `${Math.round(dur)} s` : `${Math.floor(dur / 60)} m ${String(Math.round(dur % 60)).padStart(2, "0")} s`}</Td>
                  <Td>{r.error ? <span className="text-danger-text">{r.error}</span> : summarize(r.summary)}</Td>
                  <Td className="whitespace-nowrap pr-6">
                    <span className="inline-flex items-center gap-1.5 capitalize">
                      <Dot color={DOT[r.status]} /> {r.status}
                    </span>
                  </Td>
                </tr>
                {isOpen ? (
                  <tr>
                    <Td colSpan={6} className="bg-[#fafafa] pl-16 pr-6">
                      {r.error ? <div className="mb-2 rounded-card border border-[#ffccc7] bg-[#fff2f0] px-4 py-2 text-xs text-danger-text">{r.error}</div> : null}
                      {errorsOf(r.summary).length ? (
                        <ul className="mb-2 flex flex-col gap-1 rounded-card border border-[#ffe58f] bg-[#fffbe6] px-4 py-2 text-xs text-[#ad6800]">
                          {errorsOf(r.summary).map((e, i) => (
                            <li key={i}>{e}</li>
                          ))}
                        </ul>
                      ) : null}
                      <pre className="whitespace-pre-wrap rounded-card border border-line bg-card px-4 py-3 font-mono text-xs leading-[1.7]">{r.log_text?.trim() || "(no step log — this run wrote no step lines)"}</pre>
                    </Td>
                  </tr>
                ) : null}
              </RowGroup>
            );
          })}
        </tbody>
      </Table>
      <div className="px-6 py-3 text-xs text-muted">Showing {list.length} of {runs.length} runs</div>
    </Card>
  );
}

function errorsOf(summary: RunLog["summary"]): string[] {
  const e = (summary as { errors?: unknown } | null)?.errors;
  return Array.isArray(e) ? e.map(String) : [];
}

function RowGroup({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

function summarize(s: Record<string, unknown>): string {
  const parts: string[] = [];
  const n = (k: string, label: string) => {
    const v = Number(s[k] ?? 0);
    if (v) parts.push(`${v} ${label}`);
  };
  n("scripts_written", "scripts written");
  n("reels_rendered", "Reels rendered");
  n("posts_published", "published");
  n("insights_fetched", "insights");
  n("videos_deleted", "videos expired");
  const errors = Array.isArray(s.errors) ? s.errors.length : 0;
  if (errors) parts.push(`${errors} error${errors === 1 ? "" : "s"}`);
  return parts.join(" · ") || "Nothing to do";
}
