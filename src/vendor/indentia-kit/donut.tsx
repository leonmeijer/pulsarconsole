"use client";
/**
 * Indentia Kit: donut.
 */
import { useState } from "react";
import { mix } from "./chart-kit.js";

export interface DonutSlice {
  label: string;
  value: number;
  color: string;
}

export interface DonutProps {
  data: DonutSlice[];
  caption?: string;
}

/**
 * Indentia Kit: donut.
 */
export function Donut({ data, caption = "Total visits" }: DonutProps) {
  const [active, setActive] = useState<number | null>(null);
  const total = data.reduce((s, d) => s + d.value, 0);
  const share = (v: number) => (total > 0 ? v / total : 0);
  const R = 70;
  const T = 18;
  const gapDeg = 6;
  const p = (a: number) => (90 + R * Math.cos(a)).toFixed(2) + " " + (90 + R * Math.sin(a)).toFixed(2);
  const arcs: { d: string; color: string; i: number }[] = [];
  for (let i = 0, start = -90; i < data.length; i++) {
    const d = data[i]!;
    const sweep = share(d.value) * 360 - gapDeg;
    const a0 = ((start + gapDeg / 2) * Math.PI) / 180;
    const a1 = ((start + gapDeg / 2 + sweep) * Math.PI) / 180;
    start += share(d.value) * 360;
    arcs.push({ d: sweep > 0 ? "M" + p(a0) + " A" + R + " " + R + " 0 " + (sweep > 180 ? 1 : 0) + " 1 " + p(a1) : "", color: d.color, i });
  }
  const shown = active === null ? null : data[active];
  return (
    <div className="flex w-full flex-wrap items-center gap-6">
      <svg viewBox="0 0 180 180" className="w-40 shrink-0" role="img" aria-label={caption}>
        <circle cx="90" cy="90" r={R} fill="none" style={{ stroke: "var(--fu-track)" }} strokeWidth={T} />
        {arcs.map((a) =>
          a.d ? (
            <path
              key={a.i}
              d={a.d}
              fill="none"
              style={{ stroke: a.color }}
              strokeWidth={active === a.i ? T + 4 : T}
              strokeLinecap="round"
              opacity={active === null || active === a.i ? 1 : 0.35}
              className="cursor-pointer transition-[opacity,stroke-width] duration-150"
              onMouseEnter={() => setActive(a.i)}
              onMouseLeave={() => setActive(null)}
            />
          ) : null,
        )}
        <text x="90" y="86" textAnchor="middle" fontSize="22" fontWeight="500" style={{ fill: "var(--fu-ink)" }}>
          {(shown ? shown.value : total).toLocaleString()}
        </text>
        <text x="90" y="106" textAnchor="middle" fontSize="11" style={{ fill: "var(--fu-muted)" }}>
          {shown ? shown.label : caption}
        </text>
      </svg>
      <ul className="flex min-w-48 flex-1 flex-col gap-2.5">
        {data.map((d, i) => (
          <li key={i + ":" + d.label} className="flex items-center gap-2.5 text-[13px]" onMouseEnter={() => setActive(i)} onMouseLeave={() => setActive(null)}>
            <span className="size-2.5 rounded-[3px]" style={{ background: "linear-gradient(" + mix(d.color, 0.13) + "," + d.color + ")" }} />
            <span className="flex-1 text-fu-body">{d.label}</span>
            <span className="tabular-nums text-fu-muted">{Math.round(share(d.value) * 100)}%</span>
            <span className="w-14 text-right font-medium tabular-nums text-fu-ink">{d.value.toLocaleString()}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
