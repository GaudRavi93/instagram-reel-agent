"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

export function SettingsTabs({ slug }: { slug: string }) {
  const pathname = usePathname();
  const base = `/p/${slug}/settings`;
  const items = [
    { href: base, label: "General" },
    { href: `${base}/rules`, label: "Rules & instructions" },
    { href: `${base}/knowledge`, label: "Knowledge base" },
    { href: `${base}/collection`, label: "Collection" },
    { href: `${base}/reels`, label: "Reels" },
  ];
  return (
    <div role="tablist" className="flex gap-6 overflow-x-auto border-b border-line">
      {items.map((it) => {
        const on = pathname === it.href;
        return (
          <Link key={it.href} href={it.href} role="tab" aria-selected={on} className={cn("-mb-px flex h-11 shrink-0 items-center border-b-2 text-sm", on ? "border-primary font-medium text-primary" : "border-transparent text-ink hover:text-primary")}>
            {it.label}
          </Link>
        );
      })}
    </div>
  );
}
