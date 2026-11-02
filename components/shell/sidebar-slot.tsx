"use client";

import { useEffect, useState } from "react";
import { Sidebar } from "@/components/shell/sidebar";
import { createClient, subscribeLive } from "@/lib/supabase/client";
import type { Project } from "@/lib/supabase/types";
import { useCurrentProject } from "@/components/shell/project-context";

/** Sidebar with a live "needs your review" badge (script_ready + needs_discussion + rendered awaiting action). */
export function SidebarSlot({ projects, userEmail, admin }: { projects: Project[]; userEmail: string; admin: boolean }) {
  const { current } = useCurrentProject();
  const [reviewCount, setReviewCount] = useState(0);
  const [logos, setLogos] = useState<Record<string, string>>({});

  // the `uploads` bucket is private → signed URL per project logo (refreshed on every mount)
  useEffect(() => {
    const withLogo = projects.filter((p) => p.logo_path);
    if (!withLogo.length) return;
    let alive = true;
    const sb = createClient();
    Promise.all(withLogo.map(async (p) => [p.id, (await sb.storage.from("uploads").createSignedUrl(p.logo_path!, 3600)).data?.signedUrl] as const)).then((pairs) => {
      if (!alive) return;
      setLogos(Object.fromEntries(pairs.filter(([, url]) => !!url) as [string, string][]));
    });
    return () => {
      alive = false;
    };
  }, [projects]);

  useEffect(() => {
    if (!current) return;
    const sb = createClient();
    let alive = true;
    const load = async () => {
      const { count } = await sb.from("topics").select("id", { count: "exact", head: true }).eq("project_id", current.id).in("status", ["script_ready", "needs_discussion", "rendered"]);
      if (alive) setReviewCount(count ?? 0);
    };
    load();
    const stop = subscribeLive(`review-${current.id}`, (ch) => ch.on("postgres_changes", { event: "*", schema: "public", table: "topics", filter: `project_id=eq.${current.id}` }, load));
    return () => {
      alive = false;
      stop();
    };
  }, [current]);

  return <Sidebar projects={projects} current={current} reviewCount={reviewCount} userEmail={userEmail} logos={logos} admin={admin} />;
}
