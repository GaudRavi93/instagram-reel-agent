/** Tiny renderer for the daily report's Markdown subset: #/## headings, bullets, pipe tables, **bold**, bare links. */
export function Markdown({ text }: { text: string }) {
  const lines = text.split("\n");
  const out: React.ReactNode[] = [];
  let i = 0;
  let key = 0;
  const inline = (s: string) => {
    const parts = s.split(/(\*\*[^*]+\*\*|https?:\/\/\S+)/g);
    return parts.map((p, j) => {
      if (/^\*\*[^*]+\*\*$/.test(p)) return <strong key={j}>{p.slice(2, -2)}</strong>;
      if (/^https?:\/\//.test(p))
        return (
          <a key={j} href={p} target="_blank" rel="noreferrer">
            {p.replace(/^https?:\/\//, "")}
          </a>
        );
      return p;
    });
  };
  while (i < lines.length) {
    const l = lines[i];
    if (!l.trim()) {
      i++;
      continue;
    }
    if (l.startsWith("# ")) {
      out.push(
        <h2 key={key++} className="text-base font-semibold">
          {inline(l.slice(2))}
        </h2>,
      );
      i++;
    } else if (l.startsWith("## ")) {
      out.push(
        <h3 key={key++} className="mt-3 text-sm font-semibold">
          {inline(l.slice(3))}
        </h3>,
      );
      i++;
    } else if (l.startsWith("|")) {
      const block: string[] = [];
      while (i < lines.length && lines[i].startsWith("|")) block.push(lines[i++]);
      const cells = (r: string) =>
        r
          .trim()
          .replace(/^\||\|$/g, "")
          .split("|")
          .map((c) => c.trim());
      const head = cells(block[0]);
      const body = block.slice(2).map(cells);
      out.push(
        <div key={key++} className="overflow-x-auto">
          <table className="my-1 w-full text-xs">
            <thead>
              <tr>
                {head.map((h, j) => (
                  <th key={j} className={`border-b border-line px-2 py-1 text-left font-medium text-muted ${j > 0 ? "text-right" : ""}`}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {body.map((r, ri) => (
                <tr key={ri}>
                  {r.map((c, j) => (
                    <td key={j} className={`border-b border-line/60 px-2 py-1 ${j > 0 ? "text-right" : ""}`}>
                      {inline(c)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
    } else if (/^\s*[-*]\s+/.test(l)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*[-*]\s+/, ""));
      out.push(
        <ul key={key++} className="my-1 list-disc space-y-0.5 pl-5 text-sm">
          {items.map((it, j) => (
            <li key={j}>{inline(it)}</li>
          ))}
        </ul>,
      );
    } else {
      out.push(
        <p key={key++} className="text-sm">
          {inline(l)}
        </p>,
      );
      i++;
    }
  }
  return <div className="flex flex-col gap-1">{out}</div>;
}
