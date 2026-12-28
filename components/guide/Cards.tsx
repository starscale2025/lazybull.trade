"use client";

// What the guide shows under its words: a stock read on every time frame, several
// stocks side by side, and a paper trade that waits for a yes.
import { ArrowUpRight, Crosshair, Eraser } from "lucide-react";
import { FRAMES, FRAME_NAME, money, turnedSay, verdict, whereOf, type Level, type Reading, type Way } from "@/lib/pro/reader";
import type { StagedTrade } from "@/lib/pro/voice/types";
import css from "./Guide.module.css";

const WAY: Record<Way, string> = { up: "points up", down: "points down", sideways: "goes sideways" };
function Arrow({ way }: { way?: Way }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden data-way={way ?? "none"} className={css.arrow}>
      <path d={way === "up" ? "M3 12 13 4M7 4h6v6" : way === "down" ? "M3 4l10 8M7 12h6V6" : way ? "M2 8h12M10 4l4 4-4 4" : "M5 8h6"} />
    </svg>
  );
}
const far = (n: number) => `${n > 0 ? "+" : "−"}${Math.abs(n).toFixed(Math.abs(n) < 10 ? 1 : 0)}%`;

export function ReadingCard({ r, marked, busy, onFrame, onMark, frame }: {
  r: Reading; marked?: boolean; busy?: boolean; /** the bar size on the chart, when it is this stock's */ frame?: string;
  onFrame?: (tf: string) => void; onMark?: (on: boolean) => void;
}) {
  const Row = ({ l }: { l: Level }) => (
    <li data-side={l.side} title={[l.also.join(", "), turnedSay(l) && `Price ${turnedSay(l)} times it came here, on ${FRAME_NAME[l.tests!.on]} bars`].filter(Boolean).join(". ")}>
      <b>{money(l.p)}</b>
      <span className={css.force} role="img" aria-label={`strength ${l.strength} of 100`}><i style={{ width: `${Math.max(6, l.strength)}%` }} /></span>
      <span className={css.on}>{whereOf(l)}</span>
      <em>{far(l.away)}</em>
    </li>
  );
  const only = r.frames.length === 1;
  return (
    <section className={css.card} aria-label={`${r.name}, read on ${r.frames.length} time frames`}>
      <header><b>{r.name}</b>{r.name !== r.sym && <span>{r.sym}</span>}<strong>{money(r.price)}</strong></header>
      <p className={css.verdict}>{verdict(r)}</p>
      <ol className={css.frames}>{FRAMES.map((tf) => {
        const f = r.frames.find((x) => x.tf === tf), say = f ? `${FRAME_NAME[tf]}: ${WAY[f.way]}${f.rsi === null ? "" : `, RSI ${f.rsi}`}` : `${FRAME_NAME[tf]}: no prices`;
        return <li key={tf}>{onFrame && f && !only
          ? <button type="button" title={say} aria-label={`${say}. Show it`} aria-pressed={frame === tf} onClick={() => onFrame(tf)}><Arrow way={f.way} />{tf}</button>
          : <span title={say} data-none={!f || undefined}><Arrow way={f?.way} /><span className="sr-only">{say}</span><span aria-hidden>{tf}</span></span>}</li>;
      })}</ol>
      {r.above.length + r.below.length > 0 && (
        <ol className={css.ladder}>
          {[...r.above].reverse().map((l) => <Row key={l.p} l={l} />)}
          <li className={css.price}><span>{r.here ? `Price, inside a level (${money(r.here.lo)} to ${money(r.here.hi)})` : "Price"}</span><b>{money(r.price)}</b></li>
          {r.below.map((l) => <Row key={l.p} l={l} />)}
        </ol>
      )}
      <footer>
        {onMark && <button type="button" disabled={busy} onClick={() => onMark(!marked)}>{marked ? <><Eraser size={14} aria-hidden />Take them off</> : <><Crosshair size={14} aria-hidden />Mark on the chart</>}</button>}
        <p>{r.synthetic ? "Practice prices, made by the site." : r.replay ? "Only the bars up to the replay." : r.missing.length ? `No prices for ${r.missing.join(", ")}.` : "Bar: how often, and on how many time frames, price turned there."}</p>
      </footer>
    </section>
  );
}

/** Each stock between its nearest support and its nearest resistance. */
export function ScanCard({ rows, onOpen }: { rows: Reading[]; onOpen: (sym: string) => void }) {
  return (
    <section className={`${css.card} ${css.scan}`} aria-label={`${rows.length} stocks compared`}>
      <div className={css.scanHead} aria-hidden><span>Stock</span><span>Day</span><span>Week</span><span>Support to resistance</span></div>
      <ul>{rows.map((r) => {
        const way = (tf: string) => r.frames.find((f) => f.tf === tf)?.way, lo = r.below[0]?.p, hi = r.above[0]?.p;
        const at = lo && hi ? Math.min(100, Math.max(0, ((r.price - lo) / (hi - lo)) * 100)) : null;
        return (
          <li key={r.sym}><button type="button" onClick={() => onOpen(r.sym)} aria-label={`Open ${r.name}. By day it ${WAY[way("D") ?? "sideways"]}, by week it ${WAY[way("W") ?? "sideways"]}.`}>
            <span><b>{r.sym}</b><small>{money(r.price)}</small></span>
            <Arrow way={way("D")} /><Arrow way={way("W")} />
            <span className={css.between}>
              <small>{lo ? money(lo) : "none"}</small>
              <i>{at !== null && <u style={{ left: `${at}%` }} />}</i>
              <small>{hi ? money(hi) : "none"}</small>
            </span>
            <ArrowUpRight size={14} aria-hidden />
          </button></li>);
      })}</ul>
      <p className={css.under}>Levels from day and week bars. Press a stock to open it.</p>
    </section>
  );
}

export function TradeCard({ t, onPlace, onDrop }: { t: StagedTrade; onPlace: () => void; onDrop: () => void }) {
  return (
    <section className={`${css.card} ${css.trade}`} aria-label="A paper trade that waits for your yes">
      <p className={css.verdict}>{t.side === "buy" ? "Buy" : "Sell"} {t.qty.toLocaleString("en-US")} {t.sym}</p>
      <p className={css.sum}>{t.orderType === "limit" ? `Limit at ${money(t.estPrice)}` : `At the market, about ${money(t.estPrice)}`}. Together about {money(t.estValue)} paper dollars.</p>
      <div><button type="button" className={css.yes} onClick={onPlace}>Place it on paper</button><button type="button" onClick={onDrop}>Cancel</button></div>
    </section>
  );
}
