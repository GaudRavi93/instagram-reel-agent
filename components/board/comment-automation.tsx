"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, Input, PillRadio, Switch, Textarea } from "@/components/ui/form";
import { Tag } from "@/components/ui/table";
import { updateCommentAutomation } from "@/lib/actions";
import type { CommentAutomation } from "@/lib/supabase/types";
import { describeAutomation, parseAutomation, validateAutomation } from "../../agent/instagram/auto-reply-rules";

/**
 * B2f/E8 — per-post comment automation, shown in the Publish and Published popups. Saved on its own
 * (independent of scheduling), so it can be changed before or after the Reel goes out.
 */
export function CommentAutomationCard({ topicId, value, connected }: { topicId: string; value: unknown; connected: boolean }) {
  const [pending, start] = useTransition();
  const [a, setA] = useState<CommentAutomation>(parseAutomation(value));
  const [open, setOpen] = useState(parseAutomation(value).enabled);
  const set = <K extends keyof CommentAutomation>(k: K, v: CommentAutomation[K]) => setA((x) => ({ ...x, [k]: v }));
  const problem = validateAutomation(a);

  const save = () =>
    start(async () => {
      const r = await updateCommentAutomation(topicId, a);
      if (!r.ok) toast.error(r.error ?? "Failed");
      else if (a.enabled) toast.success(`Comment automation on — ${describeAutomation(a)}`);
      else toast.warning("Saved with automation OFF — turn on the switch to send replies");
    });

  return (
    <div className="rounded-card border border-line">
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <div className="flex items-center gap-3">
          <Switch
            checked={a.enabled}
            onCheckedChange={(v) => {
              set("enabled", v);
              if (v) setOpen(true);
            }}
            aria-label="Auto-reply to comments"
          />
          <div>
            <div className="text-sm font-medium">Auto-reply to comments</div>
            <div className="text-xs text-muted">{a.enabled ? describeAutomation(a) : "Off — comments wait for you in the Published popup"}</div>
          </div>
        </div>
        <button type="button" aria-expanded={open} className="text-xs text-primary" onClick={() => setOpen((o) => !o)}>
          {open ? "Hide" : "Settings"}
        </button>
      </div>

      {open ? (
        <div className="flex flex-col gap-3 border-t border-line px-4 py-3 text-sm">
          {!connected ? <div className="rounded-md bg-[#fff7e6] px-3 py-2 text-xs text-[#d46b08]">Instagram is not connected — settings are saved, nothing is sent until it is.</div> : null}
          {!a.enabled ? <div className="rounded-md bg-[#fff7e6] px-3 py-2 text-xs text-[#d46b08]">Automation is <b>off</b> — turn on the switch above, then save, or nothing is sent.</div> : null}
          <Field label="When someone comments">
            <PillRadio
              label="Reply mode"
              value={a.mode}
              onChange={(v) => set("mode", v)}
              options={[
                { value: "reply", label: "Reply under the comment" },
                { value: "dm", label: "Send them a DM" },
              ]}
            />
          </Field>

          {a.mode === "reply" ? (
            <Field label="Public reply" hint="{username} becomes the commenter's name. Posted once per comment, within seconds via webhook." htmlFor={`ca-reply-${topicId}`}>
              <Textarea id={`ca-reply-${topicId}`} rows={2} value={a.reply_text} onChange={(e) => set("reply_text", e.target.value)} />
            </Field>
          ) : (
            <>
              <Field label="DM message" hint="Sent as a private reply to the comment (Instagram allows one per comment, within 7 days)." htmlFor={`ca-dm-${topicId}`}>
                <Textarea id={`ca-dm-${topicId}`} rows={3} value={a.dm_text} onChange={(e) => set("dm_text", e.target.value)} />
              </Field>
              <Field label="Public note under the comment" optional hint="Tells others a DM went out. Leave blank for none." htmlFor={`ca-note-${topicId}`}>
                <Input id={`ca-note-${topicId}`} value={a.dm_public_reply} onChange={(e) => set("dm_public_reply", e.target.value)} placeholder="Sent you a DM 📩" />
              </Field>
              <div className="flex items-center gap-3 rounded-md bg-[#fafafa] px-3 py-2">
                <Switch checked={a.require_follow} onCheckedChange={(v) => set("require_follow", v)} aria-label="Only DM followers" />
                <div>
                  <div className="font-medium">Only DM followers</div>
                  <div className="text-xs text-muted">Non-followers get the message below instead. Once they follow and reply, the DM above goes out automatically.</div>
                </div>
              </div>
              {a.require_follow ? (
                <>
                  <Field label="“Follow first” message" htmlFor={`ca-follow-${topicId}`}>
                    <Textarea id={`ca-follow-${topicId}`} rows={2} value={a.follow_text} onChange={(e) => set("follow_text", e.target.value)} />
                  </Field>
                  <Field label="Reminder if they reply without following" optional hint="Sent once. Leave blank to stay silent until they follow." htmlFor={`ca-remind-${topicId}`}>
                    <Textarea id={`ca-remind-${topicId}`} rows={2} value={a.follow_reminder_text} onChange={(e) => set("follow_reminder_text", e.target.value)} />
                  </Field>
                </>
              ) : null}
            </>
          )}

          <div className="flex items-center gap-2">
            <Button variant="primary" size="sm" disabled={pending || !!problem} onClick={save}>
              {pending ? "Saving…" : a.enabled ? "Save automation" : "Save (off)"}
            </Button>
            {problem ? <Tag tone="red" className="whitespace-normal">{problem}</Tag> : null}
            <span className="text-xs text-faint">Answers live via webhook for 7 days after posting (the cycle is the fallback). Your own comments are never answered.</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}
