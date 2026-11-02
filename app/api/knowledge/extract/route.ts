import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_CHARS = 200_000;

/**
 * A6 — extract text from a knowledge file (PDF / DOCX / MD / TXT / CSV) into knowledge_files.extracted_text,
 * so `ima topics:next` can hand it to Claude. Runs under the operator's session (RLS); the file comes
 * from the private `uploads` bucket.
 */
export async function POST(req: Request) {
  const { id } = (await req.json().catch(() => ({}))) as { id?: string };
  if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });
  const sb = await createClient();
  const { data: file, error } = await sb.from("knowledge_files").select("id,kind,storage_path,name").eq("id", id).single();
  if (error || !file) return NextResponse.json({ error: "file not found" }, { status: 404 });

  if (file.kind === "image") {
    await sb.from("knowledge_files").update({ extracted_text: `[image: ${file.name}]` }).eq("id", id);
    return NextResponse.json({ ok: true, chars: 0, note: "images are listed by name only" });
  }

  const { data: blob, error: dlErr } = await sb.storage.from("uploads").download(file.storage_path);
  if (dlErr || !blob) return NextResponse.json({ error: dlErr?.message ?? "download failed" }, { status: 500 });
  const buf = Buffer.from(await blob.arrayBuffer());

  let text = "";
  try {
    if (file.kind === "pdf") {
      const pdfParse = (await import("pdf-parse")).default;
      text = (await pdfParse(buf)).text;
    } else if (file.kind === "docx") {
      const mammoth = await import("mammoth");
      text = (await mammoth.extractRawText({ buffer: buf })).value;
    } else {
      text = buf.toString("utf8");
    }
  } catch (e) {
    return NextResponse.json({ error: `extraction failed: ${(e as Error).message}` }, { status: 500 });
  }
  text = text.replace(/\r\n/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, MAX_CHARS);
  const { error: upErr } = await sb.from("knowledge_files").update({ extracted_text: text }).eq("id", id);
  if (upErr) return NextResponse.json({ error: upErr.message }, { status: 500 });
  return NextResponse.json({ ok: true, chars: text.length });
}
