"use client";

import { useState } from "react";
import Link from "next/link";
import { Clapperboard, Play } from "lucide-react";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/form";
import { Empty, Tag } from "@/components/ui/table";
import type { TopicBoardRow } from "@/lib/supabase/types";
import { columnFor, fmtWhen } from "@/components/board/columns";

type Filter = "all" | "rendered" | "scheduled" | "published" | "expired";

export function ReelsList({ slug, reels }: { slug: string; reels: TopicBoardRow[] }) {
  const [filter, setFilter] = useState<Filter>("all");
  const [playing, setPlaying] = useState<string | null>(null);
  const bucket = (t: TopicBoardRow): Filter => (t.status === "publishing" ? "scheduled" : (["rendered", "scheduled", "published", "expired"].includes(t.status) ? (t.status as Filter) : "rendered"));
  const shown = reels.filter((t) => filter === "all" || bucket(t) === filter);
  const count = (f: Filter) => (f === "all" ? reels.length : reels.filter((t) => bucket(t) === f).length);
  const fmt = (n: number | null | undefined) => (n === null || n === undefined ? "—" : Intl.NumberFormat("en", { notation: "compact" }).format(n));

  if (!reels.length) return <Empty title="No Reels yet">Rendered Reels appear here once an approved script has been produced. They are kept for 7 days after publishing.</Empty>;

  return (
    <Card>
      <CardHeader>
        <Tabs value={filter} onValueChange={(v) => setFilter(v as Filter)}>
          <TabsList>
            {(["all", "rendered", "scheduled", "published", "expired"] as Filter[]).map((f) => (
              <TabsTrigger key={f} value={f} className="capitalize">
                {f} <span className="ml-1 text-xs text-faint">{count(f)}</span>
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <span className="text-xs text-muted">Videos are deleted 7 days after publishing; stats stay.</span>
      </CardHeader>
      <CardBody>
        {!shown.length ? <p className="py-6 text-center text-sm text-muted">{filter === "all" ? "No Reels yet." : `No ${filter} Reels.`}</p> : null}
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {shown.map((t) => {
            const col = columnFor(t.status);
            const expired = t.status === "expired" || !!t.video_deleted_at;
            return (
              <figure key={t.id} className="flex flex-col overflow-hidden rounded-card border border-line bg-[#fafafa]">
                <div className="relative aspect-[9/16] overflow-hidden bg-[#101828]">
                  {playing === t.id && t.video_url ? (
                    <video src={t.video_url} poster={t.cover_url ?? undefined} controls autoPlay className="h-full w-full object-cover" />
                  ) : (
                    <button type="button" disabled={!t.video_url || expired} onClick={() => setPlaying(t.id)} className="group relative h-full w-full" aria-label={`Play ${t.title}`}>
                      {t.cover_url && !expired ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={t.cover_url} alt="" className="h-full w-full object-cover" />
                      ) : (
                        <span className="flex h-full w-full items-center justify-center text-white/40">
                          <Clapperboard size={32} />
                        </span>
                      )}
                      {!expired && t.video_url ? (
                        <span className="absolute inset-0 flex items-center justify-center bg-black/20 opacity-0 transition-opacity group-hover:opacity-100">
                          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-white/90 text-ink">
                            <Play size={18} />
                          </span>
                        </span>
                      ) : null}
                      {expired ? <span className="absolute inset-x-2 bottom-2 rounded-md bg-black/70 px-2 py-1 text-center text-[11px] text-white">Video deleted after 7 days</span> : null}
                      {t.duration_s ? <span className="absolute right-2 top-2 rounded-md bg-black/70 px-1.5 py-0.5 text-[11px] text-white">{Math.round(t.duration_s)} s</span> : null}
                    </button>
                  )}
                </div>
                <figcaption className="flex flex-col gap-1 px-3 py-2 text-xs">
                  <span className="truncate font-medium text-ink" title={t.title}>
                    {t.title}
                  </span>
                  <span className="flex items-center gap-2">
                    <Tag tone={col.tone}>{col.name}</Tag>
                    <span className="truncate text-muted">
                      {t.status === "rendered" ? `Rendered ${t.rendered_at ? new Date(t.rendered_at).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : ""}` : t.status === "scheduled" || t.status === "publishing" ? `Posts ${fmtWhen(t.publish_at, "")}` : t.published_at ? `Published ${new Date(t.published_at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}` : ""}
                    </span>
                  </span>
                  <span className="text-muted">{t.views !== null ? `${fmt(t.views)} views` : t.status === "published" ? "First insights in 24 h" : t.status === "rendered" ? "Waiting to publish" : "—"}</span>
                  {t.permalink ? (
                    <a href={t.permalink} target="_blank" rel="noreferrer" className="truncate">
                      Open on Instagram ↗
                    </a>
                  ) : (
                    <Link href={`/p/${slug}/dashboard`} className="text-muted hover:text-primary">
                      Open on the board
                    </Link>
                  )}
                </figcaption>
              </figure>
            );
          })}
        </div>
      </CardBody>
    </Card>
  );
}
