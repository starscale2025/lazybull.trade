// Checking a proof: what LazyBull Studio hands out when somebody wants to show
// that a strategy was written down before its days happened.
//
// The file holds seals, the orders each strategy gave after each day, and one
// stamp of ours. It holds no results, because nothing it said about them would
// be believed. What the page shows is worked out here:
//
//   1. the stamp was signed by us, and is about this list of seals
//   2. each seal still says what it said when it was stamped
//   3. its orders are the ones that were stamped, in this field and for this
//      seal. There is only one story of them: the register lets a field go on,
//      and never go back (stamp.ts)
//   4. when each order was seen first. Our clock is in the same fingerprint, so
//      the times can't be told differently either
//   5. what came of them. The account is this page's own (follow): it begins in
//      cash, and at every opening it does what the newest order says that had
//      been stamped BEFORE that opening. An order that came late counts from when
//      it came, and the account itself begins at the first close after we had
//      heard of the seal, however old it says it is. So nothing in it ever knew
//      what was coming, whatever the file says and whoever wrote it.
//
// What it can't do is as important, and the page says it: it doesn't show what
// somebody sealed elsewhere, nor whether the sealed rules gave those orders, and
// it can't say anything about days to come. The seal's text (its name, what it
// promised, how many tries it took) is what its owner's Studio wrote. That it
// was written by then is all that can be known of it.
//
// PURE. Runs in the visitor's browser. The file never leaves it.

import { HASH, ROW, SEAL, chain, climb, linked, read, sha, signedBy, type Lot, type Said } from "./stamp";

export type Promise_ = { step: number; draws: number; low: number[]; mid: number[]; high: number[]; fall: number };
/** The open half of a seal, as the Studio engine writes it (engine/lazybull/field.py). */
export type Card = {
  id: string;
  created: string;
  start: string;
  strategy: string;
  symbol: string;
  by: string | null;
  claim: number;
  score: number;
  luck: { tries?: number; separate?: number };
  costs: { fee_bps: number; slippage_bps: number };
  promise: Promise_;
  closed: string;
  prev: string | null;
};
/** What it ordered when a day was over, for the next opening: the share of its account it wants invested, in thousandths. Null: nothing new. */
export type Row = { date: string; wants: number | null };
export type End = { date: string; why: "broke" | "buried" | "back" };
export type SealChecked = {
  n: number;
  hash: string;
  card: Card;
  rows: Row[];
  /** How it ended. That is a row like the others, and its last one. */
  end: End | null;
  /** How many rows there are in all, and whether the newest order is held back. Its fingerprint is there, and stamped. */
  count: number;
  hides: boolean;
  /** When we saw how many of them, in milliseconds. */
  lots: { upto: number; at: number }[];
  /** When we saw the seal itself, and how long before the first close that counts that was, in seconds. */
  first: string;
  early: number;
  /** The rules, if its owner chose to show them. */
  rules: { code: string; params: Record<string, number> } | null;
};
export type Checked = { made: string; stamp: Said; text: string; seals: SealChecked[] };

/** The file is no proof, or something in it doesn't fit. The message is for the visitor. */
export class NoProof extends Error {}

type File = {
  made: string;
  field: string[];
  stamp: { text: string; sig: string; key: string };
  seals: { n: number; card: string; rows: string[]; next: string | null; seen: Lot[]; way: string[]; closed?: string }[];
};

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const strings = (x: unknown): x is string[] => Array.isArray(x) && x.every((s) => typeof s === "string");
const DATE = /^\d{4}-\d\d-\d\d$/;
const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/;
const STEP = /^[<>][0-9a-f]{64}$/;

export function open(text: string): File {
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch {
    throw new NoProof("This is not a seal file from LazyBull Studio.");
  }
  if (!isObj(j) || j.lazybull !== "proof 1") throw new NoProof("This is not a seal file from LazyBull Studio.");
  const bad = new NoProof("This file is damaged. Ask for it again.");
  const { field, stamp, seals } = j;
  if (typeof j.made !== "string" || !strings(field) || !field.length || !field.every((h) => HASH.test(h)) || !Array.isArray(seals) || !seals.length) throw bad;
  if (!isObj(stamp) || ![stamp.text, stamp.sig, stamp.key].every((s) => typeof s === "string")) throw bad;
  const met = new Set<number>();
  for (const s of seals) {
    if (!isObj(s) || !Number.isInteger(s.n) || (s.n as number) < 1 || (s.n as number) > field.length || typeof s.card !== "string" || !strings(s.rows) || !strings(s.way) || !s.way.every((w) => STEP.test(w))) throw bad;
    if (!(s.next === null || (typeof s.next === "string" && HASH.test(s.next))) || !(s.closed === undefined || typeof s.closed === "string")) throw bad;
    let k = -1;
    let at = "";
    if (!Array.isArray(s.seen) || !s.seen.length) throw bad;
    for (const lot of s.seen) {
      if (!Array.isArray(lot) || lot.length !== 2 || !Number.isInteger(lot[0]) || lot[0] <= k || typeof lot[1] !== "string" || !TIME.test(lot[1]) || lot[1] < at || Number.isNaN(Date.parse(lot[1]))) throw bad;
      [k, at] = lot as [number, string];
    }
    if (k !== s.rows.length + (s.next === null ? 0 : 1)) throw new NoProof(`There is something in seal ${s.n} that was never stamped.`);
    if (met.has(s.n as number)) throw new NoProof(`Seal ${s.n} is in this file twice.`);
    met.add(s.n as number);
  }
  if (new Set(field).size !== field.length) throw bad;
  return j as unknown as File;
}

const num = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && Math.abs(x) < 1e6;
const nums = (x: unknown): x is number[] => Array.isArray(x) && x.length > 2 && x.length <= 2000 && x.every(num);
const words = (x: unknown, most: number): x is string => typeof x === "string" && x.length <= most;
/** A line of a promise. Nothing ever promised e to the power of 100, and the chart must be able to draw it. */
const line = (x: unknown): x is number[] => nums(x) && x.every((v) => Math.abs(v) <= 100_000);

/** Letters that look like a blank or like punctuation (engine/lazybull/stamp.py has the same ones, and seals no such name). */
const ODD = /[\u01c0-\u01c3\u02b0-\u02ff\u034f\u115f\u1160\u17b4\u17b5\u180b-\u180f\u3164\ua4f8-\ua4fd\ua78c\ua78f\ufe00-\ufe0f\uffa0\u{e0100}-\u{e01ef}]/u;
/** The name of a Python class, in any language. It can't be a sentence that sounds like this page. */
export const nameable = (name: string): boolean => /^[\p{L}_][\p{L}\p{M}\p{N}_]*$/u.test(name) && [...name].length <= 80 && !ODD.test(name);

/** The coins this site has prices of, and every way it takes to write one (isCrypto in lib/market-data/provider.ts). */
const COIN = /^(BTC|ETH|SOL|DOGE|LTC|BCH|AVAX|LINK|XRP|ADA)(?:[-/]?(?:USD|USDT))?$/i;
/** Studio writes them in one way, and this page knows a coin by it. Any other would be held against New York's clock. */
export const isCrypto = (symbol: string) => symbol.endsWith("-USD");
export function named(symbol: string): boolean {
  const coin = COIN.exec(symbol);
  return /^[A-Z][A-Z0-9]{0,5}(?:[.\-][A-Z0-9]{1,3})?$/.test(symbol) && (!coin || symbol === `${coin[1].toUpperCase()}-USD`);
}

function cardOf(text: string): Card {
  let c: unknown;
  try {
    c = JSON.parse(text);
  } catch {
    c = null;
  }
  if (isObj(c) && isObj(c.promise) && isObj(c.costs)) {
    const p = c.promise;
    if (
      words(c.id, 20) && words(c.created, 40) && typeof c.closed === "string" && isDay(String(c.start)) && (c.prev === null || HASH.test(String(c.prev))) &&
      nameable(String(c.strategy)) && named(String(c.symbol)) && (c.by === null || c.by === undefined || words(c.by, 60)) &&
      num(c.claim) && [c.costs.fee_bps, c.costs.slippage_bps].every((x) => num(x) && x >= 0 && x <= 1000) &&
      num(p.step) && p.step >= 1 && num(p.fall) && p.fall > 0 && line(p.low) && line(p.mid) && line(p.high) &&
      p.low.length === p.mid.length && p.high.length === p.mid.length
    ) {
      const luck = isObj(c.luck) && num(c.luck.tries) ? { tries: Math.round(c.luck.tries) } : {};
      return { ...(c as unknown as Card), by: typeof c.by === "string" ? c.by : null, luck };
    }
  }
  throw new NoProof("A seal in this file can’t be read.");
}

/** The last thing in a row is a salt. It is there so that nobody can find an order by trying what it could be. */
const ORDER = /^(\d{4}-\d\d-\d\d),(|0|-?[1-9]\d{0,3}|broke|buried|back),[0-9a-f]{32}$/;

// ── the market's clock (engine/lazybull/prices.py) ─────────────────────────

const utc = (d: string, h = 0, m = 0) => Date.parse(`${d}T00:00:00Z`) + (h * 60 + m) * 60_000;
const weekday = (d: string) => new Date(utc(d)).getUTCDay();
const later = (d: string, by: number) => new Date(utc(d) + by * 86_400_000).toISOString().slice(0, 10);
/** A day of the calendar that isn't on a weekend. */
const isDay = (d: string) => DATE.test(d) && !Number.isNaN(utc(d)) && later(d, 0) === d && weekday(d) % 6 !== 0;
/** The nth given weekday of a month, Sunday being 0. */
function nth(year: number, month: number, day: number, n: number) {
  const first = `${year}-${String(month).padStart(2, "0")}-01`;
  return later(first, ((day - weekday(first) + 7) % 7) + 7 * (n - 1));
}
const summer = (d: string) => { const y = Number(d.slice(0, 4)); return d >= nth(y, 3, 0, 2) && d < nth(y, 11, 0, 1); };
const short = (d: string) => d.slice(5) === "07-03" || d.slice(5) === "12-24" || d === later(nth(Number(d.slice(0, 4)), 11, 4, 4), 1);

/** The moment a day is over. */
export const closeOf = (d: string, crypto = false): number => (crypto ? utc(d, 24) : utc(d, (short(d) ? 13 : 16) + (summer(d) ? 4 : 5)));
/** The moment a day opens: New York at half past nine, a coin at midnight UTC. */
export const openOf = (d: string, crypto = false): number => (crypto ? utc(d) : utc(d, summer(d) ? 13 : 14, 30));
/** The moment until which an order for a day comes in time. A coin's day begins the moment the last one ends, so nothing fits
 *  in between: there an order counts from the next midnight, and has the whole day until then. Its Monday starts on Saturday. */
export const latest = (d: string, crypto = false): number => (crypto ? utc(later(d, weekday(d) === 1 ? -1 : 1)) : openOf(d));
/** Until the last price of a day is final (prices.py, SETTLE). */
const settles = (crypto: boolean) => (crypto ? 10 : 45) * 60_000;

// ── the check ──────────────────────────────────────────────────────────────

/** Work everything out again. `keys` are the public keys of this site. Throws NoProof with what doesn't fit. */
export async function check(text: string, keys: readonly string[]): Promise<Checked> {
  const file = open(text);
  const { stamp } = file;
  const said = read(stamp.text);
  const ours = await Promise.all(keys.map((k) => signedBy(k, stamp.text, stamp.sig).catch((e) => { if ((e as Error)?.name === "NotSupportedError") throw e; return false; })));
  if (!said || !ours.includes(true)) throw new NoProof("The stamp in this file was not signed by lazybull.us.");
  if (said.seals !== file.field.length || said.chain !== (await chain(file.field))) throw new NoProof("The stamp in this file belongs to other seals.");
  const place = new Map(file.field.map((h, i) => [h, i + 1]));

  const seals: SealChecked[] = [];
  for (const s of file.seals) {
    const hash = file.field[s.n - 1];
    if ((await sha(s.card)) !== hash) throw new NoProof(`Seal ${s.n} was changed after it was sealed.`);
    const card = cardOf(s.card);
    if (s.n > 1 ? !((place.get(card.prev ?? "") ?? Infinity) < s.n) : card.prev !== null) throw new NoProof(`Seal ${s.n} doesn’t follow the one it was made after.`);

    // Its days, and our clock among them, lead to what was signed.
    const prints = [...(await Promise.all(s.rows.map((r) => sha(ROW(said.field, hash, r))))), ...(s.next === null ? [] : [s.next])];
    const there = await climb(await sha(SEAL(s.n, prints.length, await linked(hash, prints, s.seen))), s.way);
    if (there !== said.days) throw new NoProof(`The days of seal ${s.n} are not the ones that were stamped.`);

    const crypto = isCrypto(card.symbol);
    const lots = s.seen.map(([upto, at]) => ({ upto, at: Date.parse(at) }));
    const rows: Row[] = [];
    let end: End | null = null;
    let lot = 0;
    for (const [i, line] of s.rows.entries()) {
      const m = ORDER.exec(line);
      if (!m || !isDay(m[1]) || end) throw new NoProof(`A day of seal ${s.n} can’t be read.`);
      const [, date, what] = m;
      const before = rows[i - 1]?.date;
      if (what === "broke" || what === "buried" || what === "back") {
        if (date !== (before ?? card.start) || s.next !== null) throw new NoProof(`Seal ${s.n} doesn’t end where its days do.`);
        if (what === "back" && rows.length > 1) throw new NoProof(`Seal ${s.n} was taken back after its days had begun to count. Studio doesn’t do that.`);
        end = { date, why: what };
        continue;
      }
      if (Math.abs(Number(what)) > 1000) throw new NoProof(`Seal ${s.n} ordered more than its whole account.`);
      if (before ? date <= before : date < card.start) throw new NoProof(`The days of seal ${s.n} are out of order.`);
      while (lots[lot].upto <= i) lot++;
      if (lots[lot].at < closeOf(date, crypto)) throw new NoProof(`Seal ${s.n} has a day that was stamped before it was over.`);
      rows.push({ date, wants: what === "" ? null : Number(what) });
    }

    let rules: SealChecked["rules"] = null;
    if (s.closed !== undefined) {
      if ((await sha(s.closed)) !== card.closed) throw new NoProof(`The code shown with seal ${s.n} is not the code that was sealed.`);
      const c = JSON.parse(s.closed) as { code?: unknown; params?: unknown };
      rules = { code: String(c.code ?? ""), params: isObj(c.params) ? (c.params as Record<string, number>) : {} };
    }
    const first = s.seen[0][1];
    seals.push({ n: s.n, hash, card, rows, end, count: prints.length, hides: s.next !== null, lots, first, early: Math.round((closeOf(card.start, crypto) - lots[0].at) / 1000), rules });
  }
  return { made: file.made, stamp: said, text: stamp.text, seals };
}

// ── the promise (field.py) ─────────────────────────────────────────────────

/** A promised line on day `d`. In its first week the band opens the way chance does, with the square root of time. */
export function lineAt(p: Promise_, line: "low" | "mid" | "high", d: number): number {
  const xs = p[line];
  const k = Math.max(0, d) / p.step;
  if (k <= 1 && line !== "mid") return p.mid[1] * k + (xs[1] - p.mid[1]) * Math.sqrt(k);
  const i = Math.min(Math.floor(k), xs.length - 2);
  return xs[i] + (xs[i + 1] - xs[i]) * (k - i);
}
/** The first day the account stood further behind its promise than it ever should, or null. */
export function brokeOn(p: Promise_, days: readonly { account: number }[]): number | null {
  for (let d = 1; d < days.length; d++) if (days[d].account <= lineAt(p, "mid", d) - p.fall) return d;
  return null;
}

// ── the prices ─────────────────────────────────────────────────────────────

/** A day's prices: [date, open, close]. */
export type Bar = [date: string, open: number, close: number];
/** A share that halves or doubles overnight was most likely split, and the prices before that day don't show it yet. */
const JUMP = [0.55, 1.8], WAIT = 4;
/** The site's own daily answer as days that are over. `asOf` is when it had them from the exchange: the last price of a day
 *  that wasn't over then is only the price of that moment. A day that looks like a split is waited for, as long as Studio
 *  waits for it (prices.py, keep). A coin has all seven days of the week. */
export function barsOf(rows: readonly { t: number; o: number; c: number }[], crypto: boolean, asOf: number): Bar[] {
  const out: Bar[] = [];
  for (const r of rows) {
    if (!(r.o > 0 && r.c > 0 && Number.isFinite(r.t))) continue;
    const d = new Date(r.t).toISOString().slice(0, 10);
    const before = out[out.length - 1], by = before ? r.c / before[2] : 1;
    if ((!crypto && weekday(d) % 6 === 0) || closeOf(d, crypto) + settles(crypto) > asOf || (before && d <= before[0])) continue;
    if (!crypto && !(by > JUMP[0] && by < JUMP[1]) && utc(later(d, WAIT)) > asOf) break;
    out.push([d, r.o, r.c]);
  }
  return out;
}

// ── the account ────────────────────────────────────────────────────────────

/** What a trade costs here, as a share of it. Studio always reckons with at least this much. Whoever writes less into a seal
 *  has changed something, and gets nothing for it. */
export const costsOf = (card: Card) => ({ slip: Math.max(2, card.costs.slippage_bps) / 1e4, fee: Math.max(3, card.costs.fee_bps) / 1e4 });
/** The first day that can count here: the one the seal says, or the one on which we heard of it. */
const beginOf = (s: SealChecked) => { const heard = new Date(s.lots[0].at).toISOString().slice(0, 10); return heard > s.card.start ? heard : s.card.start; };

/** A day of the account at its close: what it stood at and what the market itself did, in thousandths of a log, and the share
 *  of it that was invested. `inTime`: what it was to do on this day had been stamped before it was due. */
export type Day = { date: string; account: number; market: number; held: number; inTime: boolean };

/**
 * The account, as far as anybody can know it. It begins in cash at the close of the day the seal counts from, or at the first
 * close after we had heard of it. What a market did before that says nothing about a seal, and one that is dated back over a
 * fall would look good for having sat it out. At every opening it looks at what had been stamped before that moment, and
 * does what the newest order in there says. An order is filled at the opening price, a trifle worse, plus the fee: the rules
 * are the engine's (core.py, _rebalance), and so is the least that it costs.
 *
 * It goes on through the day after the last one shown. That day is over, and what was held on it is known; what was ordered
 * after it may be held back. If it ended, it stops at the first opening at which we knew that.
 *
 * Null if the prices don't reach back to where it begins. No days at all if none is over yet.
 */
export function follow(s: SealChecked, bars: readonly Bar[]): Day[] | null {
  const { card, rows, lots, end } = s;
  const crypto = isCrypto(card.symbol);
  if (!bars.length || bars[0][0] > beginOf(s)) return null;
  const counts = (d: string) => !crypto || weekday(d) % 6 !== 0;
  let i = bars.findIndex(([d]) => d >= card.start && closeOf(d, crypto) > lots[0].at && counts(d));
  if (i < 0) return [];
  const { slip, fee } = costsOf(card);
  const zero = bars[i][2];
  const of = new Map(rows.map((r, k) => [r.date, k]));
  /** When we saw row number `k`. */
  const seen = (k: number) => lots.find((l) => l.upto > k)!.at;
  const out: Day[] = [{ date: bars[i][0], account: 0, market: 0, held: 0, inTime: s.early > 0 }];
  const lastDay = rows[rows.length - 1]?.date;
  if (!lastDay) return out;

  let cash = 1, shares = 0, known = 0, lot = 0, done = 0;
  for (i++; i < bars.length; i++) {
    const [date, open, close] = bars[i];
    while (lot < lots.length && lots[lot].at < openOf(date, crypto)) known = lots[lot++].upto;
    if (end && known === s.count) break;
    const last = out[out.length - 1].date;
    if (!end && counts(date) && date > lastDay && s.hides && lots[lots.length - 1].at < closeOf(date, crypto)) break;
    // The newest order there is, and it is done once.
    let want: number | null = null;
    const upto = Math.min(known, rows.length);
    for (let k = upto - 1; k >= done && want === null; k--) want = rows[k].wants;
    done = Math.max(done, upto);
    if (want !== null) {
      const share = want / 1000;
      const worth = Math.max(1e-6, cash + shares * open);
      let to = (share * worth) / open;
      if (to > 0 && to > shares) to = Math.max(shares, (share * worth) / (open * (1 + slip) * (1 + fee)));
      const price = open * (to > shares ? 1 + slip : 1 - slip);
      cash -= (to - shares) * price + Math.abs(to - shares) * price * fee;
      shares = to;
    }
    if (!counts(date)) continue;
    const value = Math.max(1e-6, cash + shares * close);
    const k = of.get(last);
    out.push({ date, account: 1000 * Math.log(value), market: 1000 * Math.log(close / zero), held: (shares * close) / value, inTime: k !== undefined && seen(k) < latest(date, crypto) });
    if (!end && date > lastDay) break;
  }
  return out;
}

// ── the verdict ────────────────────────────────────────────────────────────

/** How the register answers about a file: whether it has that stamp word for word, and how the field stands today. */
export type Register = { listed: boolean; seals: number; days: number[]; last: number; at: string };

/** So far beyond the line where a promise breaks, in thousandths, that nothing honest explains it. Studio goes by the prices of
 *  each evening and this page by today's, and those differ by every payout that came a day late. Some funds hand out a quarter
 *  of themselves in a year. Anything nearer is said, and not held against anybody. */
const far = (day: number) => 20 + day;
/** So many market days may be missing before that is worth saying. */
const LATE = 5;
const GAP = 3;

/** How many market days of a seal were over when its field last grew, and are neither in the file nor on their way: by the
 *  prices, or by the calendar where this site has none. The calendar knows no holidays, so two are let go. Days that were over
 *  before we had heard of the seal don't count. */
function missing(s: SealChecked, days: readonly Day[] | null, bars: readonly Bar[], grew: number): number {
  const crypto = isCrypto(s.card.symbol), shown = s.rows[s.rows.length - 1]?.date ?? "";
  const over = (d: string) => weekday(d) % 6 !== 0 && closeOf(d, crypto) > s.lots[0].at && closeOf(d, crypto) + settles(crypto) < grew;
  if (days) return bars.filter(([d]) => d >= s.card.start && d > (days[days.length - 1]?.date ?? "") && over(d)).length;
  let gone = s.hides ? -3 : -2;
  for (let d = beginOf(s); utc(d) < grew; d = later(d, 1)) if (d > shown && over(d)) gone++;
  return gone;
}

export type Verdict = {
  is:
    | "silent" // the register could not be asked
    | "unlisted" // it was asked, and has no such stamp
    | "cut" // it ended in the file, and went on in the register
    | "priceless" // there are no prices to hold it against
    | "sealed" // no day has counted yet
    | "went on" // it broke its promise, and Studio would have stopped it
    | "stops" // its field went on, and it didn't. An honest one can look like this too: its code can't go on, or its Mac lost some days
    | "was" // every day in time
    | "mostly"
    | "late" // fewer than half
    | "never"; // not one order had been stamped before what it is shown for
  /** Something speaks against it. */
  bad: boolean;
  /** It is old: its last day, if more than a few market days have passed since. */
  until: string | null;
  /** Nothing is wrong, it is fresh, and it still grows. Only then its mark shines. */
  shines: boolean;
  days: number;
  inTime: number;
  /** The first day at or below the line where it breaks, by this page's account. */
  broke: number | null;
  /** Days that the register has and the file doesn't show. */
  more: number;
};

/** What can be said about a seal. `days`: this page's account of it, or null without prices. `bars`: those prices. */
export function judge(s: SealChecked, days: readonly Day[] | null, bars: readonly Bar[], register: Register | null, now: number): Verdict {
  const crypto = isCrypto(s.card.symbol);
  const n = Math.max(0, (days?.length ?? 0) - 1);
  const inTime = (days ?? []).slice(1).filter((d) => d.inTime).length;
  const broke = days ? brokeOn(s.card.promise, days) : null;
  const more = register?.listed ? Math.max(0, (register.days[s.n - 1] ?? 0) - s.count) : 0;
  const last = days?.[days.length - 1]?.date ?? s.card.start;
  const since = bars.filter(([d]) => d > last && (!crypto || weekday(d) % 6 !== 0));
  const until = !s.end && n > 0 && since.length > LATE ? last : null;
  const out = { bad: false, until, shines: false, days: n, inTime, broke, more };
  // It stands beyond the line by this account, and yet its days go on.
  const on = broke !== null && broke < n && s.end?.why !== "broke";
  const say = (is: Verdict["is"], bad = false): Verdict => ({
    ...out,
    is,
    bad,
    shines: !bad && !on && !s.end && (is === "sealed" ? s.early > 0 : is === "was" || is === "mostly") && !(until && now - utc(last) > 21 * 86_400_000),
  });
  if (!register) return say("silent");
  if (!register.listed) return say("unlisted", true);
  if (s.end && more) return say("cut", true);
  // As long as every order was in time, this account is Studio's own. One that came late afterwards takes nothing of that back.
  const late = (days ?? []).findIndex((d, k) => k > 0 && !d.inTime), sure = late < 0 ? n : late - 1;
  if (days && on && !crypto && s.early > 0 && days.some((d, k) => k >= broke && k <= sure && lineAt(s.card.promise, "mid", k) - s.card.promise.fall - d.account > far(k))) return say("went on", true);
  // Its field was stamped again, and there are days missing that were over by then. That is no proof of anything (see "stops"),
  // but whoever stops a seal while it is losing must not look as good as one that goes on. Nor one that never got a day.
  if (!s.end && !more && missing(s, days, bars, Date.parse(register.at)) >= GAP) return say("stops");
  if (!s.rows.length) return say("sealed");
  if (!days) return say("priceless");
  if (!n) return say("sealed");
  if (days.every((d) => !d.held) && s.rows.some((r) => r.wants) && !inTime) return say("never");
  return say(inTime === n && s.early > 0 ? "was" : 2 * inTime >= n ? "mostly" : "late");
}
