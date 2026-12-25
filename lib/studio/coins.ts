// The coins on /studio, flipped for real in the visitor's browser.
//
// LazyBull Studio comes with an example strategy that knows nothing: every
// fifteen trading days it flips a coin. Heads, it holds the market until the
// next flip; tails, it stays out. Its lucky number starts Python's random
// numbers, and 6008 was kept because it did best of the first 20,000 on the
// app's made-up market. This file flips those same coins: the same generator
// (MT19937, seeded as Python seeds it), the same prices, the same costs. So the
// white line on the page is the line the app draws, not one like it
// (__tests__/studio-download.test.ts holds the two together).

import { DAYS, PACKED } from "./regime-switch";

/** Trading days between two flips. */
export const EVERY = 15;
/** One deal of coins. */
export const DEAL = 20_000;
export const FLIPS = Math.ceil(DAYS / EVERY);

// What an order costs, as the app has it: a fee and slippage, each side.
const FEE = 3e-4;
const SLIP = 2e-4;
const BUY = -Math.log((1 + SLIP) * (1 + FEE));
const SELL = Math.log((1 - SLIP) * (1 - FEE));

/* ── the market ─────────────────────────────────────────────────────────── */

/** `close`: the log of each day's close against the first. `fill`: the log of the open at which flip b's order was filled. */
const { close, fill } = (() => {
  const raw = atob(PACKED);
  const step = (i: number) => ((raw.charCodeAt(2 * i) | (raw.charCodeAt(2 * i + 1) << 8)) << 16) >> 16;
  const close = new Float64Array(DAYS);
  const fill = new Float64Array(FLIPS);
  for (let d = 0, at = 0; d < DAYS; d++) close[d] = (at += step(d)) / 1e5;
  for (let b = 0; b < FLIPS; b++) fill[b] = close[b * EVERY] + step(DAYS + b) / 1e5;
  return { close, fill };
})();
/** What the market did from one flip's open to the next one's, and from the last to the end. */
const leg = Float64Array.from(fill, (at, b) => (b + 1 < FLIPS ? fill[b + 1] : close[DAYS - 1]) - at);

/* ── Python's coin ──────────────────────────────────────────────────────── */

const N = 624;
const M = 397;
/** The state every whole-number seed starts from: init_genrand(19650218). */
const BASE = (() => {
  const mt = new Uint32Array(N);
  mt[0] = 19650218;
  for (let i = 1; i < N; i++) mt[i] = Math.imul(1812433253, mt[i - 1] ^ (mt[i - 1] >>> 30)) + i;
  return mt;
})();
const mt = new Uint32Array(N);

/**
 * The first flips of `random.Random(lucky)`, 1 for heads: `random() < 0.5`.
 * Python makes one such number from two of the generator's, and whether it is
 * under a half is decided by the top bit of the first.
 */
export function flips(lucky: number, out: Uint8Array = new Uint8Array(FLIPS)): Uint8Array {
  mt.set(BASE);
  let prev = mt[0];
  let i = 1;
  for (let k = N; k; k--) {
    prev = mt[i] = (mt[i] ^ Math.imul(prev ^ (prev >>> 30), 1664525)) + lucky;
    if (++i >= N) {
      mt[0] = prev;
      i = 1;
    }
  }
  for (let k = N - 1; k; k--) {
    prev = mt[i] = (mt[i] ^ Math.imul(prev ^ (prev >>> 30), 1566083941)) - i;
    if (++i >= N) {
      mt[0] = prev;
      i = 1;
    }
  }
  mt[0] = 0x80000000;
  const last = 2 * out.length - 1;
  for (let k = 0; k < last; k++) {
    let y = (mt[k] & 0x80000000) | (mt[k + 1] & 0x7fffffff);
    mt[k] = mt[k < N - M ? k + M : k + M - N] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0);
    if (k & 1) continue;
    y = mt[k];
    y ^= y >>> 11;
    y ^= (y << 7) & 0x9d2c5680;
    y ^= (y << 15) & 0xefc60000;
    out[k >> 1] = y >= 0 ? 1 : 0;
  }
  return out;
}

/* ── one coin's account ─────────────────────────────────────────────────── */

const spare = new Uint8Array(FLIPS);

/** What one unit became with this coin, by the last close. */
export function ending(lucky: number): number {
  const f = flips(lucky, spare);
  let sum = 0;
  let held = 0;
  for (let b = 0; b < FLIPS; b++) {
    if (f[b] !== held) sum += (held = f[b]) ? BUY : SELL;
    if (held) sum += leg[b];
  }
  return Math.exp(sum);
}

/* ── all of them, as light ──────────────────────────────────────────────── */

/**
 * Where thousands of accounts went, counted cell by cell: `w` columns across
 * the ten years, `h` rows. `zero` is the row an account starts on, `unit` the
 * rows that a factor of e takes. Laid out column after column.
 */
export class Plume {
  readonly seen: Float32Array;
  /** The next coin to flip. */
  next: number;
  /** The best so far: its lucky number, and the log of what it made of one unit. */
  best = { coin: -1, sum: -Infinity };
  private readonly flip: Int16Array;
  private readonly rise: Float32Array;
  private readonly ends: Int32Array;

  constructor(
    readonly w: number,
    readonly h: number,
    readonly zero: number,
    readonly unit: number,
    readonly first = 0,
  ) {
    this.next = first;
    this.seen = new Float32Array(w * h);
    this.flip = new Int16Array(w);
    this.rise = new Float32Array(w);
    this.ends = new Int32Array(FLIPS);
    for (let c = 0; c < w; c++) {
      const day = Math.round((c * (DAYS - 1)) / (w - 1));
      // The order of a flip is filled at the next open, so that day's close still belongs to the flip before.
      const b = day ? Math.floor((day - 1) / EVERY) : -1;
      this.flip[c] = b;
      if (b >= 0) {
        this.rise[c] = close[day] - fill[b];
        this.ends[b] = c + 1;
      }
    }
    for (let b = 1; b < FLIPS; b++) if (!this.ends[b]) this.ends[b] = this.ends[b - 1];
  }

  get count() {
    return this.next - this.first;
  }

  /** Flip the next `n` coins and leave their light. */
  add(n: number) {
    const { w, h, zero, unit, seen, rise, ends } = this;
    for (; n > 0; n--) {
      const coin = this.next++;
      const f = flips(coin, spare);
      let sum = 0;
      let held = 0;
      let c = 0;
      let was = zero;
      while (c < w && this.flip[c] < 0) seen[c++ * h + (zero | 0)] += 1;
      for (let b = 0; b < FLIPS; b++) {
        if (f[b] !== held) sum += (held = f[b]) ? BUY : SELL;
        for (const end = ends[b]; c < end; c++) {
          const row = zero - (held ? sum + rise[c] : sum) * unit;
          // From the row it was on to the row it is on now, one unit of light in all.
          let lo = was < row ? was | 0 : row | 0;
          let hi = was < row ? row | 0 : was | 0;
          was = row;
          if (hi < 0 || lo >= h) continue;
          const share = 1 / (hi - lo + 1);
          if (lo < 0) lo = 0;
          if (hi >= h) hi = h - 1;
          for (let at = c * h + lo, to = c * h + hi; at <= to; at++) seen[at] += share;
        }
        if (held) sum += leg[b];
      }
      if (sum > this.best.sum) this.best = { coin, sum };
    }
  }

  /** One coin's row in every column, for a line of its own. */
  trace(coin: number): Float32Array {
    const { w, zero, unit, rise, ends } = this;
    const f = flips(coin, spare);
    const rows = new Float32Array(w).fill(zero);
    let sum = 0;
    let held = 0;
    let c = 0;
    while (c < w && this.flip[c] < 0) c++;
    for (let b = 0; b < FLIPS; b++) {
      if (f[b] !== held) sum += (held = f[b]) ? BUY : SELL;
      for (; c < ends[b]; c++) rows[c] = zero - (held ? sum + rise[c] : sum) * unit;
      if (held) sum += leg[b];
    }
    return rows;
  }
}
