import { Dot } from "@/components/ui/table";

/** Top bar: breadcrumb + scheduler heartbeat (R12: red when the last run is > 2 h old). */
export function Header({ crumbs, lastRunAt, right }: { crumbs: string[]; lastRunAt: string | null; right?: React.ReactNode }) {
  const ageH = lastRunAt ? (Date.now() - new Date(lastRunAt).getTime()) / 3_600_000 : null;
  const stale = ageH === null || ageH > 2;
  return (
    <header className="sticky top-0 z-20 flex min-h-16 flex-wrap items-center gap-3 border-b border-line bg-card px-6 py-2">
      <div className="flex items-center gap-2 text-muted">
        {crumbs.map((c, i) => (
          <span key={i} className="contents">
            {i > 0 ? <span>/</span> : null}
            <span className={i === crumbs.length - 1 ? "text-ink" : undefined}>{c}</span>
          </span>
        ))}
      </div>
      <div className="ml-auto flex items-center gap-3">
        {right}
        <span className={`flex items-center gap-2 text-xs ${stale ? "rounded-md bg-[#fff2f0] px-2 py-1 text-danger-text" : "text-muted"}`}>
          <Dot color={stale ? "#ff4d4f" : "#52c41a"} />
          {ageH === null ? "Scheduler has never run" : stale ? `No run for ${ageH.toFixed(0)} h — is the Mac awake?` : "Scheduler online on this Mac"}
        </span>
      </div>
    </header>
  );
}

export function PageTitle({ title, description, children }: { title: string; description?: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-xl font-semibold leading-[1.4]">{title}</h1>
        {description ? <p className="mt-1 text-muted">{description}</p> : null}
      </div>
      {children ? <div className="flex flex-wrap items-center gap-2">{children}</div> : null}
    </div>
  );
}
