"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Copy, Film, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Field, Input, Select, Tabs, TabsList, TabsTrigger, Textarea } from "@/components/ui/form";
import { Tag } from "@/components/ui/table";
import { createTheme, createThemeFromVideo, deleteTheme, duplicateTheme, updateTheme } from "@/lib/actions";
import { createClient, subscribeLive } from "@/lib/supabase/client";
import { THEME_TEMPLATES, type Theme } from "@/lib/supabase/types";
import { relTime } from "@/components/board/columns";

type Row = Theme & { uses: number };
const PROMPT_MAX = 4000;
const MAX_MB = 100;

export function ThemesGallery({ themes }: { themes: Row[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [open, setOpen] = useState<"new" | string | null>(null);
  const editing = open && open !== "new" ? (themes.find((t) => t.id === open) ?? null) : null;

  // live: the agent flips `pending` when it writes a prompt
  useEffect(() => subscribeLive("themes", (ch) => ch.on("postgres_changes", { event: "*", schema: "public", table: "themes" }, () => router.refresh())), [router]);

  const act = (fn: () => Promise<{ ok: boolean; error?: string }>, done: string) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) toast.error(r.error ?? "Failed");
      else {
        toast.success(done);
        setOpen(null);
        router.refresh();
      }
    });

  return (
    <>
      <div className="flex justify-end">
        <Button variant="primary" onClick={() => setOpen("new")}>
          <Plus size={14} /> New theme
        </Button>
      </div>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {themes.map((t) => {
          const tpl = THEME_TEMPLATES.find((x) => x.value === t.template);
          return (
            <Card key={t.id} className="flex flex-col">
              <div className="flex items-center gap-2 border-b border-line px-5 py-3">
                <span className="font-semibold">{t.name}</span>
                {t.is_builtin ? <Tag tone="blue">Built-in</Tag> : t.pending ? <Tag tone="orange">Analysing…</Tag> : t.source === "video" ? <Tag tone="purple">From video</Tag> : <Tag tone="gray">Written</Tag>}
                <span className="ml-auto text-xs text-muted">{t.uses} use{t.uses === 1 ? "" : "s"}</span>
              </div>
              <CardBody className="flex flex-1 flex-col gap-3">
                <TemplateSwatch template={t.template} />
                <p className="line-clamp-4 text-sm text-muted">{t.pending ? "Waiting for the agent to study the reference video and write this prompt (next agent cycle)." : t.prompt}</p>
                <div className="mt-auto flex items-center gap-1 pt-2 text-xs text-muted">
                  <span>{tpl?.label ?? t.template} template · edited {relTime(t.updated_at)}</span>
                  <span className="ml-auto flex gap-0.5">
                    <IconBtn label="Edit" onClick={() => setOpen(t.id)}>
                      <Pencil size={14} />
                    </IconBtn>
                    <IconBtn label="Duplicate" disabled={pending} onClick={() => act(() => duplicateTheme(t.id), "Theme duplicated")}>
                      <Copy size={14} />
                    </IconBtn>
                    {!t.is_builtin ? (
                      <IconBtn label="Delete" disabled={pending} danger onClick={() => confirm(`Delete theme "${t.name}"?`) && act(() => deleteTheme(t.id), "Theme deleted")}>
                        <Trash2 size={14} />
                      </IconBtn>
                    ) : null}
                  </span>
                </div>
              </CardBody>
            </Card>
          );
        })}
      </div>

      <NewThemeDialog open={open === "new"} onClose={() => setOpen(null)} />
      {editing ? <EditThemeDialog theme={editing} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

function IconBtn({ label, onClick, children, disabled, danger }: { label: string; onClick: () => void; children: React.ReactNode; disabled?: boolean; danger?: boolean }) {
  return (
    <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick} className={`rounded p-1.5 text-muted hover:bg-black/5 ${danger ? "hover:text-danger-text" : "hover:text-ink"} disabled:opacity-50`}>
      {children}
    </button>
  );
}

/** Tiny 9:16 swatch per template so the cards read as different looks without rendering anything. */
export function TemplateSwatch({ template }: { template: string }) {
  const styles: Record<string, { bg: string; fg: string; accent: string; font: string; extra?: string }> = {
    "bold-type": { bg: "#0B0B0F", fg: "#fff", accent: "#FFD23F", font: "900 22px/1 Impact, 'Arial Narrow', sans-serif" },
    "clean-minimal": { bg: "#F7F4EE", fg: "#1C1B19", accent: "#2F6FED", font: "400 18px/1.2 Georgia, serif" },
    "neon-night": { bg: "#07070F", fg: "#7C5CFF", accent: "#2EE6D6", font: "900 20px/1 'Helvetica Neue', Arial, sans-serif", extra: "0 0 10px #7C5CFF" },
    "paper-notes": { bg: "#F3E9D6", fg: "#2B2419", accent: "#F2C14E", font: "800 19px/1.1 'Marker Felt', 'Comic Sans MS', sans-serif" },
  };
  const s = styles[template] ?? styles["bold-type"];
  return (
    <div className="flex h-24 items-end gap-2 overflow-hidden rounded-md border border-line p-3" style={{ background: s.bg, color: s.fg }}>
      <div style={{ font: s.font, textShadow: s.extra, textTransform: template === "bold-type" ? "uppercase" : "none" }}>
        Big <span style={{ color: s.accent }}>idea</span>
        <br />
        per scene
      </div>
      <span className="ml-auto rounded-full px-2 py-0.5 text-[10px]" style={{ background: template === "clean-minimal" ? "rgba(255,255,255,.8)" : "rgba(255,255,255,.92)", color: "#111" }}>
        caption
      </span>
    </div>
  );
}

function NewThemeDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [mode, setMode] = useState<"write" | "video">("write");
  const [name, setName] = useState("");
  const [template, setTemplate] = useState("bold-type");
  const [prompt, setPrompt] = useState("");
  const [refMode, setRefMode] = useState<"upload" | "link">("upload");
  const [url, setUrl] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setMode("write");
      setName("");
      setTemplate("bold-type");
      setPrompt("");
      setUrl("");
      setFile(null);
    }
  }, [open]);

  function submit() {
    if (mode === "write") {
      start(async () => {
        const r = await createTheme({ name, prompt, template });
        if (!r.ok) {
          toast.error(r.error);
          return;
        }
        toast.success("Theme created");
        onClose();
        router.refresh();
      });
      return;
    }
    start(async () => {
      let storage_path: string | undefined;
      let size_bytes: number | undefined;
      let mime_type: string | undefined;
      if (refMode === "upload") {
        if (!file) {
          toast.error("Choose a video file");
          return;
        }
        if (file.size > MAX_MB * 1024 * 1024) {
          toast.error(`Video is over ${MAX_MB} MB`);
          return;
        }
        setBusy("Uploading video…");
        const path = `themes/${crypto.randomUUID().slice(0, 8)}/${file.name.replace(/[^A-Za-z0-9._-]+/g, "-")}`;
        const { error } = await createClient().storage.from("uploads").upload(path, file, { contentType: file.type });
        setBusy(null);
        if (error) {
          toast.error(error.message);
          return;
        }
        storage_path = path;
        size_bytes = file.size;
        mime_type = file.type;
      }
      const r = await createThemeFromVideo({ name, template, storage_path, source_url: refMode === "link" ? url : undefined, size_bytes, mime_type });
      if (!r.ok) {
          toast.error(r.error);
          return;
        }
      toast.success("Theme queued — the agent writes the prompt in its next run");
      onClose();
      router.refresh();
    });
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="New theme" subtitle="Write the prompt yourself, or let the agent study a reference video and write it for you.">
        <Tabs value={mode} onValueChange={(v) => setMode(v as typeof mode)} className="mb-4">
          <TabsList>
            <TabsTrigger value="write">Write it</TabsTrigger>
            <TabsTrigger value="video">From a video</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name" htmlFor="th-name">
              <Input id="th-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Studio Warm" autoFocus />
            </Field>
            <Field label="Motion template" hint={THEME_TEMPLATES.find((t) => t.value === template)?.blurb}>
              <Select value={template} onChange={(e) => setTemplate(e.target.value)}>
                {THEME_TEMPLATES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <TemplateSwatch template={template} />
          {mode === "write" ? (
            <Field label="Prompt" hint={`${prompt.length.toLocaleString()} / ${PROMPT_MAX.toLocaleString()} · how the Reel looks and moves: palette (hex), type, cut rhythm, captions, media treatment, mood.`} htmlFor="th-prompt">
              <Textarea id="th-prompt" rows={9} value={prompt} onChange={(e) => setPrompt(e.target.value.slice(0, PROMPT_MAX))} placeholder="Warm cream ground #F3E9D6, marker-style headlines in #C8452B, one line per scene…" />
            </Field>
          ) : (
            <div className="flex flex-col gap-2 rounded-card border border-line p-4">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium">Reference video</span>
                <Tabs value={refMode} onValueChange={(v) => setRefMode(v as typeof refMode)}>
                  <TabsList>
                    <TabsTrigger value="upload" className="h-7 px-2.5 text-xs">
                      Upload
                    </TabsTrigger>
                    <TabsTrigger value="link" className="h-7 px-2.5 text-xs">
                      Link
                    </TabsTrigger>
                  </TabsList>
                </Tabs>
              </div>
              {refMode === "upload" ? (
                <label className="flex cursor-pointer flex-col items-center gap-1 rounded-card border border-dashed border-line-strong px-4 py-5 text-sm text-muted hover:border-primary hover:text-primary">
                  <Film size={18} />
                  <span>{file ? file.name : "Click to choose a video"}</span>
                  <span className="text-xs text-faint">MP4 or MOV, up to {MAX_MB} MB</span>
                  <input type="file" accept="video/mp4,video/quicktime,video/webm" hidden onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
                </label>
              ) : (
                <Input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Paste an Instagram Reel, YouTube Short or TikTok link (needs yt-dlp on the Mac)" />
              )}
              <span className="text-xs text-muted">The agent extracts key frames, cut timing and the transcript, then writes a prompt that copies the look and pacing — never the words or branding.</span>
            </div>
          )}
        </div>
        <DialogFooter>
          <span className="mr-auto text-xs text-muted">{busy}</span>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={pending || !name.trim() || (mode === "write" ? !prompt.trim() : refMode === "upload" ? !file : !url.trim())} onClick={submit}>
            {pending ? "Saving…" : mode === "write" ? "Create theme" : "Queue analysis"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EditThemeDialog({ theme, onClose }: { theme: Row; onClose: () => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [name, setName] = useState(theme.name);
  const [template, setTemplate] = useState(theme.template);
  const [prompt, setPrompt] = useState(theme.pending ? "" : theme.prompt);

  function save() {
    start(async () => {
      const r = await updateTheme(theme.id, { name, template, prompt });
      if (!r.ok) {
          toast.error(r.error);
          return;
        }
      toast.success("Theme saved");
      onClose();
      router.refresh();
    });
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`Edit · ${theme.name}`} subtitle={theme.is_builtin ? "Built-in theme — edits apply to every project using it." : `${theme.uses} use${theme.uses === 1 ? "" : "s"} across projects`}>
        <div className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name" htmlFor="te-name">
              <Input id="te-name" value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="Motion template" hint={THEME_TEMPLATES.find((t) => t.value === template)?.blurb}>
              <Select value={template} onChange={(e) => setTemplate(e.target.value)}>
                {THEME_TEMPLATES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <TemplateSwatch template={template} />
          <Field label="Prompt" hint={`${prompt.length.toLocaleString()} / ${PROMPT_MAX.toLocaleString()}`} htmlFor="te-prompt">
            <Textarea id="te-prompt" rows={12} value={prompt} onChange={(e) => setPrompt(e.target.value.slice(0, PROMPT_MAX))} placeholder={theme.pending ? "The agent will fill this in — or write it yourself now." : undefined} />
          </Field>
        </div>
        <DialogFooter>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={pending || !name.trim() || !prompt.trim()} onClick={save}>
            {pending ? "Saving…" : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
