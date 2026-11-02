"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Film, Image as ImageIcon, Link2, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Select, Tabs, TabsList, TabsTrigger } from "@/components/ui/form";
import { Empty, Tag } from "@/components/ui/table";
import { deleteMedia, updateMediaDescription } from "@/lib/actions";
import { uploadMedia } from "@/components/board/media-picker";
import type { MediaFile, Project } from "@/lib/supabase/types";
import { formatBytes } from "@/lib/utils";

export type CollectionItem = MediaFile & { thumb: string | null; used_in: { id: string; title: string }[] };

export function CollectionGrid({ project, items }: { project: Project; items: CollectionItem[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [kind, setKind] = useState<"all" | "image" | "clip" | "reference_video">("all");
  const [format, setFormat] = useState("all");
  const [sort, setSort] = useState<"new" | "old" | "big" | "name">("new");

  const formats = useMemo(() => [...new Set(items.map((i) => ext(i)))].sort(), [items]);
  const shown = useMemo(
    () =>
      items
        .filter((i) => kind === "all" || i.kind === kind)
        .filter((i) => format === "all" || ext(i) === format)
        .sort((a, b) => (sort === "new" ? b.created_at.localeCompare(a.created_at) : sort === "old" ? a.created_at.localeCompare(b.created_at) : sort === "big" ? (b.size_bytes ?? 0) - (a.size_bytes ?? 0) : a.name.localeCompare(b.name))),
    [items, kind, format, sort],
  );
  const total = items.reduce((a, i) => a + (i.size_bytes ?? 0), 0);
  const count = (k: typeof kind) => (k === "all" ? items.length : items.filter((i) => i.kind === k).length);
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  async function onFiles(list: FileList | null) {
    if (!list?.length) return;
    setUploading(true);
    let ok = 0;
    for (const f of Array.from(list)) {
      try {
        await uploadMedia(project.id, project.slug, f);
        ok++;
      } catch (err) {
        toast.error((err as Error).message);
      }
    }
    setUploading(false);
    if (ok) {
      toast.success(`${ok} file${ok === 1 ? "" : "s"} uploaded — add a one-line description so Claude knows what each shows`);
      router.refresh();
    }
  }

  const uploadButton = (
    <>
      <input ref={fileRef} type="file" accept="image/*,video/*" multiple className="hidden" onChange={(e) => onFiles(e.target.files)} />
      <Button variant="primary" disabled={uploading} onClick={() => fileRef.current?.click()}>
        <Upload size={14} /> {uploading ? "Uploading…" : "Upload"}
      </Button>
    </>
  );

  if (!items.length)
    return (
      <Empty title="No media yet" action={uploadButton}>
        Product screenshots, mockups and short clips Claude can use as backgrounds and B-roll. Describe each one so the right file is picked for the right scene.
      </Empty>
    );

  return (
    <Card>
      <CardHeader>
        <Tabs value={kind} onValueChange={(v) => setKind(v as typeof kind)}>
          <TabsList>
            {(["all", "image", "clip", "reference_video"] as const).map((k) => (
              <TabsTrigger key={k} value={k}>
                {{ all: "All", image: "Images", clip: "Clips", reference_video: "References" }[k]} <span className="ml-1 text-xs text-faint">{count(k)}</span>
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <div className="flex gap-2">
          <Select value={format} onChange={(e) => setFormat(e.target.value)} className="h-9 w-32">
            <option value="all">All formats</option>
            {formats.map((f) => (
              <option key={f} value={f}>
                {f.toUpperCase()}
              </option>
            ))}
          </Select>
          <Select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} className="h-9 w-36">
            <option value="new">Newest first</option>
            <option value="old">Oldest first</option>
            <option value="big">Largest first</option>
            <option value="name">Name</option>
          </Select>
          {uploadButton}
        </div>
      </CardHeader>
      <CardBody>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {shown.map((m) => (
            <figure key={m.id} className="group flex flex-col overflow-hidden rounded-card border border-line bg-[#fafafa]">
              <div className="relative flex aspect-square items-center justify-center overflow-hidden bg-[#1f2a3a] text-white/70">
                {m.kind === "image" && m.thumb ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={m.thumb} alt="" className="h-full w-full object-cover" />
                ) : m.kind === "clip" ? (
                  <Film size={28} />
                ) : m.kind === "reference_video" ? (
                  <Link2 size={28} />
                ) : (
                  <ImageIcon size={28} />
                )}
                <span className="absolute left-2 top-2">
                  <Tag tone={m.kind === "clip" ? "blue" : m.kind === "reference_video" ? "purple" : "green"}>{ext(m).toUpperCase() || (m.source_url ? "LINK" : m.kind)}</Tag>
                </span>
                {m.used_in.length === 0 ? (
                  <button
                    type="button"
                    aria-label={`Delete ${m.name}`}
                    disabled={pending}
                    onClick={() => confirm(`Delete ${m.name}?`) && start(async () => { const r = await deleteMedia(m.id); if (!r.ok) toast.error(r.error); else { toast.success("Deleted"); router.refresh(); } })}
                    className="absolute right-2 top-2 hidden rounded-md bg-white/90 p-1.5 text-danger-text group-hover:block"
                  >
                    <Trash2 size={14} />
                  </button>
                ) : null}
              </div>
              <figcaption className="flex flex-col gap-0.5 px-3 py-2 text-xs">
                <span className="truncate font-medium text-ink" title={m.name}>
                  {m.source_url ? m.source_url.replace(/^https?:\/\//, "") : m.name}
                </span>
                <span className="text-muted">
                  {m.source_url ? "Link" : formatBytes(m.size_bytes)} · {new Date(m.created_at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}
                </span>
                <span className="truncate text-muted" title={m.used_in.map((t) => t.title).join(", ")}>
                  {m.used_in.length ? `Used in: ${m.used_in.map((t) => t.title).join(", ")}` : "Not used yet"}
                </span>
                <DescriptionField id={m.id} value={m.description ?? ""} />
              </figcaption>
            </figure>
          ))}
        </div>
        <div className="mt-4 text-xs text-muted">
          {shown.length} of {items.length} files · {formatBytes(total)} in Storage for {project.name}
        </div>
      </CardBody>
    </Card>
  );
}

function ext(m: MediaFile): string {
  const src = m.storage_path ?? m.name ?? "";
  const e = src.split(".").pop()?.toLowerCase() ?? "";
  return e.length <= 5 && !src.endsWith(e + "/") && src.includes(".") ? e : "";
}

/** One-line "what this shows" — Claude reads it in the script brief to pick media per scene. Saves on blur / Enter. */
function DescriptionField({ id, value }: { id: string; value: string }) {
  const [text, setText] = useState(value);
  const [saved, setSaved] = useState(value);
  const [pending, start] = useTransition();
  function save() {
    if (text.trim() === saved.trim()) return;
    start(async () => {
      const r = await updateMediaDescription(id, text);
      if (!r.ok) toast.error(r.error);
      else setSaved(text);
    });
  }
  return (
    <input
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      placeholder="Describe what this shows…"
      disabled={pending}
      className="mt-1 w-full rounded-md border border-line bg-card px-2 py-1 text-xs text-ink placeholder:text-faint focus:border-primary focus:outline-none"
      title="Claude uses this to pick the right file for a scene"
    />
  );
}
