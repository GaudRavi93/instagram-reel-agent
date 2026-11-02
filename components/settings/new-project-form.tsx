"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/form";
import { createProject } from "@/lib/actions";
import { slugify } from "@/lib/utils";

/** A4b — first screen for a new account (and "New project" in the switcher): name → slug → Settings. */
export function NewProjectForm({ first }: { first: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [tagline, setTagline] = useState("");
  const effectiveSlug = slugTouched ? (slug.trim() ? slugify(slug) : "") : name.trim() ? slugify(name) : "";

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    start(async () => {
      const r = await createProject({ name, slug: effectiveSlug, tagline });
      if (!r.ok) return void toast.error(r.error);
      toast.success(`${name.trim()} created — now add the rules, voice and Instagram account`);
      router.push(`/p/${r.data!.slug}/settings`);
      router.refresh();
    });
  };

  return (
    <Card className="max-w-[640px]">
      <CardBody>
        <form onSubmit={submit} className="flex flex-col gap-4">
          {first ? <p className="text-sm text-muted">A project is one brand with its own Instagram account, rules, topics and Reels. You can add more later from the switcher in the sidebar.</p> : null}
          <Field label="Brand name" htmlFor="np-name">
            <Input id="np-name" autoFocus required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. ByDesign" />
          </Field>
          <Field label="Slug" hint={effectiveSlug ? `Folder and URL name: /p/${effectiveSlug}` : "Filled in from the brand name — letters, numbers and dashes."} htmlFor="np-slug">
            <Input
              id="np-slug"
              value={slugTouched ? slug : effectiveSlug}
              onChange={(e) => {
                setSlugTouched(true);
                setSlug(e.target.value);
              }}
              placeholder="bydesign"
            />
          </Field>
          <Field label="Tagline" optional hint="One line about the product; used in captions and scripts." htmlFor="np-tagline">
            <Input id="np-tagline" value={tagline} onChange={(e) => setTagline(e.target.value)} placeholder="Plan your whole year in one place" />
          </Field>
          <div className="flex items-center gap-2">
            <Button type="submit" variant="primary" disabled={pending || !name.trim() || !effectiveSlug}>
              {pending ? "Creating…" : "Create project"}
            </Button>
            {!first ? (
              <Button type="button" onClick={() => router.back()}>
                Cancel
              </Button>
            ) : null}
          </div>
        </form>
      </CardBody>
    </Card>
  );
}
