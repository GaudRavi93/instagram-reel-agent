"use client";

import type { LiveStatus } from "@/lib/supabase/client";

/** Tiny realtime indicator next to a page title: green = this page updates by itself. */
export function LiveDot({ status, label = "Live" }: { status: LiveStatus; label?: string }) {
  const color = status === "live" ? "#52c41a" : status === "error" ? "#ff4d4f" : "#faad14";
  const text = status === "live" ? label : status === "connecting" ? "Connecting…" : status === "error" ? "Live updates off" : "Reconnecting…";
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted" title={status === "live" ? "Changes appear here without reloading" : "Realtime is not connected — reload to see changes"}>
      <span className={`inline-block h-1.5 w-1.5 rounded-full ${status === "live" ? "animate-pulse" : ""}`} style={{ background: color }} />
      {text}
    </span>
  );
}
