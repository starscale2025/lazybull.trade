"use client";

// The promise, what became of it, and under every day the mark that says
// whether what it did on that day had been stamped in time. One x axis for
// both: the marks stand right under the days they are about.

import { useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { brokeOn, isCrypto, lineAt, openOf, type Day, type SealChecked } from "@/lib/studio/proof";
import styles from "./seal.module.css";

const L = 48, R = 16, T = 18;
const pct = (v: number) => { const x = 100 * (Math.exp(v / 1000) - 1); return `${x < 0 ? "−" : "+"}${Math.abs(x).toFixed(Math.abs(x) < 10 ? 1 : 0)}%`; };
const tick = (v: number) => { const x = Math.round(1000 * (Math.exp(v / 1000) - 1)) / 10; return x ? `${x < 0 ? "−" : "+"}${Math.abs(x)}%` : "0%"; };
const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export function Road({ seal, days: rows }: { seal: SealChecked; days: readonly Day[] }) {
  const { card } = seal, coin = isCrypto(card.symbol);
  const svg = useRef<SVGSVGElement>(null);
  const [box, W] = useWide();
  const H = W < 560 ? 320 : 380, B = H - 62, STRIP = H - 40;
  const [at, setAt] = useState<number | null>(null);
  const last = Math.max(0, rows.length - 1);
  const far = Math.min((card.promise.mid.length - 1) * card.promise.step, Math.max(63, Math.ceil(last * 1.12)));
  const broke = useMemo(() => brokeOn(card.promise, rows), [card, rows]);

  const { x, y, lines, ticks } = useMemo(() => {
    const p = card.promise;
    const days = Array.from({ length: 81 }, (_, i) => (far * i) / 80);
    const of = (line: "low" | "mid" | "high") => days.map((d) => lineAt(p, line, d));
    const low = of("low"), mid = of("mid"), high = of("high");
    // Where it breaks is drawn once it has come near it, as in Studio, and then all of it.
    const floor = rows.some((r, i) => r.account < lineAt(p, "mid", i) - 0.55 * p.fall) ? mid.map((v) => v - p.fall) : [];
    const shown = [...low, ...high, ...floor, ...rows.map((r) => r.account), ...rows.map((r) => r.market), 0];
    const a = Math.min(...shown), b = Math.max(...shown), pad = Math.max(8, (b - a) * 0.07);
    const x = (d: number) => L + ((W - L - R) * d) / far;
    const y = (v: number) => B - ((B - T) * (v - (a - pad))) / (b - a + 2 * pad);
    const path = (vs: number[], xs: number[]) => vs.map((v, i) => `${i ? "L" : "M"}${x(xs[i]).toFixed(1)} ${y(v).toFixed(1)}`).join("");
    const k = rows.map((_, i) => i);
    const lines = {
      band: `${path(high, days)}L${[...low].reverse().map((v, i) => `${x(days[80 - i]).toFixed(1)} ${y(v).toFixed(1)}`).join("L")}Z`,
      mid: path(mid, days),
      floor: path(floor, days),
      account: path(rows.map((r) => r.account), k),
      market: path(rows.map((r) => r.market), k),
    };
    // Round steps of the account, in percent.
    const lo = 100 * (Math.exp((a - pad) / 1000) - 1), hi = 100 * (Math.exp((b + pad) / 1000) - 1);
    const ten = 10 ** Math.floor(Math.log10((hi - lo) / 5)), step = Math.max(0.5, [1, 2, 5, 10].map((s) => s * ten).find((s) => (hi - lo) / s <= 5) ?? 10 * ten);
    const ticks: number[] = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) ticks.push(1000 * Math.log(1 + v / 100));
    return { x, y, lines, ticks };
  }, [card, rows, far, W, B]);

  const move = (e: PointerEvent) => {
    const on = svg.current?.getBoundingClientRect();
    if (!on || !rows.length) return;
    const d = Math.round(((((e.clientX - on.left) / on.width) * W - L) / (W - L - R)) * far);
    setAt(Math.max(0, Math.min(last, d)));
  };
  const k = at ?? null, row = k === null ? null : rows[k], wide = Math.max(1.2, Math.min(9, ((W - L - R) / far) * 0.62));
  return (
    <figure ref={box}>
      <svg ref={svg} viewBox={`0 0 ${W} ${H}`} className={styles.road} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)} role="img"
        aria-label={last ? `What it promised and what its simulated account did over ${last} days. It stood at ${pct(rows[last].account)} on the last one.` : "What it promised."}>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="var(--fg)" strokeOpacity={Math.abs(v) < 1e-9 ? 0.22 : 0.07} />
            <text x={L - 8} y={y(v) + 4} textAnchor="end">{tick(v)}</text>
          </g>
        ))}
        <path d={lines.band} fill="var(--fg)" fillOpacity={0.07} />
        <path d={lines.mid} fill="none" stroke="var(--fg-dim)" strokeWidth={1.4} strokeDasharray="2 5" strokeLinecap="round" />
        <path d={lines.floor} fill="none" stroke="var(--bear)" strokeOpacity={0.75} strokeWidth={1.3} />
        <path d={lines.market} fill="none" stroke="var(--fg-faint)" strokeWidth={1.3} />
        <path d={lines.account} fill="none" stroke="var(--brand-ink)" strokeWidth={2.4} strokeLinejoin="round" strokeLinecap="round" />
        {broke !== null && <circle cx={x(broke)} cy={y(rows[broke].account)} r={5} fill="var(--bear)" stroke="var(--bg)" strokeWidth={2} />}
        <g className={styles.days}>
          {/* The first row is the close its count began at, and no day of it: nothing had to be in time for that. */}
          {rows.map((r, i) => i > 0 && (
            <rect key={r.date} x={x(i) - wide / 2} y={STRIP} width={wide} height={18} rx={Math.min(2, wide / 2)} opacity={k === null || k === i ? 1 : 0.55}
              fill={r.inTime ? "var(--brand-ink)" : "transparent"} stroke={r.inTime ? "none" : "var(--fg-faint)"} strokeWidth={r.inTime ? 0 : 0.8} />
          ))}
        </g>
        <text x={L} y={H - 4}>{rows.length ? day(rows[0].date) : day(card.start)}</text>
        {last > far * 0.3 && <text x={x(last)} y={H - 4} textAnchor="end">{day(rows[last].date)}</text>}
        {row && k !== null && (
          <g pointerEvents="none">
            <line x1={x(k)} x2={x(k)} y1={T} y2={STRIP + 18} stroke="var(--fg)" strokeOpacity={0.35} />
            <circle cx={x(k)} cy={y(row.account)} r={4.5} fill="var(--brand-ink)" stroke="var(--bg)" strokeWidth={2} />
          </g>
        )}
      </svg>
      {/* One line that is always there, so nothing moves when a day is pointed at. */}
      <p className="mt-2 min-h-[2.9em] text-[0.8125rem] leading-[1.45] text-fg-dim" aria-live="off">
        {row && k !== null ? (
          <>
            <b className="font-semibold text-fg">{day(row.date)}.</b> Its account stood at <span className="t-data text-brand-ink">{pct(row.account)}</span>, the middle of its promise at{" "}
            <span className="t-data">{pct(lineAt(card.promise, "mid", k))}</span>, the market at <span className="t-data">{pct(row.market)}</span>.{" "}
            {k === 0 ? "Its count began at this close." : !row.inTime ? "The order for this day came too late, so it went by the ones before." : coin ? "The order before it had been stamped within a day, and counts from the next midnight." : `What it did had been stamped before it opened at ${new Date(openOf(row.date)).toISOString().slice(11, 16)} UTC.`}
          </>
        ) : (
          <span className="flex flex-wrap gap-x-5 gap-y-1">
            {last > 0 && <Key color="var(--brand-ink)">its account, simulated</Key>}
            <Key color="var(--fg-dim)" dots>the middle of what it promised, and the band 8 in 10 of its futures stay in</Key>
            {lines.floor && <Key color="var(--bear)">it breaks here</Key>}
            {last > 0 && <Key color="var(--fg-faint)">{card.symbol} itself</Key>}
          </span>
        )}
      </p>
    </figure>
  );
}

/** It is drawn as wide as there is room, so its words keep their size on a phone. */
function useWide() {
  const ref = useRef<HTMLElement>(null);
  const [wide, setWide] = useState(860);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const see = () => setWide(Math.max(280, Math.min(960, Math.round(el.clientWidth))));
    see();
    const eye = new ResizeObserver(see);
    eye.observe(el);
    return () => eye.disconnect();
  }, []);
  return [ref, wide] as const;
}

function Key({ color, dots = false, children }: { color: string; dots?: boolean; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2">
      <svg width="18" height="6" className="shrink-0" aria-hidden><line x1="1" x2="17" y1="3" y2="3" stroke={color} strokeWidth="2" strokeLinecap="round" strokeDasharray={dots ? "1 4" : undefined} /></svg>
      {children}
    </span>
  );
}
