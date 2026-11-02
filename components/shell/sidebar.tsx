"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Activity, BarChart3, ChevronsUpDown, Home, Kanban, LogOut, Palette, Plus, SlidersHorizontal } from "lucide-react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import type { Project } from "@/lib/supabase/types";
import { cn, initials } from "@/lib/utils";
import { signOut } from "@/lib/actions";

export function Sidebar({ projects, current, reviewCount, userEmail, logos = {}, admin = true }: { projects: Project[]; current: Project | null; reviewCount: number; userEmail: string; logos?: Record<string, string>; admin?: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const base = current ? `/p/${current.slug}` : "";

  const nav = current
    ? [
        { href: base, label: "Overview", icon: Home, exact: true },
        { href: `${base}/dashboard`, label: "Dashboard", icon: Kanban, badge: reviewCount },
        { href: `${base}/report`, label: "Report", icon: BarChart3 },
        ...(admin ? [{ href: "/logs", label: "Logs", icon: Activity }] : []),
      ]
    : admin
      ? [{ href: "/logs", label: "Logs", icon: Activity }]
      : [];

  const isActive = (href: string, exact?: boolean) => (exact ? pathname === href : pathname === href || pathname.startsWith(href + "/"));

  return (
    <aside className="sticky top-0 flex h-screen w-[232px] shrink-0 flex-col gap-4 overflow-y-auto border-r border-line bg-card px-3 py-4 max-md:static max-md:h-auto max-md:w-full max-md:flex-row max-md:flex-wrap max-md:items-center max-md:overflow-visible">
      <div className="flex items-center gap-2.5 px-2 py-1">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary">
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="#fff"><path d="M7 4.5v15l12-7.5z" /></svg>
        </div>
        <div className="flex flex-col leading-tight">
          <span className="text-[15px] font-semibold">Reels Agent</span>
          <span className="text-xs text-muted">Instagram marketing</span>
        </div>
      </div>

      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <button type="button" className="flex h-11 items-center justify-between gap-2 rounded-lg border border-line-strong bg-card px-3 text-left hover:border-primary">
            <span className="flex min-w-0 items-center gap-2">
              <ProjectBadge project={current} logo={current ? logos[current.id] : undefined} />
              <span className="flex min-w-0 flex-col leading-tight">
                <span className="truncate font-medium">{current?.name ?? "Choose a project"}</span>
                <span className="truncate text-xs text-muted">{current?.ig_username ? `@${current.ig_username}` : current ? "Instagram not connected" : `${projects.length} projects`}</span>
              </span>
            </span>
            <ChevronsUpDown size={14} className="shrink-0 text-muted" />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content align="start" sideOffset={6} className="z-50 w-[208px] rounded-lg border border-line bg-card p-1 shadow-[0_6px_16px_rgba(0,0,0,0.08)]">
            {projects.map((p) => (
              <DropdownMenu.Item key={p.id} onSelect={() => router.push(`/p/${p.slug}`)} className={cn("flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm outline-none hover:bg-black/5 data-[highlighted]:bg-black/5", p.id === current?.id && "bg-primary-soft text-primary")}>
                <ProjectBadge project={p} logo={logos[p.id]} />
                <span className="truncate">{p.name}</span>
                {p.status === "paused" ? <span className="ml-auto text-xs text-muted">paused</span> : null}
              </DropdownMenu.Item>
            ))}
            <DropdownMenu.Separator className="my-1 h-px bg-line" />
            <DropdownMenu.Item onSelect={() => router.push("/projects/new")} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm outline-none hover:bg-black/5 data-[highlighted]:bg-black/5">
              <Plus size={14} /> New project
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>

      <nav aria-label="Main" className="flex flex-col gap-1 max-md:flex-row">
        {nav.map((n) => (
          <Link
            key={n.href}
            href={n.href}
            aria-current={isActive(n.href, n.exact) ? "page" : undefined}
            className={cn("flex h-10 items-center gap-2.5 rounded-lg px-3 text-ink hover:bg-black/[0.04]", isActive(n.href, n.exact) && "bg-primary-soft font-medium text-primary hover:bg-primary-soft")}
          >
            <n.icon size={16} />
            {n.label}
            {n.badge ? <span className="ml-auto flex h-5 min-w-5 items-center justify-center rounded-full bg-danger px-1.5 text-xs text-white">{n.badge}</span> : null}
          </Link>
        ))}
      </nav>

      <div className="mt-auto flex flex-col gap-1 max-md:mt-0 max-md:flex-row">
        <div className="px-3 text-xs text-muted max-md:hidden">Settings</div>
        {current ? (
          <Link href={`${base}/settings`} aria-current={isActive(`${base}/settings`) ? "page" : undefined} className={cn("flex h-10 items-center gap-2.5 rounded-lg px-3 text-ink hover:bg-black/[0.04]", isActive(`${base}/settings`) && "bg-primary-soft font-medium text-primary")}>
            <SlidersHorizontal size={16} className="shrink-0" /> <span className="truncate">Project settings</span>
          </Link>
        ) : null}
        <Link href="/themes" aria-current={isActive("/themes") ? "page" : undefined} className={cn("flex h-10 items-center gap-2.5 rounded-lg px-3 text-ink hover:bg-black/[0.04]", isActive("/themes") && "bg-primary-soft font-medium text-primary")}>
          <Palette size={16} className="shrink-0" /> <span className="truncate">Reel themes</span> <span className="ml-auto shrink-0 whitespace-nowrap text-[11px] text-muted">{admin ? "All projects" : "Shared"}</span>
        </Link>
      </div>

      <div className="flex items-center gap-2.5 border-t border-line px-2 pt-3 max-md:border-0 max-md:pt-0">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary text-[13px] font-semibold text-white">{initials(userEmail.split("@")[0].replace(/[._-]/g, " ")) || "OP"}</span>
        <div className="flex min-w-0 flex-col leading-tight">
          <span className="truncate font-medium">{userEmail.split("@")[0]}</span>
          <span className="text-xs text-muted">{admin ? "Admin" : "Operator"}</span>
        </div>
        <form action={signOut} className="ml-auto">
          <button type="submit" aria-label="Sign out" className="rounded-md p-1.5 text-muted hover:bg-black/5 hover:text-ink">
            <LogOut size={14} />
          </button>
        </form>
      </div>
    </aside>
  );
}

/** 24 px brand mark: the uploaded logo when there is one, else the initials on the soft-blue tile. */
function ProjectBadge({ project, logo }: { project: Project | null; logo?: string }) {
  if (project && logo) {
    return (
      <span className="flex h-6 w-6 shrink-0 items-center justify-center overflow-hidden rounded-md border border-line bg-white">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={logo} alt="" className="h-full w-full object-contain p-[2px]" />
      </span>
    );
  }
  return <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[#f0f5ff] text-xs font-semibold text-[#1d39c4]">{project ? initials(project.name) : "+"}</span>;
}
