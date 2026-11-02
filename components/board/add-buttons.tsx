"use client";

import { Plus, Rows3 } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Header buttons talk to the board through a tiny DOM event, so the dialogs stay inside <Board>. */
export function AddButtons() {
  const fire = (kind: "add" | "bulk") => window.dispatchEvent(new CustomEvent("ima:open", { detail: kind }));
  return (
    <>
      <Button onClick={() => fire("bulk")}>
        <Rows3 size={14} /> Bulk add
      </Button>
      <Button variant="primary" onClick={() => fire("add")}>
        <Plus size={14} /> Add topic
      </Button>
    </>
  );
}
