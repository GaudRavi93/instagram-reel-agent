"use client";

import { useRef, useState } from "react";
import { Film, Image as ImageIcon, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import type { MediaFile, MediaUsage } from "@/lib/supabase/types";
import { Field, Select } from "@/components/ui/form";
import { cn, formatBytes } from "@/lib/utils";

const MAX_MB = 100;

/** Uploads to the private `uploads` bucket (<slug>/collection/…) and creates media_files rows (A6). */
export async function uploadMedia(projectId: string, slug: string, file: File): Promise<MediaFile> {
  if (file.size > MAX_MB * 1024 * 1024) throw new Error(`${file.name} is over ${MAX_MB} MB`);
  const sb = createClient();
  const isVideo = file.type.startsWith("video/");
  if (!isVideo && !file.type.startsWith("image/")) throw new Error(`${file.name}: only images and video clips`);
  const safe = file.name.replace(/[^A-Za-z0-9._-]+/g, "-");
  const path = `${slug}/collection/${crypto.randomUUID().slice(0, 8)}-${safe}`;
  const { error: upErr } = await sb.storage.from("uploads").upload(path, file, { contentType: file.type, upsert: false });
  if (upErr) throw new Error(upErr.message);
  const { data, error } = await sb
    .from("media_files")
    .insert({ project_id: projectId, kind: isVideo ? "clip" : "image", name: file.name, storage_path: path, mime_type: file.type, size_bytes: file.size })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return data as MediaFile;
}

export function MediaPicker({
  projectId,
  slug,
  library,
  selected,
  onChange,
  usage,
  onUsage,
}: {
  projectId: string;
  slug: string;
  library: MediaFile[];
  selected: MediaFile[];
  onChange: (files: MediaFile[]) => void;
  usage: MediaUsage;
  onUsage: (u: MediaUsage) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [showLibrary, setShowLibrary] = useState(false);
  const selectedIds = new Set(selected.map((m) => m.id));
  const collection = library.filter((m) => (m.kind === "image" || m.kind === "clip") && !selectedIds.has(m.id));

  async function addFiles(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    const added: MediaFile[] = [];
    for (const f of Array.from(files)) {
      try {
        added.push(await uploadMedia(projectId, slug, f));
      } catch (e) {
        toast.error((e as Error).message);
      }
    }
    setBusy(false);
    if (added.length) onChange([...selected, ...added]);
  }

  return (
    <div className="flex flex-col gap-3 rounded-card border border-line p-4">
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium">
          Media to use in the Reel <span className="font-normal text-muted">(optional)</span>
        </span>
        <span className="text-xs text-muted">{selected.length} attached</span>
      </div>

      {selected.length ? (
        <ul className="flex flex-wrap gap-2">
          {selected.map((m) => (
            <li key={m.id} className="flex items-center gap-2 rounded-md border border-line bg-[#fafafa] py-1 pl-2 pr-1 text-xs">
              {m.kind === "clip" ? <Film size={12} className="text-muted" /> : <ImageIcon size={12} className="text-muted" />}
              <span className="max-w-[160px] truncate">{m.name}</span>
              <span className="text-faint">{formatBytes(m.size_bytes)}</span>
              <button type="button" aria-label={`Remove ${m.name}`} onClick={() => onChange(selected.filter((x) => x.id !== m.id))} className="rounded p-0.5 text-muted hover:bg-black/5 hover:text-ink">
                <X size={12} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            addFiles(e.dataTransfer.files);
          }}
          className={cn("flex min-w-[220px] flex-1 flex-col items-center gap-1 rounded-card border border-dashed border-line-strong px-4 py-4 text-sm text-muted hover:border-primary hover:text-primary", busy && "opacity-60")}
        >
          <Upload size={16} />
          <span>{busy ? "Uploading…" : "Click or drag images / clips here"}</span>
          <span className="text-xs text-faint">JPG, PNG, MP4, MOV · up to {MAX_MB} MB each</span>
        </button>
        <input ref={inputRef} type="file" accept="image/*,video/mp4,video/quicktime,video/webm" multiple hidden onChange={(e) => addFiles(e.target.files)} />
        {collection.length ? (
          <button type="button" onClick={() => setShowLibrary((v) => !v)} className="rounded-card border border-line px-3 text-sm text-muted hover:border-primary hover:text-primary">
            {showLibrary ? "Hide collection" : `From collection (${collection.length})`}
          </button>
        ) : null}
      </div>

      {showLibrary && collection.length ? (
        <ul className="grid max-h-40 grid-cols-2 gap-1 overflow-y-auto">
          {collection.map((m) => (
            <li key={m.id}>
              <button type="button" onClick={() => onChange([...selected, m])} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-black/5">
                {m.kind === "clip" ? <Film size={12} className="text-muted" /> : <ImageIcon size={12} className="text-muted" />}
                <span className="truncate">{m.name}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <Field label="How to use the media" hint={usageHint[usage]}>
        <Select value={usage} onChange={(e) => onUsage(e.target.value as MediaUsage)}>
          <option value="auto">Let Claude decide</option>
          <option value="background">Background for every scene</option>
          <option value="broll">Full-screen B-roll between scenes</option>
          <option value="last_scene">Last scene only</option>
        </Select>
      </Field>
    </div>
  );
}

const usageHint: Record<MediaUsage, string> = {
  auto: "Claude places the files where they fit the script best.",
  background: "Media sits behind the headline on every scene, darkened for contrast.",
  broll: "A 1.5 s full-screen clip of each file is cut between scenes.",
  last_scene: "Media appears only on the closing / CTA scene.",
};
