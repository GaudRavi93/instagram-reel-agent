"use client";

import { useTransition } from "react";
import { Play } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { requestRun } from "@/lib/actions";

/** R13: queues a run_requests row for the next tick; when the dashboard runs on the Mac it also kicks the launchd job now. */
export function RunNowButton({ queued }: { queued: number }) {
  const [pending, start] = useTransition();
  return (
    <Button
      variant="primary"
      disabled={pending || queued > 0}
      title="Starts a cycle now when this dashboard runs on the Mac; otherwise the next 5-minute tick picks it up"
      onClick={() =>
        start(async () => {
          const r = await requestRun("hourly");
          if (r.ok) toast.success(r.data?.started ? "Run started on this Mac — watch the Logs page" : "Queued — the next 5-minute tick will pick it up");
          else toast.error(r.error);
        })
      }
    >
      <Play size={14} /> {queued > 0 ? "Run queued" : "Run now"}
    </Button>
  );
}
