"use client";

import { useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { LineTabs, Tabs, TabsList, TabsTrigger, Textarea } from "@/components/ui/form";
import { updateProject } from "@/lib/actions";
import type { Instructions, Project } from "@/lib/supabase/types";

const RULES_MAX = 20000;
const INS_MAX = 2000;
const META: Record<keyof Instructions, { label: string; help: string; used: string }> = {
  common: { label: "Common", help: "Applies to everything Claude writes or renders for this project.", used: "Used in: script drafting and video generation" },
  draft: { label: "Topic & script draft", help: "How to turn a topic into a script: hook, structure, length, caption and hashtags.", used: "Used in: script drafting" },
  video: { label: "Video generation", help: "How the Reel should look and move: on-screen text, subtitles, logo, pacing.", used: "Used in: video generation" },
};

export function RulesForm({ project }: { project: Project }) {
  const [pending, start] = useTransition();
  const [rules, setRules] = useState(project.rules ?? "");
  const [ins, setIns] = useState<Instructions>(normalize(project.instructions));
  const [tab, setTab] = useState<keyof Instructions>("common");
  const [mode, setMode] = useState<"edit" | "preview">("edit");
  const [insMode, setInsMode] = useState<"edit" | "preview">("edit");
  const fileRef = useRef<HTMLInputElement>(null);

  function save() {
    start(async () => {
      const r = await updateProject(project.id, { rules, instructions: ins });
      if (!r.ok) toast.error(r.error);
      else toast.success("Rules and instructions saved");
    });
  }

  function download() {
    const blob = new Blob([rules], { type: "text/markdown" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "CLAUDE.md";
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <div>
            <CardTitle>Project rules</CardTitle>
            <div className="text-xs text-muted">Plain text or Markdown. Paste your project&#39;s CLAUDE.md here. Applied to every script and Reel.</div>
          </div>
          <div className="flex gap-2">
            <Button size="sm" onClick={() => fileRef.current?.click()}>
              Import CLAUDE.md
            </Button>
            <input ref={fileRef} type="file" accept=".md,.txt,text/markdown,text/plain" hidden onChange={async (e) => { const f = e.target.files?.[0]; if (f) setRules((await f.text()).slice(0, RULES_MAX)); }} />
            <Button size="sm" onClick={download} disabled={!rules}>
              Download
            </Button>
          </div>
        </CardHeader>
        <CardBody className="flex flex-col gap-3">
          <Tabs value={mode} onValueChange={(v) => setMode(v as typeof mode)}>
            <TabsList>
              <TabsTrigger value="edit">Edit</TabsTrigger>
              <TabsTrigger value="preview">Preview</TabsTrigger>
            </TabsList>
          </Tabs>
          {mode === "edit" ? (
            <Textarea rows={14} value={rules} onChange={(e) => setRules(e.target.value.slice(0, RULES_MAX))} spellCheck={false} className="font-mono text-[13px]" placeholder={"# Rules for every Reel\n\n## Brand\n- …\n\n## Always\n- …\n\n## Never\n- …"} />
          ) : (
            <Markdown text={rules} />
          )}
          <div className="flex justify-between text-xs text-muted">
            <span>Saved with the project{project.updated_at ? ` · last edited ${new Date(project.updated_at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}` : ""}</span>
            <span className={rules.length > RULES_MAX * 0.95 ? "text-danger-text" : undefined}>{rules.length.toLocaleString()} / {RULES_MAX.toLocaleString()} characters</span>
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader>
          <div>
            <CardTitle>Instructions for Claude</CardTitle>
            <div className="text-xs text-muted">Script drafting uses Common + Topic draft. Video generation uses Common + Video generation.</div>
          </div>
        </CardHeader>
        <CardBody className="flex flex-col gap-3">
          <LineTabs value={tab} onChange={setTab} items={(Object.keys(META) as (keyof Instructions)[]).map((k) => ({ value: k, label: META[k].label }))} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm text-muted">{META[tab].help}</span>
            <Tabs value={insMode} onValueChange={(v) => setInsMode(v as typeof insMode)}>
              <TabsList>
                <TabsTrigger value="edit" className="h-7 px-2.5 text-xs">
                  Edit
                </TabsTrigger>
                <TabsTrigger value="preview" className="h-7 px-2.5 text-xs">
                  Preview
                </TabsTrigger>
              </TabsList>
            </Tabs>
          </div>
          {insMode === "edit" ? (
            <Textarea rows={10} value={ins[tab]} onChange={(e) => setIns((x) => ({ ...x, [tab]: e.target.value.slice(0, INS_MAX) }))} spellCheck={false} className="font-mono text-[13px]" />
          ) : (
            <Markdown text={ins[tab]} />
          )}
          <div className="flex justify-between text-xs text-muted">
            <span>{META[tab].used}</span>
            <span className={ins[tab].length > INS_MAX * 0.95 ? "text-danger-text" : undefined}>{ins[tab].length.toLocaleString()} / {INS_MAX.toLocaleString()} characters</span>
          </div>
        </CardBody>
      </Card>

      <div className="sticky bottom-0 -mx-6 flex items-center justify-end gap-2 border-t border-line bg-card/95 px-6 py-3 backdrop-blur">
        <Button onClick={() => { setRules(project.rules ?? ""); setIns(normalize(project.instructions)); }}>Reset</Button>
        <Button variant="primary" disabled={pending} onClick={save}>
          {pending ? "Saving…" : "Save changes"}
        </Button>
      </div>
    </div>
  );
}

/** Tiny Markdown preview (headings + bullets), matching the canvas's preview mode. */
function Markdown({ text }: { text: string }) {
  if (!text.trim()) return <div className="rounded-md border border-dashed border-line px-4 py-8 text-center text-sm text-faint">Nothing to preview</div>;
  return (
    <div className="rounded-md border border-line bg-[#fafafa] px-4 py-3 text-sm">
      {text.split("\n").map((l, i) => {
        if (!l.trim()) return <div key={i} className="h-2" />;
        if (l.startsWith("# ")) return <div key={i} className="text-lg font-semibold">{l.slice(2)}</div>;
        if (l.startsWith("## ")) return <div key={i} className="mt-2 text-[15px] font-semibold">{l.slice(3)}</div>;
        if (/^\s*[-*] /.test(l)) return <div key={i} className="pl-3">• {l.replace(/^\s*[-*] /, "")}</div>;
        return <div key={i}>{l}</div>;
      })}
    </div>
  );
}

function normalize(i: Partial<Instructions> | null | undefined): Instructions {
  return { common: i?.common ?? "", draft: i?.draft ?? "", video: i?.video ?? "" };
}
