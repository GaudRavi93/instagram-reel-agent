"use client";

import { useEffect, useState, useTransition } from "react";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Input, Select, Tabs, TabsList, TabsTrigger, Textarea } from "@/components/ui/form";
import { Table, Td, Th } from "@/components/ui/table";
import { createTopics } from "@/lib/actions";
import type { Project, Theme, TopicPriority } from "@/lib/supabase/types";

interface Row {
  id: number;
  title: string;
  when: string;
  priority: TopicPriority;
  theme_id: string;
}

export function BulkDialog({ open, onClose, project, themes, onSingle }: { open: boolean; onClose: () => void; project: Project; themes: Theme[]; onSingle: () => void }) {
  const [pending, start] = useTransition();
  const [paste, setPaste] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [seq, setSeq] = useState(1);

  useEffect(() => {
    if (open) {
      setPaste("");
      setRows([]);
    }
  }, [open]);

  function parse() {
    const titles = paste
      .split("\n")
      .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim())
      .filter(Boolean);
    if (!titles.length) return;
    let n = seq;
    setRows((r) => [...r, ...titles.map((title) => ({ id: n++, title, when: "", priority: "normal" as TopicPriority, theme_id: "" }))]);
    setSeq(n);
    setPaste("");
  }

  const set = (id: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  function submit() {
    start(async () => {
      const r = await createTopics(
        project.id,
        rows.map((row) => ({ title: row.title, publish_at: row.when ? new Date(row.when).toISOString() : null, priority: row.priority, theme_id: row.theme_id || null })),
      );
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      toast.success(`${rows.length} topic${rows.length === 1 ? "" : "s"} added`);
      onClose();
    });
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Add topics" subtitle="Paste one title per line, then adjust publish time, priority and theme per row." width="max-w-[900px]">
        <Tabs value="bulk" onValueChange={(v) => v === "single" && onSingle()} className="mb-4">
          <TabsList>
            <TabsTrigger value="single">Single topic</TabsTrigger>
            <TabsTrigger value="bulk">Bulk add</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="flex flex-col gap-2">
          <Textarea rows={4} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={"How to brief a designer in 5 lines\nLogo vs brand identity: what you actually need\nOur favourite free mockup tools"} />
          <div className="flex items-center justify-between">
            <span className="text-xs text-muted">Bullets and numbers are stripped. Descriptions and media can be added later from each card.</span>
            <Button size="sm" onClick={parse} disabled={!paste.trim()}>
              Add to list
            </Button>
          </div>
        </div>

        {rows.length ? (
          <div className="mt-4 rounded-card border border-line">
            <Table className="min-w-[760px]">
              <thead>
                <tr>
                  <Th className="w-8">#</Th>
                  <Th>Title</Th>
                  <Th className="w-[210px]">Publish on</Th>
                  <Th className="w-[110px]">Priority</Th>
                  <Th className="w-[170px]">Theme</Th>
                  <Th className="w-10"><span className="sr-only">Remove</span></Th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={r.id}>
                    <Td className="text-muted">{i + 1}</Td>
                    <Td>
                      <Input value={r.title} onChange={(e) => set(r.id, { title: e.target.value })} className="h-9" />
                    </Td>
                    <Td>
                      <Input type="datetime-local" value={r.when} onChange={(e) => set(r.id, { when: e.target.value })} className="h-9" />
                    </Td>
                    <Td>
                      <Select value={r.priority} onChange={(e) => set(r.id, { priority: e.target.value as TopicPriority })} className="h-9">
                        <option value="low">Low</option>
                        <option value="normal">Normal</option>
                        <option value="high">High</option>
                      </Select>
                    </Td>
                    <Td>
                      <Select value={r.theme_id} onChange={(e) => set(r.id, { theme_id: e.target.value })} className="h-9">
                        <option value="">Default</option>
                        {themes.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                      </Select>
                    </Td>
                    <Td>
                      <button type="button" aria-label="Remove row" onClick={() => setRows((rs) => rs.filter((x) => x.id !== r.id))} className="rounded p-1 text-muted hover:bg-black/5 hover:text-danger-text">
                        <Trash2 size={14} />
                      </button>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        ) : null}

        <DialogFooter>
          <span className="mr-auto text-xs text-muted">{rows.length} topic{rows.length === 1 ? "" : "s"} ready</span>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={pending || rows.length === 0 || rows.some((r) => !r.title.trim())} onClick={submit}>
            {pending ? "Adding…" : rows.length ? `Add ${rows.length} topic${rows.length === 1 ? "" : "s"}` : "Add topics"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
