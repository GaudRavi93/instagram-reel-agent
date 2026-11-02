"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Switch } from "@/components/ui/form";
import { Table, Tag, Td, Th } from "@/components/ui/table";
import { removeKnowledgeFile, removeLearnedInsight, setLearned, updateKnowledgeFile, updateLearnedInsight } from "@/lib/actions";
import { createClient } from "@/lib/supabase/client";
import type { KnowledgeFile, KnowledgeKind, LearnedInsight, Project } from "@/lib/supabase/types";
import { formatBytes } from "@/lib/utils";

const MAX_MB = 20;
const KIND_BY_EXT: Record<string, KnowledgeKind> = { pdf: "pdf", docx: "docx", md: "md", markdown: "md", txt: "txt", csv: "csv", png: "image", jpg: "image", jpeg: "image", webp: "image" };
const TONE: Record<KnowledgeKind, "red" | "blue" | "geek" | "gray" | "green" | "purple"> = { pdf: "red", docx: "blue", md: "geek", txt: "gray", csv: "green", image: "purple" };

type Row = KnowledgeFile & { chars: number };

export function KnowledgeBase({ project, files, learned }: { project: Project; files: Row[]; learned: LearnedInsight[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const shown = files.filter((f) => !q || f.name.toLowerCase().includes(q.toLowerCase()) || (f.description ?? "").toLowerCase().includes(q.toLowerCase()));
  const included = files.filter((f) => f.use_in_scripts).length;

  async function upload(list: FileList | null) {
    if (!list?.length) return;
    const sb = createClient();
    for (const file of Array.from(list)) {
      const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
      const kind = KIND_BY_EXT[ext];
      if (!kind) {
        toast.error(`${file.name}: use PDF, DOCX, MD, TXT, CSV or an image`);
        continue;
      }
      if (file.size > MAX_MB * 1024 * 1024) {
        toast.error(`${file.name} is over ${MAX_MB} MB`);
        continue;
      }
      setBusy(`Uploading ${file.name}…`);
      const path = `${project.slug}/knowledge/${crypto.randomUUID().slice(0, 8)}-${file.name.replace(/[^A-Za-z0-9._-]+/g, "-")}`;
      const { error: upErr } = await sb.storage.from("uploads").upload(path, file, { contentType: file.type || undefined });
      if (upErr) {
        toast.error(`${file.name}: ${upErr.message}`);
        continue;
      }
      const { data: row, error } = await sb.from("knowledge_files").insert({ project_id: project.id, name: file.name, kind, storage_path: path, size_bytes: file.size, use_in_scripts: true }).select("id").single();
      if (error) {
        toast.error(`${file.name}: ${error.message}`);
        continue;
      }
      setBusy(`Extracting text from ${file.name}…`);
      const res = await fetch("/api/knowledge/extract", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: row.id }) });
      const j = (await res.json()) as { ok?: boolean; chars?: number; error?: string };
      if (!res.ok) toast.warning(`${file.name} uploaded, but text extraction failed: ${j.error}`);
      else toast.success(`${file.name} added${j.chars ? ` · ${j.chars.toLocaleString()} characters extracted` : ""}`);
    }
    setBusy(null);
    router.refresh();
  }

  const act = (fn: () => Promise<{ ok: boolean; error?: string }>, done?: string) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) toast.error(r.error ?? "Failed");
      else {
        if (done) toast.success(done);
        router.refresh();
      }
    });

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <div>
            <CardTitle>Knowledge files</CardTitle>
            <div className="text-xs text-muted">
              Claude reads these before writing a script. {included} of {files.length} files included.
            </div>
          </div>
          <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search files" aria-label="Search files" className="h-9 w-56" />
        </CardHeader>
        <CardBody className="flex flex-col gap-4">
          <button
            type="button"
            disabled={!!busy}
            onClick={() => inputRef.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              upload(e.dataTransfer.files);
            }}
            className="flex flex-col items-center gap-1 rounded-card border border-dashed border-line-strong px-4 py-6 text-sm text-muted hover:border-primary hover:text-primary disabled:opacity-60"
          >
            <Upload size={18} />
            <span>{busy ?? "Click or drag files here to add them"}</span>
            <span className="text-xs text-faint">PDF, DOCX, MD, TXT, CSV, images · up to {MAX_MB} MB each · text is extracted on upload</span>
          </button>
          <input ref={inputRef} type="file" multiple hidden accept=".pdf,.docx,.md,.markdown,.txt,.csv,image/png,image/jpeg,image/webp" onChange={(e) => upload(e.target.files)} />

          {files.length ? (
            <div className="-mx-6 -mb-5 border-t border-line">
              <Table>
                <thead>
                  <tr>
                    <Th className="pl-6">Name</Th>
                    <Th>Type</Th>
                    <Th>Added</Th>
                    <Th>Use in scripts</Th>
                    <Th className="pr-6"><span className="sr-only">Actions</span></Th>
                  </tr>
                </thead>
                <tbody>
                  {!shown.length ? (
                    <tr>
                      <Td colSpan={5} className="py-6 text-center text-muted">No files match “{q}”.</Td>
                    </tr>
                  ) : null}
                  {shown.map((f) => (
                    <tr key={f.id}>
                      <Td className="pl-6">
                        <div className="flex items-start gap-3">
                          <Tag tone={TONE[f.kind]} className="mt-0.5 uppercase">{f.kind}</Tag>
                          <div className="min-w-0">
                            <div className="truncate font-medium">{f.name}</div>
                            <div className="text-xs text-muted">
                              {formatBytes(f.size_bytes)} · {f.chars ? `${f.chars.toLocaleString()} chars` : f.kind === "image" ? "image" : <span className="text-danger-text">no text extracted</span>}
                            </div>
                            <DescriptionEditor file={f} onSave={(d) => act(() => updateKnowledgeFile(f.id, { description: d }))} />
                          </div>
                        </div>
                      </Td>
                      <Td className="capitalize text-muted">{f.kind}</Td>
                      <Td className="whitespace-nowrap text-muted">{new Date(f.created_at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</Td>
                      <Td>
                        <Switch checked={f.use_in_scripts} disabled={pending} aria-label={`Use ${f.name} in scripts`} onCheckedChange={(v) => act(() => updateKnowledgeFile(f.id, { use_in_scripts: v }))} />
                      </Td>
                      <Td className="pr-6">
                        <button type="button" aria-label={`Remove ${f.name}`} disabled={pending} onClick={() => confirm(`Remove ${f.name}?`) && act(() => removeKnowledgeFile(f.id), "File removed")} className="rounded p-1.5 text-muted hover:bg-black/5 hover:text-danger-text">
                          <Trash2 size={14} />
                        </button>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
          ) : null}
        </CardBody>
      </Card>

      <Card>
        <CardHeader>
          <div>
            <CardTitle>Learned from reports</CardTitle>
            <div className="text-xs text-muted">What worked, added from daily reports. Used with your rules when writing scripts.</div>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={project.learned_enabled} disabled={pending} onCheckedChange={(v) => act(() => setLearned(project.id, v), v ? "Learned notes are now used in scripts" : "Learned notes are off")} />
            {project.learned_enabled ? "On" : "Opt-in"}
          </label>
        </CardHeader>
        <CardBody className="flex flex-col divide-y divide-line p-0">
          {learned.length === 0 ? <p className="px-6 py-6 text-sm text-muted">Nothing yet. Notes appear here when you press &quot;Add to brand memory&quot; under “What worked” on the Report page.</p> : null}
          {learned.map((l) => (
            <div key={l.id} className="flex items-center gap-3 px-6 py-3 text-sm">
              <Switch checked={l.enabled} disabled={pending} aria-label="Use this note" onCheckedChange={(v) => act(() => updateLearnedInsight(l.id, { enabled: v }))} />
              <div className="min-w-0 flex-1">
                <div className={l.enabled ? "" : "text-muted line-through"}>{l.text}</div>
                {l.source_report_date ? <div className="text-xs text-muted">From report {new Date(l.source_report_date).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</div> : null}
              </div>
              <Button size="sm" variant="ghost" disabled={pending} onClick={() => act(() => removeLearnedInsight(l.id), "Note removed")}>
                Remove
              </Button>
            </div>
          ))}
        </CardBody>
      </Card>
    </div>
  );
}

function DescriptionEditor({ file, onSave }: { file: KnowledgeFile; onSave: (d: string) => void }) {
  const [v, setV] = useState(file.description ?? "");
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="mt-0.5 text-left text-xs text-muted hover:text-primary">
        {file.description ? file.description : "Add a short description (what this file is for)"}
      </button>
    );
  }
  return (
    <div className="mt-1 flex gap-2">
      <Input autoFocus value={v} onChange={(e) => setV(e.target.value)} placeholder="e.g. Colours, fonts, logo rules" className="h-8 text-xs" onKeyDown={(e) => { if (e.key === "Enter") { onSave(v); setOpen(false); } if (e.key === "Escape") setOpen(false); }} />
      <Button size="sm" onClick={() => { onSave(v); setOpen(false); }}>
        Save
      </Button>
    </div>
  );
}
