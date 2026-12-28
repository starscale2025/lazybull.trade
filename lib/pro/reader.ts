// Reads a market on every bar size at once: which way each one points, and the
// prices where it turned. Pure maths on the bars the chart itself loads, so what
// the guide says and draws can't be made up. No React, no network, no model.
//
// A level is a price where swings on one or more bar sizes ended. "Turned 5 of 7"
// counts what price did there before. The level was found because price turned
// there, so the count says how it was found and never what comes next.

import type { Bar } from "@/components/pro/chartCore";
import { atr, bollinger, ema, macd, rsi, vwap } from "@/components/pro/indicators";

export const FRAMES = ["1m", "5m", "15m", "1h", "4h", "D", "W", "M"] as const;
export type Tf = (typeof FRAMES)[number];
export const FRAME_NAME: Record<Tf, string> = { "1m": "1 minute", "5m": "5 minutes", "15m": "15 minutes", "1h": "1 hour", "4h": "4 hours", D: "1 day", W: "1 week", M: "1 month" };
const HOUR = 3_600_000, DAY = 24 * HOUR;
const STEP: Record<Tf, number> = { "1m": 60_000, "5m": 300_000, "15m": 900_000, "1h": HOUR, "4h": 4 * HOUR, D: DAY, W: 7 * DAY, M: 31 * DAY };
/** How much a swing on this bar size counts: a turn on a weekly chart took far more trading than one on a minute chart. */
const WEIGHT: Record<Tf, number> = { "1m": 0.3, "5m": 0.5, "15m": 0.8, "1h": 1.2, "4h": 1.7, D: 2.4, W: 3, M: 3.2 };

export type Way = "up" | "down" | "sideways";
export type Swing = { i: number; t: number; p: number; kind: "high" | "low"; size: number };
export type Frame = {
  tf: Tf; bars: number; way: Way;
  /** -4 to 4: price against EMA 20, EMA 20 against EMA 50, the slope, and the swings. */
  score: number;
  swings: "higher" | "lower" | "mixed" | null;
  rsi: number | null; momentum: "rising" | "falling" | null; atr: number | null;
  ema20: number | null; ema50: number | null; ema200: number | null; vwap: number | null;
  /** Where price stands between the low (0) and the high (100) of the last 100 bars. */
  place: number;
  /** The last three finished bars against the twenty before them. */
  volume: number | null;
  /** The Bollinger bands are among the tightest tenth of the last 120 bars. */
  squeeze: boolean;
  /** Price and RSI disagree at the last two swings. */
  divergence: "bullish" | "bearish" | null;
  candle: string | null;
};
export type Level = {
  p: number; lo: number; hi: number;
  side: "support" | "resistance" | "here";
  /** 1 to 100. */
  strength: number;
  frames: Tf[];
  /** Of the times price came to it on `on` bars, how often it turned back. */
  tests: { n: number; turned: number; on: Tf } | null;
  /** It has stopped both falls and rises. */
  both: boolean;
  also: string[];
  /** Away from price, in percent. */
  away: number;
};
export type Line = { kind: "support" | "resistance"; a: { i: number; p: number }; b: { i: number; p: number }; touches: number; now: number };
export type Reading = {
  sym: string; name: string; price: number; at: number;
  frames: Frame[]; missing: Tf[];
  up: number; down: number;
  above: Level[]; below: Level[]; here: Level | null;
  /** An ordinary day's range, in percent of price. */
  day: number | null;
  range: { high: number; low: number } | null;
  busiest: number | null;
  synthetic: boolean; replay: boolean;
  /** Prices that end weeks ago by rule (Indian listings, lib/region.ts). */
  lagged?: boolean;
};

export const cents = (p: number) => { const a = Math.abs(p); return Number(p.toFixed(a >= 1 ? 2 : a >= 0.01 ? 4 : 8)); };
const last = <T,>(a: readonly T[]): T => a[a.length - 1];
const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / (a.length || 1);

/** Only what had finished by then. For bar replay: nothing a trader couldn't have seen that day. */
export const until = (bars: Bar[], tf: Tf, then: number) => bars.filter((b) => b.t + STEP[tf] <= then);
export const endOf = (bar: Bar, tf: Tf) => bar.t + STEP[tf];

/** Bars with a gap or a nonsense price are left out before anything is worked out. */
const sound = (bars: Bar[]) => bars.filter((b) => [b.o, b.h, b.l, b.c].every((x) => Number.isFinite(x) && x > 0) && b.h >= b.l);

/** The turning points: a swing ends once price has come back by `k` average ranges. The newest, unfinished one isn't in it. */
export function swingsOf(bars: Bar[], k = 2): Swing[] {
  const n = bars.length, ranges = atr(bars, 14), usual = mean(bars.map((b) => b.h - b.l)), out: Swing[] = [];
  if (n < 5) return out;
  let dir = 0, hi = 0, lo = 0;
  const put = (i: number, kind: Swing["kind"]) => {
    const p = kind === "high" ? bars[i].h : bars[i].l;
    out.push({ i, t: bars[i].t, p, kind, size: out.length ? Math.abs(p - last(out).p) : 0 });
  };
  for (let i = 1; i < n; i++) {
    const need = k * (ranges[i] ?? usual);
    if (!(need > 0)) continue;
    if (dir >= 0 && bars[i].h >= bars[hi].h) hi = i;
    if (dir <= 0 && bars[i].l <= bars[lo].l) lo = i;
    if (dir >= 0 && hi < i && bars[hi].h - bars[i].l >= need) { put(hi, "high"); dir = -1; lo = i; for (let j = hi + 1; j <= i; j++) if (bars[j].l < bars[lo].l) lo = j; }
    else if (dir <= 0 && lo < i && bars[i].h - bars[lo].l >= need) { put(lo, "low"); dir = 1; hi = i; for (let j = lo + 1; j <= i; j++) if (bars[j].h > bars[hi].h) hi = j; }
  }
  return out;
}

function candleOf(bars: Bar[]): string | null {
  const [p, b] = bars.slice(-3, -1); // the last FINISHED bar, and the one before
  if (!p || !b) return null;
  const span = b.h - b.l, body = Math.abs(b.c - b.o), top = b.h - Math.max(b.o, b.c), foot = Math.min(b.o, b.c) - b.l;
  if (!(span > 0)) return null;
  if (b.c > b.o && p.c < p.o && b.c >= p.o && b.o <= p.c) return "bullish engulfing";
  if (b.c < b.o && p.c > p.o && b.c <= p.o && b.o >= p.c) return "bearish engulfing";
  if (foot > 2 * body && foot > 0.55 * span && top < 0.2 * span) return "long lower wick";
  if (top > 2 * body && top > 0.55 * span && foot < 0.2 * span) return "long upper wick";
  if (body < 0.08 * span) return "doji";
  if (b.h <= p.h && b.l >= p.l) return "inside bar";
  return null;
}

export function readFrame(tf: Tf, given: Bar[]): Frame | null {
  const bars = sound(given).slice(-600), n = bars.length;
  if (n < 30) return null;
  const closes = bars.map((b) => b.c), c = last(closes);
  const e20s = ema(closes, 20), e20 = last(e20s), e50 = last(ema(closes, 50)), e200 = last(ema(closes, 200));
  const r = rsi(closes, 14), a = last(atr(bars, 14)), sw = swingsOf(bars);
  const highs = sw.filter((s) => s.kind === "high").slice(-2), lows = sw.filter((s) => s.kind === "low").slice(-2);

  const before = e20s[n - 6], slope = e20 != null && before != null && a ? (e20 - before) / a : 0;
  // Less than a quarter of an ordinary bar apart is not a direction.
  const side = (x: number, y: number) => (!a || Math.abs(x - y) < a / 4 ? 0 : Math.sign(x - y));
  const turns = highs.length > 1 && lows.length > 1 ? side(highs[1].p, highs[0].p) + side(lows[1].p, lows[0].p) : null;
  const swings = turns === null ? null : turns === 2 ? "higher" : turns === -2 ? "lower" : "mixed";
  const score = (e20 == null ? 0 : side(c, e20)) + (e20 == null || e50 == null ? 0 : side(e20, e50))
    + (slope > 0.25 ? 1 : slope < -0.25 ? -1 : 0) + (swings === "higher" ? 1 : swings === "lower" ? -1 : 0);

  const hist = macd(closes).hist, h1 = hist[n - 1], h0 = hist[n - 2];
  const recent = bars.slice(-100), top = Math.max(...recent.map((b) => b.h)), low = Math.min(...recent.map((b) => b.l));
  const vNow = mean(bars.slice(-4, -1).map((b) => b.v)), vWas = mean(bars.slice(-24, -4).map((b) => b.v));
  const bb = bollinger(closes), widths = closes.map((_, i) => (bb.upper[i] != null && bb.mid[i] ? (bb.upper[i]! - bb.lower[i]!) / bb.mid[i]! : null)).slice(-120).filter((x): x is number => x != null);
  const wNow = last(widths), disagree = (two: Swing[], up: boolean) => {
    const [x, y] = two, rx = x && r[x.i], ry = y && r[y.i];
    // An old pair of swings says nothing about now.
    if (rx == null || ry == null || n - y.i > 30) return false;
    return up ? y.p > x.p && ry < rx - 3 : y.p < x.p && ry > rx + 3;
  };
  return {
    tf, bars: n, way: score >= 2 ? "up" : score <= -2 ? "down" : "sideways", score, swings,
    rsi: last(r) == null ? null : Math.round(last(r)!), momentum: h1 == null || h0 == null || h1 === h0 ? null : h1 > h0 ? "rising" : "falling",
    atr: a ?? null, ema20: e20, ema50: e50, ema200: e200, vwap: STEP[tf] < DAY ? last(vwap(bars)) : null,
    place: top > low ? Math.round(((c - low) / (top - low)) * 100) : 50,
    volume: vWas > 0 && vNow > 0 ? Math.round((vNow / vWas) * 100) / 100 : null,
    squeeze: widths.length >= 60 && widths.filter((w) => w < wNow).length < widths.length / 10,
    divergence: disagree(highs, true) ? "bearish" : disagree(lows, false) ? "bullish" : null,
    candle: candleOf(bars),
  };
}

/** What price did each time it came to a zone: turned back the way it came, or went through. */
export function testsOf(bars: Bar[], lo: number, hi: number): { n: number; turned: number } {
  const ranges = atr(bars, 14), usual = mean(bars.map((b) => b.h - b.l));
  let from = 0, inside = false, n = 0, turned = 0;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i], clear = 0.5 * (ranges[i] ?? usual), side = b.c > hi + clear ? 1 : b.c < lo - clear ? -1 : 0;
    if (from && !inside && b.l <= hi && b.h >= lo) inside = true;
    else if (from && !inside && side === -from) { n++; } // a gap straight over it
    if (side && inside) { n++; if (side === from) turned++; inside = false; }
    if (side) from = side;
  }
  return { n, turned };
}

/** Where most shares changed hands. */
function busiestOf(bars: Bar[], bins = 60): number | null {
  const lo = Math.min(...bars.map((b) => b.l)), hi = Math.max(...bars.map((b) => b.h));
  if (!(hi > lo) || !bars.some((b) => b.v > 0)) return null;
  const at = new Array(bins).fill(0), w = (hi - lo) / bins;
  for (const b of bars) {
    const x = Math.floor((b.l - lo) / w), y = Math.min(bins - 1, Math.floor((b.h - lo) / w));
    for (let k = x; k <= y; k++) at[k] += b.v / (y - x + 1);
  }
  return lo + (at.indexOf(Math.max(...at)) + 0.5) * w;
}

type Point = { p: number; w: number; tf: Tf | null; kind: "high" | "low" | null; also?: string };

export function levelsOf(sets: Partial<Record<Tf, Bar[]>>, price: number): { above: Level[]; below: Level[]; here: Level | null; busiest: number | null } {
  const daily = sets.D && sets.D.length > 20 ? sets.D : null, dayRange = daily ? last(atr(daily, 14)) : null;
  // One width for all bar sizes, or a monthly level would be a band that swallows the chart.
  const tol = Math.max(price * 0.0012, dayRange ? dayRange * 0.3 : price * 0.004);
  const points: Point[] = [];
  for (const tf of FRAMES) {
    const bars = sets[tf];
    if (!bars || bars.length < 30) continue;
    const a = last(atr(bars, 14)) || price * 0.01;
    for (const s of swingsOf(bars)) points.push({ p: s.p, tf, kind: s.kind, w: WEIGHT[tf] * (0.45 + 0.55 * (s.i / bars.length)) * Math.min(1.4, 0.6 + s.size / (10 * a)) });
  }
  let busiest: number | null = null;
  if (daily) {
    const y = daily[daily.length - 2], year = daily.slice(-252);
    points.push({ p: y.h, w: 1, tf: null, kind: "high", also: "the day before’s high" }, { p: y.l, w: 1, tf: null, kind: "low", also: "the day before’s low" });
    if (year.length > 200) points.push(
      { p: Math.max(...year.map((b) => b.h)), w: 2.5, tf: null, kind: "high", also: "one-year high" },
      { p: Math.min(...year.map((b) => b.l)), w: 2.5, tf: null, kind: "low", also: "one-year low" });
    busiest = busiestOf(daily.slice(-126));
    if (busiest) points.push({ p: busiest, w: 1.5, tf: null, kind: null, also: "most traded price in six months" });
  }

  const out: (Level & { rank: number })[] = [];
  let left = points;
  while (left.length && out.length < 60) {
    let best = left[0], most = -1;
    for (const x of left) { const s = left.reduce((n, y) => n + y.w * Math.max(0, 1 - Math.abs(x.p - y.p) / tol), 0); if (s > most) { most = s; best = x; } }
    const near = left.filter((y) => Math.abs(y.p - best.p) <= tol), w = near.reduce((n, y) => n + y.w, 0);
    left = left.filter((y) => Math.abs(y.p - best.p) > tol);
    const frames = FRAMES.filter((tf) => near.some((y) => y.tf === tf));
    // Minute noise, yesterday's edge or a busy price alone is no level; they only add to one.
    if (!near.some((y) => (y.tf && y.tf !== "1m") || y.also?.startsWith("one-year"))) continue;
    const p = near.reduce((n, y) => n + y.p * y.w, 0) / w, pad = tol * 0.2;
    const lo = Math.min(p - pad, ...near.map((y) => y.p)), hi = Math.max(p + pad, ...near.map((y) => y.p));
    // More bar sizes that agree make it stronger, on top of the swings themselves.
    const strength = Math.max(1, Math.round(100 * (1 - Math.exp(-(w * (1 + 0.12 * (frames.length - 1))) / 20))));
    const away = ((p - price) / price) * 100;
    out.push({
      p: cents(p), lo: cents(lo), hi: cents(hi), side: price > hi ? "support" : price < lo ? "resistance" : "here", strength, frames,
      tests: null, both: near.some((y) => y.kind === "high") && near.some((y) => y.kind === "low"), also: near.flatMap((y) => y.also ?? []), away: Math.round(away * 100) / 100,
      rank: strength * Math.exp(-Math.abs(p - price) / (dayRange ? dayRange * 9 : price * 0.12)),
    });
  }
  // The nearest one always, then the ones that matter most.
  const pick = (side: Level["side"], n: number): Level[] => out.filter((l) => l.side === side).sort((a, b) => Math.abs(a.away) - Math.abs(b.away))
    .map((l, k) => ({ ...l, rank: k ? l.rank : Infinity })).sort((a, b) => b.rank - a.rank).slice(0, n)
    .sort((a, b) => Math.abs(a.away) - Math.abs(b.away)).map(({ rank: _, ...l }) => {
      const tests = l.frames.filter((tf) => tf !== "1m" && sets[tf]).map((on) => ({ ...testsOf(sets[on]!, l.lo, l.hi), on })).sort((a, b) => b.n - a.n)[0];
      return { ...l, tests: tests?.n ? tests : null };
    });
  return { above: pick("resistance", 3), below: pick("support", 3), here: pick("here", 1)[0] ?? null, busiest: busiest && cents(busiest) };
}

/** Straight lines that at least three swings touched and no close has broken, on one bar size. */
export function linesOf(given: Bar[]): Line[] {
  const from = Math.max(0, given.length - 300), bars = given.slice(from), n = bars.length, a = last(atr(bars, 14));
  if (n < 40 || !a) return [];
  const all = swingsOf(bars, 1.5), out: Line[] = [];
  for (const kind of ["low", "high"] as const) {
    const pts = all.filter((s) => s.kind === kind).slice(-14), up = kind === "low" ? 1 : -1;
    let best: (Line & { rank: number }) | null = null;
    for (let x = 0; x < pts.length; x++) for (let y = x + 1; y < pts.length; y++) {
      const slope = (pts[y].p - pts[x].p) / (pts[y].i - pts[x].i), at = (i: number) => pts[x].p + slope * (i - pts[x].i);
      if (pts[y].i - pts[x].i < 10) continue;
      let holds = true;
      for (let i = pts[x].i; i < n && holds; i++) holds = up * (bars[i].c - at(i)) > -0.35 * a;
      if (!holds) continue;
      const touches = pts.filter((s) => s.i >= pts[x].i && Math.abs(s.p - at(s.i)) < 0.4 * a).length, rank = touches * 10 + (pts[y].i - pts[x].i) / n;
      // A line price has long left behind isn't worth drawing.
      if (touches < 3 || Math.abs(at(n - 1) - last(bars).c) > 8 * a || (best && best.rank >= rank)) continue;
      best = { kind: kind === "low" ? "support" : "resistance", a: { i: pts[x].i + from, p: cents(pts[x].p) }, b: { i: n - 1 + from, p: cents(at(n - 1)) }, touches, now: cents(at(n - 1)), rank };
    }
    if (best) { const { rank: _, ...line } = best; out.push(line); }
  }
  return out;
}

export function readMarket(o: { sym: string; name?: string; sets: Partial<Record<Tf, Bar[]>>; asked?: readonly Tf[]; price?: number; synthetic?: boolean; replay?: boolean }): Reading | null {
  const sets: Partial<Record<Tf, Bar[]>> = {};
  for (const tf of FRAMES) { const b = o.sets[tf] && sound(o.sets[tf]!); if (b && b.length >= 30) sets[tf] = b.slice(-600); }
  const finest = FRAMES.find((tf) => sets[tf]);
  if (!finest) return null;
  const newest = FRAMES.filter((tf) => sets[tf]).map((tf) => last(sets[tf]!)).reduce((a, b) => (b.t > a.t ? b : a));
  const price = o.price && o.price > 0 ? o.price : newest.c;
  const frames = FRAMES.flatMap((tf) => (sets[tf] ? (readFrame(tf, sets[tf]!) ?? []) : []));
  const day = frames.find((f) => f.tf === "D")?.atr, year = sets.D && sets.D.length > 200 ? sets.D.slice(-252) : null;
  return {
    sym: o.sym, name: o.name || o.sym, price: cents(price), at: newest.t, frames,
    missing: (o.asked ?? FRAMES).filter((tf) => !sets[tf]),
    up: frames.filter((f) => f.way === "up").length, down: frames.filter((f) => f.way === "down").length,
    ...levelsOf(sets, price),
    day: day ? Math.round((day / price) * 1000) / 10 : null,
    range: year && { high: cents(Math.max(...year.map((b) => b.h))), low: cents(Math.min(...year.map((b) => b.l))) },
    synthetic: !!o.synthetic, replay: !!o.replay,
  };
}

// ── in words ────────────────────────────────────────────────────────────────

const LONG: Tf[] = ["D", "W", "M"], SHORT: Tf[] = ["1m", "5m", "15m", "1h", "4h"];
const lean = (r: Reading, of: Tf[]): Way | null => {
  const f = r.frames.filter((x) => of.includes(x.tf)), n = f.reduce((s, x) => s + (x.way === "up" ? 1 : x.way === "down" ? -1 : 0), 0);
  return !f.length ? null : n * 2 >= f.length ? "up" : n * -2 >= f.length ? "down" : "sideways";
};
const SAYS: Record<Way, string> = { up: "up", down: "down", sideways: "sideways" };
export const money = (p: number) => p.toLocaleString("en-US", { minimumFractionDigits: Math.abs(p) >= 1 ? 2 : 4, maximumFractionDigits: Math.abs(p) >= 1 ? 2 : 6 });

/** One line: do the bar sizes agree? */
export function verdict(r: Reading): string {
  const n = r.frames.length, long = lean(r, LONG), short = lean(r, SHORT);
  if (n === 1) return `Only one bar size could be read. It points ${SAYS[r.frames[0].way]}.`;
  if (r.up === n || r.down === n) return `All ${n} time frames point ${r.up ? "up" : "down"}.`;
  if (long && short && long !== short) return `The long view is ${SAYS[long]}, the short one is ${SAYS[short]}.`;
  const most = r.up > r.down ? "up" : r.down > r.up ? "down" : null;
  return most ? `${Math.max(r.up, r.down)} of ${n} time frames point ${most}.` : "The time frames don’t agree on a direction.";
}

export const whereOf = (l: Level) => l.frames.join(", ") || l.also[0] || "";
export const turnedSay = (l: Level) => (l.tests && l.tests.n > 1 ? `turned ${l.tests.turned} of ${l.tests.n}` : null);

/** The whole reading in a few sentences, without any AI. */
export function inWords(r: Reading): string {
  const out = [verdict(r)], up = r.above[0], down = r.below[0];
  const on = (l: Level) => (l.frames.length > 1 ? `, seen on ${l.frames.length} time frames` : l.frames.length ? `, seen on ${FRAME_NAME[l.frames[0]]} bars` : "");
  if (r.here) out.push(`Price is inside a level right now, ${money(r.here.lo)} to ${money(r.here.hi)}.`);
  if (down) out.push(`The nearest support is ${money(down.p)}${on(down)}.`);
  if (up) out.push(`The nearest resistance is ${money(up.p)}${on(up)}.`);
  if (!up) out.push("Nothing in these bars turned price above here.");
  const odd = r.frames.findLast((f) => f.divergence && f.tf !== "1m" && f.tf !== "5m");
  if (odd) out.push(`On ${FRAME_NAME[odd.tf]} bars, price and RSI disagree: the last move had less force behind it than the one before.`);
  if (r.lagged) out.push(`These prices end on ${new Date(r.at).toISOString().slice(0, 10)}, not today.`);
  if (r.replay) out.push("This uses only the bars up to the replay.");
  if (r.synthetic) out.push("These are practice prices, not the market’s.");
  return out.join(" ");
}

/** What the model gets: every number it may use, and nothing it has to work out. */
export function forModel(r: Reading) {
  const px = (x: number | null) => (x == null ? undefined : cents(x));
  const level = (l: Level) => ({ price: l.p, zone: [l.lo, l.hi], strength: l.strength, on: l.frames, away_pct: l.away, ...(l.tests ? { came: l.tests.n, turned_back: l.tests.turned, counted_on: l.tests.on } : {}), ...(l.both ? { was_support_and_resistance: true } : {}), ...(l.also.length ? { also: l.also } : {}) });
  return {
    symbol: r.sym, name: r.name, price: r.price, last_bar: new Date(r.at).toISOString().slice(0, 16),
    ...(r.synthetic ? { PRACTICE_PRICES: "made up by the site, not the market" } : {}), ...(r.lagged ? { OLD_PRICES: "they end at last_bar, not today" } : {}), ...(r.replay ? { REPLAY: "bars end where the replay stands; later ones are hidden from you too" } : {}),
    agreement: verdict(r), ordinary_day_range_pct: r.day, one_year: r.range, most_traded_price: r.busiest,
    time_frames: r.frames.map((f) => ({
      tf: f.tf, trend: f.way, trend_score: f.score, swings: f.swings, rsi: f.rsi, macd: f.momentum, ema20: px(f.ema20), ema50: px(f.ema50), ema200: px(f.ema200), vwap: px(f.vwap), avg_bar_range: px(f.atr),
      place_in_last_100_bars_pct: f.place, volume_vs_usual: f.volume, ...(f.squeeze ? { bands_very_tight: true } : {}), ...(f.divergence ? { rsi_divergence: f.divergence } : {}), ...(f.candle ? { last_finished_candle: f.candle } : {}),
    })),
    ...(r.missing.length ? { no_data_for: r.missing } : {}),
    price_is_inside: r.here ? level(r.here) : undefined, resistance_nearest_first: r.above.map(level), support_nearest_first: r.below.map(level),
  };
}
