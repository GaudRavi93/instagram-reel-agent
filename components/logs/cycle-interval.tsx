"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Select } from "@/components/ui/form";
import { updateCycleInterval } from "@/lib/actions";
import { CYCLE_INTERVALS_MIN } from "../../agent/lib/cycle-due-rules";

/** G1b — "Run every": how often the Mac starts an agent cycle. Read by the 5-minute launchd tick. */
export function CycleIntervalSelect({ value }: { value: number }) {
  const [v, setV] = useState(value);
  const [pending, start] = useTransition();
  return (
    <label className="flex h-9 items-center gap-2 rounded-md border border-line-strong bg-card px-3 text-[13px] text-muted" title="How often the agent cycle runs on your Mac. Comments and DMs via webhook are instant regardless.">
      Run every
      <Select
        value={v}
        disabled={pending}
        onChange={(e) => {
          const m = Number(e.target.value);
          setV(m);
          start(async () => {
            const r = await updateCycleInterval(m);
            if (r.ok) toast.success(`Agent cycle every ${m} min — applies from the next 5-minute tick`);
            else {
              toast.error(r.error ?? "Failed");
              setV(value);
            }
          });
        }}
        className="h-7 w-auto py-0 text-ink"
      >
        {CYCLE_INTERVALS_MIN.map((m) => (
          <option key={m} value={m}>
            {m === 60 ? "1 hour" : `${m} min`}
          </option>
        ))}
      </Select>
    </label>
  );
}
