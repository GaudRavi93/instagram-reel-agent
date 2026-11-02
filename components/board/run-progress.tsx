"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { createClient, subscribeLive } from "@/lib/supabase/client";
import { Dot } from "@/components/ui/table";

type Phase = { kind: "idle" } | { kind: "queued"; since: string } | { kind: "running"; runId: number; line: string; since: string } | { kind: "done"; runId: number; status: string; line: string };

/**
 * Live status strip for "Write script now" / "Render now": follows the run request for this topic
 * (queued → running with the last step line → finished) through Realtime on run_requests / run_logs, with a
 * slow poll as backup. The topic's own status tag updates through the board's subscription.
 */
export type RunPhaseKind = Phase["kind"];

export function RunProgress({ topicId, active, onPhase }: { topicId: string; active: boolean; onPhase?: (kind: RunPhaseKind) => void }) {
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  useEffect(() => onPhase?.(phase.kind), [phase.kind, onPhase]);

  useEffect(() => {
    if (!active) return;
    const sb = createClient();
    let alive = true;
    let doneTicks = 0;
    const tick = async () => {
      const { data: req } = await sb.from("run_requests").select("id,requested_at,consumed_at,consumed_by_run_id").eq("topic_id", topicId).order("requested_at", { ascending: false }).limit(1).maybeSingle();
      if (!alive) return;
      if (!req) return setPhase({ kind: "idle" });
      if (!req.consumed_at) return setPhase({ kind: "queued", since: req.requested_at });
      if (!req.consumed_by_run_id) return setPhase({ kind: "idle" });
      const [{ data: run }, { data: full }] = await Promise.all([
        sb.from("run_log_status").select("id,status,started_at").eq("id", req.consumed_by_run_id).maybeSingle(),
        sb.from("run_logs").select("log_text").eq("id", req.consumed_by_run_id).maybeSingle(), // admins only (RLS) → null otherwise
      ]);
      if (!alive || !run) return;
      const lines = (full?.log_text ?? "").split("\n").filter(Boolean);
      const line = lines.at(-1)?.replace(/^\d\d:\d\d:\d\d\s*/, "") ?? "starting…";
      if (run.status === "running") setPhase({ kind: "running", runId: run.id, line, since: run.started_at });
      else {
        setPhase({ kind: "done", runId: run.id, status: run.status, line });
        doneTicks++;
      }
    };
    tick();
    const stop = subscribeLive(`run-progress-${topicId}`, (ch) =>
      ch
        .on("postgres_changes", { event: "*", schema: "public", table: "run_requests", filter: `topic_id=eq.${topicId}` }, () => void tick())
        .on("postgres_changes", { event: "UPDATE", schema: "public", table: "run_logs" }, () => void tick()),
    );
    const id = setInterval(() => {
      if (doneTicks > 3) clearInterval(id); // stop polling a little after the run ended
      else tick();
    }, 15000);
    return () => {
      alive = false;
      stop();
      clearInterval(id);
    };
  }, [topicId, active]);

  if (!active || phase.kind === "idle") return null;
  const ago = (iso: string) => `${Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000))} s`;
  return (
    <div className="mb-4 flex items-center gap-3 rounded-card border border-line bg-[#f6f8ff] px-4 py-3 text-sm">
      {phase.kind === "done" ? <Dot color={{ success: "#52c41a", partial: "#faad14", failed: "#ff4d4f", skipped: "#bfbfbf" }[phase.status] ?? "#bfbfbf"} /> : <Loader2 size={16} className="animate-spin text-primary" />}
      <div className="min-w-0 flex-1">
        {phase.kind === "queued" ? (
          <>
            <div className="font-medium">Queued · waiting for the Mac to start the run ({ago(phase.since)})</div>
            <div className="truncate text-xs text-muted">The launchd job was kicked; if this stays queued for more than a minute, check Logs → the run may be locked by another run.</div>
          </>
        ) : phase.kind === "running" ? (
          <>
            <div className="font-medium">Running · run #{phase.runId} · {ago(phase.since)}</div>
            <div className="truncate text-xs text-muted">{phase.line}</div>
          </>
        ) : (
          <>
            <div className="font-medium">
              Run #{phase.runId} finished · <span className="capitalize">{phase.status}</span>
            </div>
            <div className="truncate text-xs text-muted">{phase.line} — the card&apos;s status above is live.</div>
          </>
        )}
      </div>
    </div>
  );
}
