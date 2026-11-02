"use client";

import { useState } from "react";
import { fmtNum } from "@/lib/analytics";

/**
 * Single-series bar chart (one hue, no legend needed): thin bars with rounded data-ends anchored to the
 * baseline, recessive grid, hover tooltip. Pure SVG, no library.
 */
export function BarChart({ data, height = 160, color = "var(--color-primary, #2f6fed)", label = "views" }: { data: { day: string; value: number }[]; height?: number; color?: string; label?: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 640;
  const padL = 36;
  const padB = 22;
  const padT = 10;
  const innerW = W - padL - 8;
  const innerH = height - padB - padT;
  const max = Math.max(1, ...data.map((d) => d.value));
  const nice = niceMax(max);
  const bw = innerW / Math.max(1, data.length);
  const barW = Math.max(6, Math.min(28, bw * 0.55));
  const y = (v: number) => padT + innerH - (v / nice) * innerH;
  const ticks = [0, nice / 2, nice];
  const every = data.length > 14 ? Math.ceil(data.length / 7) : data.length > 7 ? 2 : 1;
  const total = data.reduce((a, d) => a + d.value, 0);

  return (
    <div className="relative w-full">
      <svg viewBox={`0 0 ${W} ${height}`} className="h-auto w-full" role="img" aria-label={`${label} per day`}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={padL} x2={W - 8} y1={y(t)} y2={y(t)} stroke="currentColor" strokeOpacity={0.08} />
            <text x={padL - 6} y={y(t) + 3} textAnchor="end" fontSize={10} fill="currentColor" fillOpacity={0.55}>
              {fmtNum(t)}
            </text>
          </g>
        ))}
        {data.map((d, i) => {
          const x = padL + i * bw + (bw - barW) / 2;
          const h = Math.max(d.value > 0 ? 3 : 0, y(0) - y(d.value));
          const active = hover === i;
          return (
            <g key={d.day} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <rect x={padL + i * bw} y={padT} width={bw} height={innerH} fill="transparent" />
              {h > 0 ? <path d={roundedTop(x, y(d.value), barW, h, 4)} fill={color} fillOpacity={active ? 1 : 0.85} /> : <line x1={x} x2={x + barW} y1={y(0)} y2={y(0)} stroke={color} strokeOpacity={0.3} />}
              {i % every === 0 ? (
                <text x={padL + i * bw + bw / 2} y={height - 6} textAnchor="middle" fontSize={10} fill="currentColor" fillOpacity={0.55}>
                  {d.day.slice(5).replace("-", "/")}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
      {hover !== null ? (
        <div className="pointer-events-none absolute -top-1 right-0 rounded-md border border-line bg-card px-2 py-1 text-xs shadow-sm">
          <span className="text-muted">{data[hover].day}</span> · <span className="font-medium">{fmtNum(data[hover].value)}</span> {label}
        </div>
      ) : (
        <div className="pointer-events-none absolute -top-1 right-0 text-xs text-muted">{fmtNum(total)} {label} in period</div>
      )}
    </div>
  );
}

function niceMax(v: number): number {
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / p;
  const m = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
  return m * p;
}

function roundedTop(x: number, y: number, w: number, h: number, r: number): string {
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h} V${y + rr} Q${x},${y} ${x + rr},${y} H${x + w - rr} Q${x + w},${y} ${x + w},${y + rr} V${y + h} Z`;
}
