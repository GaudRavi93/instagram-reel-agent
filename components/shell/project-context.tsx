"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import type { Project } from "@/lib/supabase/types";

const Ctx = createContext<{ projects: Project[] }>({ projects: [] });

export function ProjectProvider({ projects, children }: { projects: Project[]; children: React.ReactNode }) {
  return <Ctx.Provider value={{ projects }}>{children}</Ctx.Provider>;
}

const LAST_KEY = "ima:last-project";

/**
 * The project named by the URL (/p/<slug>/…). On pages outside a project (/logs, /themes) the last visited
 * project is kept, so the sidebar keeps its Overview / Dashboard / Report / Settings links instead of
 * collapsing to the global items. Falls back to the only project when there is just one.
 */
export function useCurrentProject(): { projects: Project[]; current: Project | null } {
  const { projects } = useContext(Ctx);
  const pathname = usePathname();
  const m = pathname.match(/^\/p\/([^/]+)/);
  const fromUrl = m ? (projects.find((p) => p.slug === decodeURIComponent(m[1])) ?? null) : null;
  const [remembered, setRemembered] = useState<string | null>(null);
  useEffect(() => {
    if (fromUrl) {
      try {
        localStorage.setItem(LAST_KEY, fromUrl.slug);
      } catch {}
      setRemembered(fromUrl.slug);
    } else {
      try {
        setRemembered(localStorage.getItem(LAST_KEY));
      } catch {}
    }
  }, [fromUrl]);
  const current = fromUrl ?? (remembered ? (projects.find((p) => p.slug === remembered) ?? null) : null) ?? (projects.length === 1 ? projects[0] : null);
  return { projects, current };
}
