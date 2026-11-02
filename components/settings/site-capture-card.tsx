"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Select, Switch } from "@/components/ui/form";
import { Tag } from "@/components/ui/table";
import { updateSiteCapture } from "@/lib/actions";
import type { Project } from "@/lib/supabase/types";

/**
 * C16 — Settings → Live site capture: the brand's own web app, a demo login and the pages to capture.
 * Right before a render the Mac signs in, screenshots + records each page and attaches the files to the Reel.
 * The password is write-only: stored encrypted, never shown again.
 */
export function SiteCaptureCard({ project }: { project: Project }) {
  const [pending, start] = useTransition();
  const [url, setUrl] = useState(project.site_url ?? "");
  const [loginPath, setLoginPath] = useState(project.site_login_path ?? "/login");
  const [pages, setPages] = useState((project.site_pages ?? ["/"]).join(", "));
  const [viewport, setViewport] = useState<"mobile" | "desktop">(project.site_viewport === "desktop" ? "desktop" : "mobile");
  const [clip, setClip] = useState(project.site_clip_seconds ?? 6);
  const [auto, setAuto] = useState(project.site_auto_capture !== false);
  const [email, setEmail] = useState(project.site_email ?? "");
  const [password, setPassword] = useState("");
  const [clearPw, setClearPw] = useState(false);
  const pwSet = !!project.site_password_set && !clearPw;
  const on = !!url.trim();

  const save = () =>
    start(async () => {
      const r = await updateSiteCapture(project.id, {
        site_url: url,
        site_login_path: loginPath,
        site_pages: pages.split(","),
        site_viewport: viewport,
        site_clip_seconds: Number(clip) || 6,
        site_auto_capture: auto,
        site_email: email,
        site_password: password || undefined,
        clear_password: clearPw,
      });
      if (!r.ok) return void toast.error(r.error);
      setPassword("");
      toast.success(on ? "Live site capture saved — the next render captures these pages" : "Live site capture off");
    });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Live site capture</CardTitle>
        <Tag tone={on ? (pwSet || password ? "green" : "orange") : "gray"}>{on ? (pwSet || password ? "On" : "Password missing") : "Off"}</Tag>
      </CardHeader>
      <CardBody className="flex flex-col gap-4 text-sm">
        <p className="text-muted">Before each render the Mac signs in to your app, takes a screenshot and a short scrolling clip of these pages and uses them in the Reel, so it always shows the current product. Use a demo account with sample data.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="App URL" hint="Blank = off." htmlFor="sc-url">
            <Input id="sc-url" type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://app.example.com" />
          </Field>
          <Field label="Login path" htmlFor="sc-login">
            <Input id="sc-login" value={loginPath} onChange={(e) => setLoginPath(e.target.value)} placeholder="/login" />
          </Field>
          <Field label="Demo account email" htmlFor="sc-email">
            <Input id="sc-email" type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Field label="Demo account password" hint={pwSet ? "Stored encrypted. Type a new one to replace it." : "Stored encrypted on save; never shown again."} htmlFor="sc-pw">
            <div className="flex gap-2">
              <Input id="sc-pw" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder={pwSet ? "••••••••" : ""} />
              {pwSet ? (
                <Button type="button" onClick={() => setClearPw(true)} title="Forget the stored password on save">
                  Clear
                </Button>
              ) : null}
            </div>
          </Field>
          <Field label="Pages to capture" hint="Comma-separated paths. A topic can pick its own with “capture: /week, /year” in its description." htmlFor="sc-pages" className="sm:col-span-2">
            <Input id="sc-pages" value={pages} onChange={(e) => setPages(e.target.value)} placeholder="/, /week, /year" />
          </Field>
          <Field label="Viewport" hint="Mobile portrait fits a Reel; desktop for wide layouts." htmlFor="sc-vp">
            <Select id="sc-vp" value={viewport} onChange={(e) => setViewport(e.target.value as "mobile" | "desktop")}>
              <option value="mobile">Mobile (430 × 932, 2×)</option>
              <option value="desktop">Desktop (1440 × 900)</option>
            </Select>
          </Field>
          <Field label="Clip length (seconds)" hint="3–15; a slow scroll down and back." htmlFor="sc-clip">
            <Input id="sc-clip" type="number" min={3} max={15} value={clip} onChange={(e) => setClip(Number(e.target.value))} />
          </Field>
        </div>
        <div className="flex items-center gap-3 rounded-md bg-[#fafafa] px-3 py-2">
          <Switch checked={auto} onCheckedChange={setAuto} aria-label="Capture automatically before renders" />
          <div>
            <div className="font-medium">Capture automatically before renders</div>
            <div className="text-xs text-muted">For topics without media of their own. Off = only topics that ask with “capture:” (or `ima site:capture`).</div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="primary" disabled={pending} onClick={save}>
            {pending ? "Saving…" : "Save site capture"}
          </Button>
          <span className="text-xs text-faint">
            Test from the Mac: <code>npm run ima --silent -- site:capture --project {project.slug} --stills</code>
          </span>
        </div>
      </CardBody>
    </Card>
  );
}
