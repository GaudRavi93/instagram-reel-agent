"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dot, Empty, Tag } from "@/components/ui/table";
import { createClient, subscribeLive, type LiveStatus } from "@/lib/supabase/client";
import { LiveDot } from "@/components/ui/live-dot";
import type { MediaFile, Project, Theme, Topic, TopicBoardRow } from "@/lib/supabase/types";
import { cn } from "@/lib/utils";
import { cardActivity, cardMeta, COLUMNS } from "./columns";
import { TopicDialog } from "./topic-dialog";
import { BulkDialog } from "./bulk-dialog";

export function Board({ project, themes, media, initial }: { project: Project; themes: Theme[]; media: MediaFile[]; initial: TopicBoardRow[] }) {
  const router = useRouter();
  const [open, setOpen] = useState<"add" | "bulk" | string | null>(null);
  // topics shown: server data, patched instantly from realtime payloads (then re-fetched for derived fields)
  const [topics, setTopics] = useState<TopicBoardRow[]>(initial);
  const [live, setLive] = useState<LiveStatus>("connecting");
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => setTopics(initial), [initial]);
  // live activity: the running cycle's log + open "now" requests → per-card indicator
  const [runLog, setRunLog] = useState<string | null>(null);
  const [queued, setQueued] = useState<Set<string>>(new Set());
  const [cycleQueued, setCycleQueued] = useState(false);
  useEffect(() => {
    const sb = createClient();
    let alive = true;
    const load = async () => {
      const [{ data: running }, { data: full }, { data: reqs }] = await Promise.all([
        sb.from("run_log_status").select("id").eq("kind", "hourly").eq("status", "running").limit(1).maybeSingle(),
        sb.from("run_logs").select("log_text").eq("kind", "hourly").eq("status", "running").order("started_at", { ascending: false }).limit(1).maybeSingle(), // admins only
        sb.from("run_requests").select("topic_id,project_id").eq("kind", "hourly").is("consumed_at", null),
      ]);
      if (!alive) return;
      setRunLog(running ? (full?.log_text ?? "") : null);
      const ids = new Set<string>();
      let any = false;
      for (const r of reqs ?? []) {
        if (r.topic_id) ids.add(r.topic_id as string);
        else if (!r.project_id || r.project_id === project.id) any = true;
      }
      setQueued(ids);
      setCycleQueued(any);
    };
    void load();
    const poll = setInterval(() => void load(), 30_000); // non-admins get no run_logs realtime (RLS) → poll
    const stop = subscribeLive(`activity-${project.id}`, (ch) =>
      ch
        .on("postgres_changes", { event: "*", schema: "public", table: "run_logs" }, (e) => {
          const r = e.new as { kind?: string; status?: string; log_text?: string | null } | null;
          if (r?.kind === "hourly") setRunLog(r.status === "running" ? (r.log_text ?? "") : null);
          else void load();
        })
        .on("postgres_changes", { event: "*", schema: "public", table: "run_requests" }, () => void load()),
    );
    return () => {
      alive = false;
      clearInterval(poll);
      stop();
    };
  }, [project.id]);

  // header "Add topic" / "Bulk add" buttons
  useEffect(() => {
    const h = (e: Event) => setOpen((e as CustomEvent<"add" | "bulk">).detail);
    window.addEventListener("ima:open", h);
    return () => window.removeEventListener("ima:open", h);
  }, []);

  // Realtime: patch the card immediately from the payload (status, title, times…), then re-fetch the page
  // shortly after so derived columns (views, media count, open questions) catch up.
  useEffect(() => {
    const refreshSoon = () => {
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
      refreshTimer.current = setTimeout(() => router.refresh(), 800);
    };
    const stop = subscribeLive(
      `board-${project.id}`,
      (ch) =>
        ch
          .on("postgres_changes", { event: "*", schema: "public", table: "topics", filter: `project_id=eq.${project.id}` }, (e) => {
            setTopics((cur) => {
              if (e.eventType === "DELETE") return cur.filter((t) => t.id !== (e.old as { id?: string }).id);
              const row = e.new as Topic;
              if (row.status === "archived") return cur.filter((t) => t.id !== row.id);
              const i = cur.findIndex((t) => t.id === row.id);
              if (i === -1) return [...cur, { ...row, theme_id_effective: row.theme_id, auto_upload_effective: row.auto_upload ?? false, open_questions: 0, media_count: 0, views: null }];
              const next = cur.slice();
              next[i] = { ...cur[i], ...row };
              return next;
            });
            refreshSoon();
          })
          .on("postgres_changes", { event: "*", schema: "public", table: "topic_discussion" }, refreshSoon),
      setLive,
    );
    return () => {
      stop();
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
    };
  }, [project.id, router]);

  const cols = useMemo(
    () =>
      COLUMNS.map((c) => ({
        ...c,
        cards: topics.filter((t) => c.statuses.includes(t.status)),
      })),
    [topics],
  );
  const selected = open && open !== "add" && open !== "bulk" ? (topics.find((t) => t.id === open) ?? null) : null;

  return (
    <>
      <div className="-mt-2 flex justify-end">
        <LiveDot status={live} label="Live board" />
      </div>
      {topics.length === 0 ? (
        <Empty
          title="No topics yet"
          action={
            <div className="flex flex-wrap items-center justify-center gap-3">
              <Button variant="primary" onClick={() => setOpen("add")}>
                <Plus size={14} /> Add your first topics
              </Button>
              <Button variant="link" onClick={() => router.push(`/p/${project.slug}`)}>
                See setup checklist
              </Button>
            </div>
          }
        >
          Add a few topic ideas to get started. The agent writes a script for each new topic within a minute, you review it, and approved scripts become Reels.
          <ol className="mt-4 flex flex-wrap justify-center gap-x-6 gap-y-1 text-xs text-faint">
            <li>1 · Add topics</li>
            <li>2 · Review scripts</li>
            <li>3 · Reels render on your Mac</li>
            <li>4 · Publish or schedule</li>
          </ol>
        </Empty>
      ) : (
        <div className="-mx-6 overflow-x-auto px-6 pb-4">
          <div className="flex min-w-max gap-4">
            {cols.map((col) => (
              <section key={col.key} aria-label={col.name} className="flex w-[260px] shrink-0 flex-col gap-2">
                <div className="flex items-center gap-2 px-1">
                  <Dot color={col.dot} />
                  <h2 className="text-sm font-semibold">{col.name}</h2>
                  <span className="ml-auto rounded-full bg-line px-2 text-xs text-muted">{col.cards.length}</span>
                </div>
                {col.cards.map((t) => {
                  const m = cardMeta(t);
                  const act = cardActivity(t, { runLog, queued, cycleQueued });
                  const border = col.key === "failed" ? "#ffccc7" : col.key === "script" ? "#ffd591" : col.key === "discuss" ? "#ffadd2" : "#f0f0f0";
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setOpen(t.id)}
                      className="flex flex-col items-start gap-1.5 rounded-card border bg-card p-3 text-left shadow-[0_1px_2px_rgba(0,0,0,0.03)] hover:border-primary hover:shadow-[0_2px_8px_rgba(0,0,0,0.06)]"
                      style={{ borderColor: border }}
                    >
                      <span className="break-words font-medium leading-snug [overflow-wrap:anywhere]">{t.title}</span>
                      {t.status === "rendering" ? (
                        <span role="progressbar" aria-label="Render progress" className="h-1 w-full overflow-hidden rounded bg-line">
                          <span className="block h-full w-2/3 animate-pulse bg-primary" />
                        </span>
                      ) : null}
                      <span className={cn("text-xs", m.metaTone === "danger" ? "text-danger-text" : "text-muted")}>{m.meta}</span>
                      <span className="flex w-full items-center gap-2">
                        {m.tag ? <Tag tone={m.tag.tone} className="shrink-0">{m.tag.text}</Tag> : null}
                        {act ? (
                          <span className="ml-auto flex min-w-0 items-center gap-1.5 text-[11px] text-muted" title={act.label}>
                            <Dot color={act.color} className={act.pulse ? "animate-pulse" : undefined} />
                            <span className="truncate">{act.label}</span>
                          </span>
                        ) : null}
                      </span>
                    </button>
                  );
                })}
                {col.key === "pending" ? (
                  <button type="button" onClick={() => setOpen("add")} className="flex h-10 items-center justify-center gap-1.5 rounded-card border border-dashed border-line-strong text-sm text-muted hover:border-primary hover:text-primary">
                    <Plus size={14} /> Add topic
                  </button>
                ) : col.cards.length === 0 ? (
                  <span className="rounded-card border border-dashed border-line px-3 py-4 text-center text-xs text-faint">Nothing here</span>
                ) : null}
              </section>
            ))}
          </div>
        </div>
      )}

      <TopicDialog open={open === "add" || !!selected} onClose={() => setOpen(null)} project={project} themes={themes} media={media} topic={selected} onBulk={() => setOpen("bulk")} />
      <BulkDialog open={open === "bulk"} onClose={() => setOpen(null)} project={project} themes={themes} onSingle={() => setOpen("add")} />
    </>
  );
}
