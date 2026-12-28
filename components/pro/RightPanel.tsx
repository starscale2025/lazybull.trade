"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import { track } from "@/lib/track";
import { Chip, ToolButton } from "@/components/calm/kit";
import { fmt } from "./chartCore";
import type { SymbolDef } from "./TopBar";
import { useLiveQuotes } from "@/lib/streaming/useLiveQuotes";
import type { QuoteExt } from "@/lib/market-data/provider";
import { headline, sessionLine, sessionNote, watchRow } from "@/lib/pro/session-price";
import { DEFAULT_WATCHLIST, migrateWatchlist } from "@/lib/pro/watchlist";

type LiveQuote = { sym: string; name?: string; last?: number; chg?: number; chgPct?: number; currency?: string; exch?: string; marketState?: string; marketTime?: number | null; delayed?: boolean; ext?: QuoteExt };

type Props = {
  symbol: SymbolDef;
  onPickSymbol: (s: SymbolDef) => void;
  /** Fresh poll result for the charted symbol — the page patches it into the
      developing candle so chart and rail never disagree on the last price.
      The market's state goes with it: the page opens a new candle for a trade
      past the last bar's end only while the market trades, and this poll can
      land before the stream's tick for the same trade. Without the state it
      poured a new minute's trade into the candle before. */
  onQuote?: (sym: string, last: number, marketTime?: number, marketState?: string) => void;
  /** The site has no source for the charted symbol (the page learned it from
      the bars request). The chart is empty then, so the label under the price
      must not call anything a practice tape. */
  noData?: boolean;
};

// Absent data is NOT a direction. `(q?.chg ?? 0) >= 0` coalesced a missing
// quote to 0, took the >= branch, and painted the "—" placeholder in --bull —
// so an entire watchlist with no feed rendered as a wall of green. On a product
// whose thesis is that retail traders get misled by numbers, that is the worst
// possible default. Chart.tsx:1091 already had the right shape
// (`pnl == null ? "var(--fg-dim)"`); these two put it where the quotes are.
/** The viewer's own clock at `ms`, as the chart's time axis prints it. */
const clockOf = (ms: number) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

const dirClass = (v: number | null | undefined) =>
  v == null ? "text-fg-faint" : v >= 0 ? "text-bull" : "text-bear";
const dirStroke = (v: number | null | undefined) =>
  v == null ? "var(--fg-faint)" : v >= 0 ? "var(--bull)" : "var(--bear)";

export function RightPanel({ symbol, onPickSymbol, onQuote, noData = false }: Props) {
  // The server's HTML and the first client render both start from the default.
  // What this browser saved is read in the effect below, once hydrated.
  const [list, setList] = useState<string[]>(() => [...DEFAULT_WATCHLIST]);
  /** The saved list has been read: only then may the list be written back. */
  const [restored, setRestored] = useState(false);
  const [polled, setPolled] = useState<Record<string, LiveQuote>>({});
  const [search, setSearch] = useState("");
  const [results, setResults] = useState<SymbolDef[]>([]);
  const [hist, setHist] = useState<{ ts: number; price: number }[]>([]);
  const [perf, setPerf] = useState<Record<string, number>>({});

  // Collapsible fixed sections — the pair permanently ate ~250px of the 300px
  // column, squeezing the watchlist to a handful of rows. Persisted the same
  // way as lb-pro-watchlist; the server's HTML has both open.
  const [detailsOpen, setDetailsOpen] = useState(true);
  const [perfOpen, setPerfOpen] = useState(true);

  // What this browser saved: the watchlist and the two folded sections. Read
  // here, after hydration, and not while rendering. Read in the state
  // initialisers, as it was, the first client render differed from the
  // server's HTML for anyone who had edited their list or folded a section,
  // and React threw a hydration error (#418) on every load of the terminal
  // and rebuilt the panel from scratch.
  useEffect(() => {
    try {
      const saved = localStorage.getItem("lb-pro-watchlist");
      const parsed: unknown = saved ? JSON.parse(saved) : null;
      // A first visit saved the default of its day; an untouched copy of the
      // old one (four indices with no source here) is swapped for today's.
      if (Array.isArray(parsed)) setList(migrateWatchlist(parsed.filter((s): s is string => typeof s === "string")));
      if (localStorage.getItem("lb-pro-details-open") === "0") setDetailsOpen(false);
      if (localStorage.getItem("lb-pro-perf-open") === "0") setPerfOpen(false);
    } catch {}
    setRestored(true);
  }, []);
  // Persist OUTSIDE the updater — StrictMode double-invokes updaters (see the
  // undo-history comment in app/pro/page.tsx), so side effects don't belong there.
  const toggleSection = (key: "details" | "perf") => {
    const next = key === "details" ? !detailsOpen : !perfOpen;
    try { localStorage.setItem(`lb-pro-${key}-open`, next ? "1" : "0"); } catch {}
    (key === "details" ? setDetailsOpen : setPerfOpen)(next);
  };

  // persist, once the saved list has been read: before that `list` is still
  // the default, and writing it would replace the list the visitor built
  useEffect(() => {
    if (!restored) return;
    try { localStorage.setItem("lb-pro-watchlist", JSON.stringify(list)); } catch {}
  }, [list, restored]);

  // ── profile sync via the /api/watchlists backend. localStorage stays the
  // offline cache; signed in, the server copy is the cross-device truth.
  const { status: authStatus } = useSession();
  const listRef = useRef(list);
  listRef.current = list;
  const adoptingListRef = useRef(false);
  const pulledRef = useRef(false);

  useEffect(() => {
    if (authStatus !== "authenticated" || pulledRef.current) return;
    pulledRef.current = true;
    let alive = true;
    (async () => {
      try {
        const r = await fetch("/api/watchlists");
        if (!alive || !r.ok) return;
        const j = await r.json();
        if (!j?.ok) return;
        if (Array.isArray(j.symbols) && j.symbols.length) {
          // Server copy exists → adopt it (and don't echo it straight back up).
          // An untouched old default is swapped on the way in, and that swap
          // IS an edit: the push below writes the new list to the profile.
          const synced = j.symbols as string[];
          const mine = migrateWatchlist(synced);
          adoptingListRef.current = mine === synced;
          setList(mine);
          setTimeout(() => { adoptingListRef.current = false; }, 0);
        } else {
          // First sign-in from this account → seed the profile with the local list.
          void fetch("/api/watchlists", {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ symbols: listRef.current }),
          }).catch(() => {});
        }
      } catch {
        /* offline — the debounced push below retries on the next edit */
      }
    })();
    return () => { alive = false; };
  }, [authStatus]);

  useEffect(() => {
    if (authStatus !== "authenticated") return;
    if (adoptingListRef.current) return; // the adopt itself isn't an edit
    const id = setTimeout(() => {
      track("watchlist_changed", { count: list.length });
      void fetch("/api/watchlists", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ symbols: list }),
      }).catch(() => {});
    }, 2000);
    return () => clearTimeout(id);
  }, [list, authStatus]);

  // The guide sends add/remove *intents* rather than writing storage
  // itself — this component stays the single writer, so an agent edit can never
  // race (and undo) a manual edit.
  useEffect(() => {
    const onAdd = (e: Event) => {
      const t = (e as CustomEvent<{ ticker?: string }>).detail?.ticker?.trim().toUpperCase();
      if (t) setList((cur) => (cur.includes(t) ? cur : [...cur, t]));
    };
    const onRemove = (e: Event) => {
      const t = (e as CustomEvent<{ ticker?: string }>).detail?.ticker?.trim().toUpperCase();
      if (t) setList((cur) => cur.filter((s) => s !== t));
    };
    window.addEventListener("lb-watchlist-add", onAdd);
    window.addEventListener("lb-watchlist-remove", onRemove);
    return () => {
      window.removeEventListener("lb-watchlist-add", onAdd);
      window.removeEventListener("lb-watchlist-remove", onRemove);
    };
  }, []);

  // poll quotes every 15s
  useEffect(() => {
    let alive = true;
    const fetchQuotes = async () => {
      try {
        const symsForReq = Array.from(new Set([...list, symbol.sym]));
        const r = await fetch(`/api/quote-batch?symbols=${encodeURIComponent(symsForReq.join(","))}`);
        const j = await r.json();
        if (!alive || !j.ok) return;
        const map: Record<string, LiveQuote> = {};
        for (const q of j.quotes as LiveQuote[]) map[q.sym] = q;
        setPolled(map);
        const live = map[symbol.sym];
        // A lagged quote still sets the last candle's close, as before, but never opens one.
        if (live?.last != null) onQuote?.(symbol.sym, live.last, live.marketTime ?? undefined, live.delayed ? undefined : live.marketState);
      } catch {}
    };
    fetchQuotes();
    const id = setInterval(fetchQuotes, 15000);
    return () => { alive = false; clearInterval(id); };
  }, [list, symbol.sym, onQuote]);

  // The live stream (lib/streaming) carries the same rows about every two
  // seconds while a market trades, and the chart now follows it. The rail does
  // too, or the chart's price tag would run up to 15 s ahead of the number
  // beside it. The poll above stays as the floor, and is the only source where
  // a stream is not available; of two rows the newer by exchange time shows.
  const wanted = useMemo(() => Array.from(new Set([...list, symbol.sym])), [list, symbol.sym]);
  const streamed = useLiveQuotes(wanted);
  const quotes = useMemo(() => {
    // How new a row is: its trade, or, with the regular session shut, the
    // price of the stretch that is on, which moves while the trade stands.
    const stamp = (q: LiveQuote) => Math.max(q.marketTime ?? 0, q.ext?.now?.time ?? 0);
    const out: Record<string, LiveQuote> = { ...polled };
    for (const q of Object.values(streamed)) {
      const cur = out[q.sym];
      if (!cur) out[q.sym] = q;
      // `ext` is the row's own: a row without one says the session is open,
      // and must not inherit the other row's.
      else if (stamp(q) >= stamp(cur)) out[q.sym] = { ...cur, ...q, ext: q.ext };
    }
    return out;
  }, [polled, streamed]);

  // tiny live price tick history (last ~60 samples) for the symbol: one sample
  // a poll, as before, at whatever price is showing
  const shownLast = watchRow(quotes[symbol.sym]).last;
  const shownLastRef = useRef(shownLast);
  shownLastRef.current = shownLast;
  // Another symbol's ticks are not this one's history: start the line again.
  // Declared before the sampler so that, on a switch, it clears and then the
  // sampler adds the new symbol's first point.
  useEffect(() => { setHist([]); }, [symbol.sym]);
  useEffect(() => {
    const price = shownLastRef.current;
    if (price == null) return;
    setHist((h) => [...h.slice(-59), { ts: Date.now(), price }]);
  }, [polled, symbol.sym]);

  // performance from /api/quote (1d/1m/3m/6m/ytd/1y)
  useEffect(() => {
    let alive = true;
    // The last symbol's figures go first. A symbol with no data never fills
    // them, and the block kept showing the stock before it (its cells print a
    // dash when empty).
    setPerf({});
    (async () => {
      try {
        const r = await fetch(`/api/quote?symbol=${encodeURIComponent(symbol.sym)}&tf=D`);
        const j = await r.json();
        if (!alive || !j.ok) return;
        const bars = j.bars as { t: number; c: number }[];
        if (!bars.length) return;
        const last = bars[bars.length - 1].c;
        const now = bars[bars.length - 1].t;
        const findOldest = (msAgo: number) => {
          const target = now - msAgo;
          for (const b of bars) if (b.t >= target) return b.c;
          return bars[0].c;
        };
        const yearStart = new Date(new Date(now).getFullYear(), 0, 1).getTime();
        const ytdRef = bars.find((b) => b.t >= yearStart)?.c ?? bars[0].c;
        const day = 86_400_000;
        // The day's move is against the bar before, which after a weekend is
        // three days back: "the first bar within 24 hours" was Monday's own,
        // and read +0.00% under a +31% day.
        const prevClose = bars.length > 1 ? bars[bars.length - 2].c : last;
        setPerf({
          "1D": ((last - prevClose) / prevClose) * 100,
          "1M": ((last - findOldest(30 * day)) / findOldest(30 * day)) * 100,
          "3M": ((last - findOldest(90 * day)) / findOldest(90 * day)) * 100,
          "6M": ((last - findOldest(180 * day)) / findOldest(180 * day)) * 100,
          YTD: ((last - ytdRef) / ytdRef) * 100,
          "1Y": ((last - findOldest(365 * day)) / findOldest(365 * day)) * 100,
        });
      } catch {}
    })();
    return () => { alive = false; };
  }, [symbol.sym]);

  // symbol search
  useEffect(() => {
    const q = search.trim();
    if (!q) { setResults([]); return; }
    const id = setTimeout(async () => {
      try {
        const r = await fetch(`/api/symbol-search?q=${encodeURIComponent(q)}`);
        const j = await r.json();
        if (j.ok) setResults(j.items as SymbolDef[]);
      } catch {}
    }, 220);
    return () => clearTimeout(id);
  }, [search]);

  const symMeta = useMemo<SymbolDef>(() => {
    const fromQuote = quotes[symbol.sym];
    return {
      sym: symbol.sym,
      name: fromQuote?.name || symbol.name,
      exch: fromQuote?.exch || symbol.exch,
    };
  }, [symbol, quotes]);

  const live = quotes[symbol.sym];
  // With the regular session shut (a quote with `ext`), the big number is the
  // close and the stretch that is on has a line of its own under it.
  const head = headline(live);
  const session = sessionLine(live);
  const note = sessionNote(live, Date.now(), clockOf);
  const sparkPath = useMemo(() => {
    if (hist.length < 2) return "";
    const lo = Math.min(...hist.map((p) => p.price));
    const hi = Math.max(...hist.map((p) => p.price));
    const r = hi - lo || 1;
    return hist.map((p, i) => `${i === 0 ? "M" : "L"}${(i / (hist.length - 1)) * 100},${30 - ((p.price - lo) / r) * 28}`).join(" ");
  }, [hist]);

  const removeSym = (s: string) => setList((l) => l.filter((x) => x !== s));
  const addSym = (s: string) => setList((l) => (l.includes(s) ? l : [...l, s]));

  return (
    <aside data-guide-side className="flex w-full flex-col border-t border-border bg-surface lg:w-[18.75rem] lg:shrink-0 lg:border-l lg:border-t-0">
      {/* Watchlist header */}
      <div className="flex items-center justify-between border-b border-border px-3 py-2 t-label text-fg-dim">
        {/* A real heading, not a styled span: /pro shipped with ZERO headings, so a
            screen reader got no document outline for the whole terminal. Tailwind
            preflight zeroes heading margin/size/weight, so this renders
            byte-identically to the span it replaces. */}
        <h2 className="text-fg">Watchlist</h2>
        <div className="flex items-center gap-1">
          <ToolButton title="Reset to default" onClick={() => setList([...DEFAULT_WATCHLIST])} className="!size-5 !p-0 !text-[0.6875rem]">⟳</ToolButton>
        </div>
      </div>

      {/* Search/add */}
      <div className="relative border-b border-border-soft p-2">
        <div className="flex items-center gap-2 rounded-[var(--r-instrument)] border border-border bg-bg px-2">
          <span className="text-fg-faint">+</span>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Add symbol — AAPL, NIFTY, BTC…"
            className="h-7 flex-1 bg-transparent font-mono text-[0.6875rem] uppercase text-fg outline-none placeholder:font-sans placeholder:normal-case placeholder:text-fg-faint"
            onKeyDown={(e) => {
              if (e.key === "Enter" && results[0]) {
                addSym(results[0].sym);
                setSearch("");
                setResults([]);
              }
            }}
          />
        </div>
        {results.length > 0 && (
          <div className="absolute left-2 right-2 top-11 z-30 max-h-72 overflow-y-auto surface-instrument border border-border bg-surface shadow-2xl">
            {results.map((r) => (
              <button
                key={r.sym}
                onClick={() => { addSym(r.sym); setSearch(""); setResults([]); }}
                className="flex w-full items-center justify-between gap-2 px-2 py-1.5 text-left font-mono text-[0.6875rem] hover:bg-surface"
              >
                <div>
                  <div className="text-fg">{r.sym}</div>
                  <div className="text-[0.625rem] normal-case tracking-normal text-fg-faint">{r.name}</div>
                </div>
                <span className="text-[0.625rem] text-fg-faint">{r.exch}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* column header */}
      <div className="grid grid-cols-12 gap-2 border-b border-border-soft px-3 py-1 t-chrome text-fg-faint">
        <span className="col-span-5">Symbol</span>
        <span className="col-span-3 text-right">Last</span>
        <span className="col-span-2 text-right">Chg</span>
        <span className="col-span-2 text-right">Chg%</span>
      </div>

      {/* watchlist */}
      {/* dock-clear reserves the Dock's bottom-right footprint on touch, so the
          last rows of the watchlist cannot end up underneath the orb. */}
      {/* /var(--ui-zoom): html renders zoomed, so raw vh over-measures.
          lg:min-h keeps ~8 rows visible however tall the sections below get. */}
      <div className="dock-clear max-h-[calc(45vh/var(--ui-zoom))] flex-1 overflow-y-auto lg:max-h-none lg:min-h-[14rem]">
        {list.map((sym) => {
          const q = quotes[sym];
          // With the regular session shut, the row is the price of the stretch
          // that is on, tagged, against the close (lib/pro/session-price.ts).
          const row = watchRow(q);
          const active = sym === symbol.sym;
          return (
            <div key={sym} data-watch-row={sym} data-priced={row.last != null ? "1" : "0"} className={`group relative grid grid-cols-12 items-center gap-2 px-3 py-1.5 t-data text-[0.6875rem] transition-colors ${active ? "bg-brand-ink/12" : "hover:bg-surface"}`}>
              <button
                className="col-span-5 flex items-center gap-1.5 text-left text-fg"
                onClick={() => onPickSymbol({ sym, name: q?.name || sym, exch: q?.exch || "" })}
              >
                <SymBadge sym={sym} />
                <span className="truncate">{sym}</span>
                {row.tag && <span data-session-tag className="shrink-0 text-[0.5625rem] tracking-wide text-fg-faint">{row.tag}</span>}
              </button>
              <span className="col-span-3 text-right text-fg">{row.last != null ? fmt(row.last, 2) : "—"}</span>
              <span className={`col-span-2 text-right ${dirClass(row.chg)}`}>
                {row.chg != null ? `${row.chg >= 0 ? "+" : ""}${fmt(row.chg, 2)}` : "—"}
              </span>
              <span className={`col-span-2 text-right ${dirClass(row.chgPct)}`}>
                {row.chgPct != null ? `${row.chgPct >= 0 ? "+" : ""}${fmt(row.chgPct, 2)}%` : "—"}
              </span>
              {/* Hover ✕ floats over the row's right padding rather than inside
                  the ~39px Chg% cell, where it crowded the number with no gap. */}
              <button onClick={() => removeSym(sym)} title="Remove" className="absolute right-1 top-1/2 hidden size-4 -translate-y-1/2 items-center justify-center bg-surface text-fg-faint group-hover:flex hover:text-fg">×</button>
            </div>
          );
        })}
        {!list.length && <div className="px-3 py-4 text-center t-label text-fg-faint">Empty list — add a symbol above</div>}
      </div>

      {/* Symbol details — collapsible: with Performance below it, the pair ate
          ~250px of the 300px column and left the watchlist a few cut rows. */}
      <div className={`border-t border-border bg-bg px-3 py-2 ${detailsOpen ? "pb-3" : ""}`}>
        <div className="flex items-center justify-between t-label text-fg-dim">
          <button
            onClick={() => toggleSection("details")}
            aria-expanded={detailsOpen}
            className="flex items-center gap-2 text-left transition-colors hover:text-fg"
          >
            <SymBadge sym={symMeta.sym} />
            <span className="t-data text-fg">{symMeta.sym}</span>
            <span className={`text-fg-faint transition-transform ${detailsOpen ? "" : "rotate-180"}`}>⌄</span>
          </button>
          <div className="flex items-center gap-1">
            <Chip tone={live?.marketState === "REGULAR" ? "brand" : "neutral"} className="!py-0">
              {session ? session.label : live?.marketState ? live.marketState.charAt(0) + live.marketState.slice(1).toLowerCase() : "—"}
            </Chip>
          </div>
        </div>
        {detailsOpen && (<>
        <div className="mt-1 t-label text-fg-faint">
          {symMeta.name} <span className="text-fg-faint">·</span> {symMeta.exch}
        </div>

        <div className="mt-3 flex items-baseline gap-2">
          <span data-headline-price className="font-display text-3xl tracking-tightest tabular-nums text-fg">
            {head.price != null ? fmt(head.price, 2) : "—"}
          </span>
          <span className="font-mono text-[0.625rem] text-fg-faint">{live?.currency || ""}</span>
        </div>
        <div className={`mt-1 font-mono text-[0.6875rem] ${dirClass(head.chg)}`}>
          {head.chg != null ? `${head.chg >= 0 ? "+" : ""}${fmt(head.chg, 2)}` : "—"} · {head.chgPct != null ? `${head.chgPct >= 0 ? "+" : ""}${fmt(head.chgPct, 2)}%` : "—"}
        </div>
        {/* The stretch that is on while the regular session is shut: its own
            line under the close, never in the close's place. */}
        {session && (
          <div data-session-line className="mt-2 flex items-baseline justify-between gap-2 border-t border-border-soft pt-2 font-mono text-[0.6875rem]">
            <span className="t-label text-fg-faint">{session.label}</span>
            <span className="flex items-baseline gap-2 tabular-nums">
              <span className="text-fg">{fmt(session.price, 2)}</span>
              <span className={dirClass(session.chg)}>
                {session.chg >= 0 ? "+" : ""}{fmt(session.chg, 2)} · {session.chgPct >= 0 ? "+" : ""}{fmt(session.chgPct, 2)}%
              </span>
            </span>
          </div>
        )}
        {hist.length > 1 && (
          <svg viewBox="0 0 100 30" className="mt-2 h-8 w-full" preserveAspectRatio="none">
            <path d={sparkPath} fill="none" stroke={dirStroke(live?.chg)} strokeWidth="1.4" pathLength={1} className="svg-draw-fast" />
          </svg>
        )}

        <div className="mt-2">
          {/* Driven by the quote, not printed unconditionally (Gate A4 #1). */}
          {/* Allowed to wrap: "Pre-market · live from one exchange · as of
              18:55" is wider than the panel, and a chip keeps to one line. */}
          <Chip tone={live ? "neutral" : "warn"} dot className="!whitespace-normal">
            {/* What the number is, by the market's own state: it only moves
                while the market trades. */}
            {!live
              ? noData ? "No price data for this symbol here" : "SIM tape · not real quotes"
              : live.delayed
                ? "Delayed quote"
                : live.marketState === "REGULAR"
                  ? "Live · updates every few seconds"
                  : note ?? "Market closed · last traded price"}
          </Chip>
        </div>
        </>)}
      </div>

      {/* Performance grid — collapsible, same reason as Symbol details. */}
      <div className={`border-t border-border bg-bg px-3 py-2 ${perfOpen ? "pb-3" : ""}`}>
        <div className="flex items-center justify-between t-label text-fg-dim">
          <button
            onClick={() => toggleSection("perf")}
            aria-expanded={perfOpen}
            className="flex items-center gap-2 text-left transition-colors hover:text-fg"
          >
            <h2 className="text-fg">Performance</h2>
            <span className={`text-fg-faint transition-transform ${perfOpen ? "" : "rotate-180"}`}>⌄</span>
          </button>
          {perfOpen && <span className="text-fg-faint">Vs prev close</span>}
        </div>
        {perfOpen && (
        <div data-perf-grid className="mt-2 grid grid-cols-3 gap-px bg-border-soft">
          {(["1D", "1M", "3M", "6M", "YTD", "1Y"] as const).map((k) => {
            // With the session shut, 1D is the headline's own figure: the
            // official close against the official close before. The daily
            // bars are one exchange's, and sit a hair off it (31.46% where
            // the tape says 31.48%); two numbers for one day would be noise.
            const v = k === "1D" && live?.ext && head.chgPct != null ? head.chgPct : perf[k];
            const colour = v == null ? "var(--fg-faint)" : v >= 0 ? "var(--bull)" : "var(--bear)";
            return (
              <div key={k} className="bg-bg p-2">
                <div className="font-display text-base tabular-nums" style={{ color: colour }}>
                  {v != null ? `${v >= 0 ? "+" : ""}${fmt(v, 2)}%` : "—"}
                </div>
                <div className="t-chrome text-fg-faint">{k}</div>
              </div>
            );
          })}
        </div>
        )}
      </div>
    </aside>
  );
}

function SymBadge({ sym }: { sym: string }) {
  return (
    <span className="flex size-4 items-center justify-center rounded-[3px] bg-fg/10 text-fg-dim">
      <span className="font-mono text-[0.625rem] font-bold leading-none">{sym.replace(/^[\^]/, "").slice(0, 2)}</span>
    </span>
  );
}
