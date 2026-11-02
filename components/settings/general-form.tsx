"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Select, Switch } from "@/components/ui/form";
import { Tag } from "@/components/ui/table";
import { disconnectInstagram, updateProject } from "@/lib/actions";
import { createClient } from "@/lib/supabase/client";
import type { Project, Theme } from "@/lib/supabase/types";
import { initials } from "@/lib/utils";
import { SiteCaptureCard } from "@/components/settings/site-capture-card";

export interface IgConnectConfig {
  ok: boolean;
  mode: "facebook" | "instagram";
  missing: string[];
  redirectUri: string;
}
export type IgConnectResult = { kind: "connected"; user: string } | { kind: "error"; message: string } | null;

export function GeneralForm({ project, themes, igConfig, igResult }: { project: Project; themes: Theme[]; igConfig: IgConnectConfig; igResult: IgConnectResult }) {
  const [pending, start] = useTransition();
  const [p, setP] = useState(project);
  const [slots, setSlots] = useState((project.posting_times ?? ["18:00"]).join(", "));
  const [banned, setBanned] = useState((project.banned_words ?? []).join(", "));
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const logoRef = useRef<HTMLInputElement>(null);
  const set = <K extends keyof Project>(k: K, v: Project[K]) => setP((x) => ({ ...x, [k]: v }));

  // the `uploads` bucket is private: fetch a short-lived signed URL for the saved logo on every load
  useEffect(() => {
    if (!project.logo_path) return;
    let alive = true;
    createClient()
      .storage.from("uploads")
      .createSignedUrl(project.logo_path, 3600)
      .then(({ data }) => alive && setLogoUrl(data?.signedUrl ?? null));
    return () => {
      alive = false;
    };
  }, [project.logo_path]);

  async function uploadLogo(file: File | undefined) {
    if (!file) return;
    if (!/image\/(svg\+xml|png|jpeg|webp)/.test(file.type)) return toast.error("Logo must be SVG, PNG, JPG or WebP");
    const sb = createClient();
    const path = `${project.slug}/brand/logo${file.name.slice(file.name.lastIndexOf("."))}`;
    const { error } = await sb.storage.from("uploads").upload(path, file, { contentType: file.type, upsert: true });
    if (error) return toast.error(error.message);
    const { data: signed } = await sb.storage.from("uploads").createSignedUrl(path, 3600);
    setLogoUrl(signed?.signedUrl ? `${signed.signedUrl}&v=${Date.now()}` : null);
    set("logo_path", path);
    toast.success("Logo uploaded — remember to save");
  }

  function save() {
    const posting_times = slots
      .split(",")
      .map((s) => s.trim())
      .filter((s) => /^\d{2}:\d{2}$/.test(s));
    if (!posting_times.length) return toast.error("Default slot must be HH:MM (e.g. 18:00, 12:30)");
    start(async () => {
      const r = await updateProject(project.id, {
        name: p.name,
        visual_identity: { ...(p.visual_identity ?? {}), primary_color: normHex(p.visual_identity?.primary_color), secondary_color: normHex(p.visual_identity?.secondary_color) },
        tagline: p.tagline,
        website_url: p.website_url,
        default_cta: p.default_cta,
        default_theme_id: p.default_theme_id,
        voice_id: p.voice_id,
        logo_path: p.logo_path,
        approval_mode: p.approval_mode,
        auto_upload: p.auto_upload,
        posting_times,
        max_posts_per_day: p.max_posts_per_day,
        banned_words: banned.split(",").map((s) => s.trim()).filter(Boolean),
        keep_local_video: p.keep_local_video,
        status: p.status,
      });
      if (!r.ok) toast.error(r.error);
      else toast.success("Settings saved");
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Product content</CardTitle>
        </CardHeader>
        <CardBody className="grid gap-6 md:grid-cols-[180px_1fr]">
          <div className="flex flex-col items-start gap-2">
            <div className="flex h-20 w-20 items-center justify-center overflow-hidden rounded-xl border border-line bg-[#f0f5ff] text-xl font-semibold text-[#1d39c4]">
               {/* eslint-disable-next-line @next/next/no-img-element -- signed Supabase URL, not an optimizable asset */}
              {logoUrl ? <img src={logoUrl} alt="" className="h-full w-full object-contain" /> : initials(p.name)}
            </div>
            <Button size="sm" onClick={() => logoRef.current?.click()}>
              Upload logo
            </Button>
            <input ref={logoRef} type="file" accept="image/svg+xml,image/png,image/jpeg,image/webp" hidden onChange={(e) => uploadLogo(e.target.files?.[0])} />
            <span className="text-xs text-muted">SVG or PNG, transparent{p.logo_path ? " · uploaded" : ""}</span>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Brand / product name" htmlFor="g-name">
              <Input id="g-name" value={p.name} onChange={(e) => set("name", e.target.value)} />
            </Field>
            <Field label="Tagline" htmlFor="g-tag">
              <Input id="g-tag" value={p.tagline ?? ""} onChange={(e) => set("tagline", e.target.value)} placeholder="[YOUR TAGLINE]" />
            </Field>
            <Field label="Website / CTA link" htmlFor="g-url">
              <Input id="g-url" type="url" value={p.website_url ?? ""} onChange={(e) => set("website_url", e.target.value)} placeholder="https://" />
            </Field>
            <Field label="Default CTA line" htmlFor="g-cta">
              <Input id="g-cta" value={p.default_cta ?? ""} onChange={(e) => set("default_cta", e.target.value)} placeholder="Book a free 15-min audit · link in bio" />
            </Field>
            <Field label="Brand colours" hint="Primary (headlines, bars) and accent (emphasised words). Blank = the theme's own palette.">
              <div className="flex gap-2">
                <ColorInput id="g-primary" value={p.visual_identity?.primary_color ?? ""} onChange={(v) => set("visual_identity", { ...(p.visual_identity ?? {}), primary_color: v })} placeholder="#2F5BFF" />
                <ColorInput id="g-accent" value={p.visual_identity?.secondary_color ?? ""} onChange={(v) => set("visual_identity", { ...(p.visual_identity ?? {}), secondary_color: v })} placeholder="#7C4DFF" />
              </div>
            </Field>
            <Field
              label={
                <span className="flex items-center justify-between">
                  Default Reel theme
                  <Link href="/themes" className="text-xs font-normal">
                    Manage themes
                  </Link>
                </span>
              }
            >
              <Select value={p.default_theme_id ?? ""} onChange={(e) => set("default_theme_id", e.target.value || null)}>
                <option value="">— choose —</option>
                {themes.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="ElevenLabs voice ID" hint="From `npm run ima -- voices` (premade voices work on the free plan)." htmlFor="g-voice">
              <Input id="g-voice" value={p.voice_id ?? ""} onChange={(e) => set("voice_id", e.target.value)} placeholder="nPczCjzI2devNBz1zQrb" className="font-mono" />
            </Field>
            <Field label="Banned words" hint="Comma-separated. The script validator rejects any script that uses them." className="sm:col-span-2" htmlFor="g-banned">
              <Input id="g-banned" value={banned} onChange={(e) => setBanned(e.target.value)} placeholder="guaranteed, cheap, best in the world" />
            </Field>
          </div>
        </CardBody>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Automation</CardTitle>
          </CardHeader>
          <CardBody className="grid gap-4 sm:grid-cols-2">
            <Field label="Approval mode">
              <Select value={p.approval_mode} onChange={(e) => set("approval_mode", e.target.value as Project["approval_mode"])}>
                <option value="manual">Manual review</option>
                <option value="auto">Auto-accept</option>
              </Select>
            </Field>
            <Field label="Auto-upload" hint="Publish rendered Reels at their publish time without asking.">
              <div className="flex h-10 items-center gap-3">
                <Switch aria-label="Auto-upload" checked={p.auto_upload} onCheckedChange={(v) => set("auto_upload", v)} /> <span>{p.auto_upload ? "On" : "Off"}</span>
              </div>
            </Field>
            <Field label="Default slot(s)" hint={`HH:MM in ${p.timezone}, comma-separated`} htmlFor="g-slots">
              <Input id="g-slots" value={slots} onChange={(e) => setSlots(e.target.value)} placeholder="18:00" />
            </Field>
            <Field label="Max posts / day" htmlFor="g-max">
              <Input id="g-max" type="number" min={1} max={25} value={p.max_posts_per_day} onChange={(e) => set("max_posts_per_day", Math.max(1, Math.min(25, Number(e.target.value) || 1)))} />
            </Field>
            <Field label="Keep local video after 7 days" hint="Storage copy is always deleted on day 7 (R8).">
              <div className="flex h-10 items-center gap-3">
                <Switch aria-label="Keep local video after 7 days" checked={p.keep_local_video} onCheckedChange={(v) => set("keep_local_video", v)} /> <span>{p.keep_local_video ? "Keep" : "Delete"}</span>
              </div>
            </Field>
            <Field label="Project status">
              <Select value={p.status} onChange={(e) => set("status", e.target.value as Project["status"])}>
                <option value="active">Active</option>
                <option value="paused">Paused — skipped by the agent</option>
                <option value="archived">Archived — hidden</option>
              </Select>
            </Field>
          </CardBody>
        </Card>

        <InstagramCard project={project} config={igConfig} result={igResult} />
      </div>

      <SiteCaptureCard project={project} />

      <div className="sticky bottom-0 -mx-6 flex items-center justify-end gap-2 border-t border-line bg-card/95 px-6 py-3 backdrop-blur">
        <Button
          onClick={() => {
            setP(project);
            setSlots((project.posting_times ?? ["18:00"]).join(", "));
            setBanned((project.banned_words ?? []).join(", "));
          }}
        >
          Reset
        </Button>
        <Button variant="primary" disabled={pending} onClick={save}>
          {pending ? "Saving…" : "Save changes"}
        </Button>
      </div>
    </div>
  );
}

/** B5a — Instagram section: connect (OAuth dialog), reconnect, disconnect, token expiry. */
function InstagramCard({ project, config, result }: { project: Project; config: IgConnectConfig; result: IgConnectResult }) {
  const [pending, start] = useTransition();
  const days = project.ig_token_expires_at ? Math.max(0, Math.round((new Date(project.ig_token_expires_at).getTime() - Date.now()) / 86_400_000)) : null;
  const warn = days !== null && days <= 7;
  useEffect(() => {
    if (result?.kind === "connected") toast.success(`Instagram connected as @${result.user}`);
    if (result?.kind === "error") toast.error(`Instagram connect failed: ${result.message}`);
  }, [result]);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Instagram</CardTitle>
        {project.ig_user_id ? <Tag tone={warn ? "orange" : "green"}>{warn ? "Token expiring" : "Connected"}</Tag> : <Tag tone="gray">Not connected</Tag>}
      </CardHeader>
      <CardBody className="flex flex-col gap-2 text-sm">
        {project.ig_user_id ? (
          <>
            <div className="font-medium">@{project.ig_username}</div>
            <div className="text-muted">
              {days !== null ? `Token expires in ${days} day${days === 1 ? "" : "s"} · renewed automatically by the agent cycle when under 7 days` : "Token expiry unknown"}
              {project.ig_connected_at ? ` · connected ${new Date(project.ig_connected_at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}` : ""}
            </div>
            {warn ? <div className="rounded-md bg-[#fff7e6] px-3 py-2 text-xs text-[#d46b08]">If the automatic renewal fails you will get an alert — Reconnect here to get a fresh 60-day token.</div> : null}
          </>
        ) : (
          <p className="text-muted">Connect the professional Instagram account this brand posts to. Reels are published with its token; insights and comments are read with it.</p>
        )}
        {result?.kind === "error" ? <div className="rounded-md bg-[#fff2f0] px-3 py-2 text-xs text-danger-text">{result.message}</div> : null}
        {!config.ok ? (
          <div className="rounded-md bg-[#fff7e6] px-3 py-2 text-xs text-[#d46b08]">
            Add to <code>.env</code> before connecting: {config.missing.join(", ")} — see <code>docs/META_SETUP.md</code>. Restart <code>npm run dev</code> afterwards.
          </div>
        ) : null}
        <div className="mt-2 flex flex-wrap gap-2">
          <Button asChild variant={project.ig_user_id ? "default" : "primary"} className={!config.ok ? "pointer-events-none opacity-50" : undefined}>
            <a href={config.ok ? `/api/instagram/login?project=${project.id}` : undefined} aria-disabled={!config.ok}>
              {project.ig_user_id ? "Reconnect" : "Connect Instagram"}
            </a>
          </Button>
          {project.ig_user_id ? (
            <Button
              variant="danger"
              disabled={pending}
              onClick={() => {
                if (!confirm("Disconnect Instagram? Scheduled posts will wait until you reconnect.")) return;
                start(async () => {
                  const r = await disconnectInstagram(project.id);
                  if (r.ok) toast.success("Instagram disconnected");
                  else toast.error(r.error);
                });
              }}
            >
              Disconnect
            </Button>
          ) : null}
        </div>
        <p className="text-xs text-faint">{config.mode === "facebook" ? "Signs in with Facebook and uses the Instagram account linked to your Page." : "Signs in with Instagram."}</p>
      </CardBody>
    </Card>
  );
}

function normHex(v?: string): string | undefined {
  const t = (v ?? "").trim();
  if (!t) return undefined;
  const h = t.startsWith("#") ? t : `#${t}`;
  return /^#[0-9a-fA-F]{6}$/.test(h) ? h.toUpperCase() : undefined;
}

function ColorInput({ id, value, onChange, placeholder }: { id: string; value: string; onChange: (v: string) => void; placeholder: string }) {
  const valid = /^#?[0-9a-fA-F]{6}$/.test(value.trim());
  return (
    <div className="flex flex-1 items-center gap-2">
      <input type="color" aria-label={`${id} picker`} value={valid ? (value.startsWith("#") ? value : `#${value}`) : placeholder} onChange={(e) => onChange(e.target.value.toUpperCase())} className="h-9 w-10 cursor-pointer rounded-md border border-line bg-card p-0.5" />
      <Input id={id} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className={!value || valid ? "" : "border-danger"} />
    </div>
  );
}
