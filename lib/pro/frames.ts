// Fetches one stock on every bar size and has it read (./reader.ts).
import type { Bar } from "@/components/pro/chartCore";
import { SEED_SYMBOLS } from "./symbols";
import type { DeskView } from "@/lib/guide/desk";
import { FRAMES, endOf, readMarket, until, type Reading, type Tf } from "./reader";

type Got = { bars: Bar[]; price?: number; asOf?: string } | null;
const kept = new Map<string, { at: number; got: Promise<Got> }>();
const FRESH = 60_000, FAILED = 8_000;

async function fetchBars(sym: string, tf: Tf): Promise<Got> {
  try {
    const j = await (await fetch(`/api/quote?symbol=${encodeURIComponent(sym)}&tf=${tf}`, { signal: AbortSignal.timeout(12_000) })).json();
    if (!j.ok || !Array.isArray(j.bars)) return null;
    return { bars: j.bars, price: j.meta?.regularMarketPrice, asOf: j.delayed ? String(j.asOf ?? "") : undefined };
  } catch { return null; }
}
function barsOf(sym: string, tf: Tf): Promise<Got> {
  const id = `${sym}|${tf}`, old = kept.get(id), now = Date.now();
  if (old && now - old.at < FRESH) return old.got;
  const got = fetchBars(sym, tf);
  if (kept.size > 200) kept.clear();
  kept.set(id, { at: now, got });
  void got.then((g) => { if (!g) kept.set(id, { at: now - FRESH + FAILED, got }); });
  return got;
}

/** What somebody calls a stock, as its symbol. Null when nobody lists it. */
export async function symbolOf(said: string): Promise<{ sym: string; name: string } | null> {
  const q = said.trim().replace(/^\$/, ""), up = q.toUpperCase();
  if (!q || q.length > 40) return null;
  const seed = SEED_SYMBOLS.find((s) => s.sym === up) ?? SEED_SYMBOLS.find((s) => q.length > 3 && s.name.toLowerCase().startsWith(q.toLowerCase()));
  if (seed) return seed;
  try {
    const { items = [] } = await (await fetch(`/api/symbol-search?q=${encodeURIComponent(q)}`)).json() as { items?: { sym: string; name: string }[] };
    return items.find((x) => x.sym === up) ?? items[0] ?? null;
  } catch { return /^[A-Z.^=-]{1,12}$/.test(up) ? { sym: up, name: up } : null; }
}

export async function readSymbol(sym: string, name: string, frames: readonly Tf[] = FRAMES): Promise<Reading | null> {
  const got = await Promise.all(frames.map((tf) => barsOf(sym, tf)));
  const sets = Object.fromEntries(frames.flatMap((tf, k) => (got[k]?.bars.length ? [[tf, got[k]!.bars]] : [])));
  const r = readMarket({ sym, name, sets, asked: frames, price: got[frames.indexOf("D")]?.price });
  const asOf = got.find((g) => g?.asOf !== undefined)?.asOf;
  return r && asOf !== undefined ? { ...r, lagged: true } : r;
}

/** What is on the chart right now, on every bar size. In replay, only up to where the replay stands. */
export async function readDesk(v: DeskView, frames: readonly Tf[] = FRAMES): Promise<Reading | null> {
  const tf = v.timeframe as Tf, to = v.replay.active ? v.replay.cursor : v.bars.length - 1, bar = v.bars[to];
  if (!bar) return null;
  const shown = v.bars.slice(0, to + 1), one = { sym: v.symbol, name: v.name, price: bar.c, replay: v.replay.active };
  if (v.synthetic) return readMarket({ ...one, sets: { [tf]: shown }, asked: [tf], synthetic: true });
  const then = endOf(bar, tf), got = await Promise.all(frames.map((f) => (f === tf ? null : barsOf(v.symbol, f))));
  const sets: Partial<Record<Tf, Bar[]>> = { [tf]: shown };
  frames.forEach((f, k) => { const b = got[k]?.bars; if (b?.length) sets[f] = v.replay.active ? until(b, f, then) : b; });
  const r = readMarket({ ...one, sets, asked: frames });
  return r && got.some((g) => g?.asOf !== undefined) ? { ...r, lagged: true } : r;
}

/** Several stocks, a few at a time, on the day and the week. */
export async function scan(syms: string[]): Promise<{ rows: Reading[]; none: string[] }> {
  const want = [...new Set(syms.map((s) => s.trim().toUpperCase()).filter(Boolean))].slice(0, 12), rows: (Reading | null)[] = [];
  for (let i = 0; i < want.length; i += 4) rows.push(...await Promise.all(want.slice(i, i + 4).map((s) => readSymbol(s, SEED_SYMBOLS.find((x) => x.sym === s)?.name ?? s, ["D", "W"]))));
  return { rows: rows.filter((r): r is Reading => !!r), none: want.filter((_, k) => !rows[k]) };
}
