"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import Link from "next/link";
import { AuthButtons } from "@/components/AuthButtons";
import { Chart, type ChartHandle, type Alert } from "@/components/pro/Chart";
import { LeftToolbar } from "@/components/pro/LeftToolbar";
import { TopBar, SEED_SYMBOLS, type SymbolDef } from "@/components/pro/TopBar";
import { RightPanel } from "@/components/pro/RightPanel";
import { BottomBar } from "@/components/pro/BottomBar";
import { ReplayBar } from "@/components/pro/ReplayBar";
import { AlertsPanel } from "@/components/pro/AlertsPanel";
import { OrderTicket } from "@/components/pro/OrderTicket";
import { TradingPanel } from "@/components/pro/TradingPanel";
import { OrderPanel } from "@/components/pro/OrderPanel";
import { SymbolSearch } from "@/components/pro/SymbolSearch";
import { placePaperOrder } from "@/lib/pro/paper";
import type { Bar, Drawing, ToolKind } from "@/components/pro/chartCore";
import type { PlacedOrder, VoiceActions } from "@/lib/pro/voice/types";
import { setDesk, type Desk } from "@/lib/guide/desk";
import { linesOf, type Level } from "@/lib/pro/reader";
import { usePaper } from "@/lib/stores";
import { unrealizedPnl } from "@/lib/paper-shares";
import { syntheticBars } from "@/lib/live-bars";
import { foldTrade, isShut, reconcileLive, rollStep } from "@/lib/pro/live-candle";
import { rangeBars, rangePlan } from "@/lib/pro/ranges";
import { sessionMark } from "@/lib/pro/session-price";
import { isNoFeed, noFeedNote } from "@/lib/pro/no-feed";
import { useLiveQuote } from "@/lib/streaming/useLiveQuotes";
import { registerCommands } from "@/lib/command-deck";
import { UpgradeNudge } from "@/components/billing/UpgradeNudge";
import { isPaywall, type PaywallBody } from "@/lib/billing/gate";
import { Chip } from "@/components/calm/kit";

/** The range lit when the page opens: six months of the default daily chart.
    What each range means lives in lib/pro/ranges.ts. */
const DEFAULT_PRESET = "6M";
/** One empty series, so "no bars yet" is the same array every render. */
const NO_BARS: Bar[] = [];

type Workspace = {
  symbol: SymbolDef;
  timeframe: string;
  drawings: Drawing[];
  indicators: string[];
  layout: number;
  chart: "candles" | "line" | "area" | "bars";
  color: string;
  alerts: Alert[];
};

const DEFAULT_WORKSPACE: Workspace = {
  symbol: SEED_SYMBOLS[0],
  timeframe: "D",
  drawings: [],
  indicators: ["ema20", "vwap"],
  layout: 1,
  chart: "candles",
  color: "#00ff87",
  alerts: [],
};

export default function ProPage() {
  // ── core state
  const [symbol, setSymbol] = useState<SymbolDef>(DEFAULT_WORKSPACE.symbol);
  const [timeframe, setTimeframe] = useState<string>(DEFAULT_WORKSPACE.timeframe);
  const [tool, setTool] = useState<ToolKind>("cursor");
  const [drawings, _setDrawings] = useState<Drawing[]>([]);
  const [color, setColor] = useState(DEFAULT_WORKSPACE.color);
  const [indicators, setIndicators] = useState<string[]>(DEFAULT_WORKSPACE.indicators);
  const [layout, setLayout] = useState(DEFAULT_WORKSPACE.layout);
  const [chartType, setChartType] = useState<Workspace["chart"]>(DEFAULT_WORKSPACE.chart);
  const [preset, setPreset] = useState(DEFAULT_PRESET);
  const [intro, setIntro] = useState(true);
  // The keystroke-driven symbol/interval box. `seed` is the key that opened it.
  const [search, setSearch] = useState<{ open: boolean; seed: string }>({ open: false, seed: "" });
  const [logScale, setLogScale] = useState(false);

  // ── undo / redo
  //
  // Two independent reasons the history must NOT be bookkept inside the
  // setState updater, found separately from both sides of this merge:
  //  1. React invokes updaters twice under StrictMode (on by default in the App
  //     Router), so pushing from inside recorded two identical snapshots per
  //     drawing and every other undo was a visible no-op.
  //  2. The guide can emit several drawing actions in ONE reply, and
  //     React defers the updater, so batched actions computed from a stale array.
  //
  // The mirror below is what makes both work: it is updated synchronously on
  // every write, so same-tick calls chain correctly (four rapid clicks produce
  // four drawings, not one), while history stays outside the updater. Every
  // mutation goes through commitDrawings so state and ref can never drift —
  // that single-writer rule is why the ref is NOT also assigned during render.
  const drawingsRef = useRef<Drawing[]>(drawings);
  const undoStack = useRef<Drawing[][]>([]);
  const redoStack = useRef<Drawing[][]>([]);
  /** Single funnel for state + ref, so the two can never drift apart. */
  const commitDrawings = useCallback((value: Drawing[]) => {
    drawingsRef.current = value;
    _setDrawings(value);
  }, []);
  const setDrawings = useCallback(
    (next: Drawing[] | ((prev: Drawing[]) => Drawing[])) => {
      const prev = drawingsRef.current;
      const nxt = typeof next === "function" ? (next as (p: Drawing[]) => Drawing[])(prev) : next;
      undoStack.current = [...undoStack.current, prev].slice(-50);
      redoStack.current = [];
      commitDrawings(nxt);
    },
    [commitDrawings]
  );
  const undo = () => {
    const prev = undoStack.current.pop();
    if (!prev) return;
    redoStack.current.push(drawingsRef.current);
    commitDrawings(prev);
  };
  const redo = () => {
    const next = redoStack.current.pop();
    if (!next) return;
    undoStack.current.push(drawingsRef.current);
    commitDrawings(next);
  };

  // keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Never let chart shortcuts fire while the user is typing. Without this,
      // Delete in the alert-note or symbol-search field wiped every drawing on
      // the chart, and any note containing v/t/h/b/m/f/r silently rearmed the
      // drawing tool so the next click drew instead of panned.
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) {
        return;
      }
      const cmd = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      if (cmd && key === "z" && !e.shiftKey) { e.preventDefault(); undo(); }
      else if (cmd && (key === "y" || (e.shiftKey && key === "z"))) { e.preventDefault(); redo(); }
      // Drawing tools on Alt+letter, the terminal convention — which frees
      // every plain letter and digit for the search box below.
      else if (e.altKey && !cmd && key === "v") { e.preventDefault(); setTool("cursor"); }
      else if (e.altKey && !cmd && key === "t") { e.preventDefault(); setTool("trendline"); }
      else if (e.altKey && !cmd && key === "h") { e.preventDefault(); setTool("horizontal"); }
      else if (e.altKey && !cmd && key === "b") { e.preventDefault(); setTool("brush"); }
      else if (e.altKey && !cmd && key === "m") { e.preventDefault(); setTool("measure"); }
      else if (e.altKey && !cmd && key === "f") { e.preventDefault(); setTool("fib"); }
      else if (e.altKey && !cmd && key === "r") { e.preventDefault(); setTool("rect"); }
      else if (!cmd && e.key === "Delete" && drawings.length) {
        // Clear only THIS symbol's drawings (legacy no-sym rows show here, so
        // they count as this symbol's too). Other charts keep theirs.
        setDrawings((prev) => prev.filter((d) => d.sym && d.sym !== symbol.sym));
      }
      else if (!cmd && e.key === "Escape") setTool("cursor");
      // The signature flow: start typing anywhere and the symbol/interval box
      // opens with that keystroke already in it.
      else if (!cmd && !e.altKey && e.key.length === 1 && /[a-z0-9]/i.test(e.key)) {
        e.preventDefault();
        setSearch({ open: true, seed: e.key });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawings, symbol.sym]);

  const lastPriceRef = useRef<number | null>(null);
  // Which symbol the `bars` state currently holds — set beside every setBars
  // from a fetch, read by the live-tick patch so a quote arriving mid-switch
  // can never write one symbol's price into another symbol's candle.
  const barsSymRef = useRef<string | null>(null);
  // …and which bar size, so a tick mid-switch opens a new bar on the grid of
  // the bars that are on screen, not of the ones still being fetched.
  const barsTfRef = useRef<string>("");
  // Freshest known trade for the charted symbol, ordered by the upstream
  // regularMarketTime. The bars proxy and the quote poll are cached separately
  // for 30s, so either can deliver the staler snapshot — whichever carries the
  // newer exchange timestamp wins, in both directions.
  const freshestRef = useRef<{ sym: string; price: number; t: number } | null>(null);

  // Only this symbol's drawings render; legacy rows without a sym show
  // everywhere rather than vanishing from old saved workspaces.
  const visibleDrawings = useMemo(
    () => drawings.filter((d) => (!d.sym || d.sym === symbol.sym) && (!d.tf || d.tf === timeframe)),
    [drawings, symbol.sym, timeframe]
  );

  // ── paper position (shared account — same cash the /trade book uses)
  const sharePositions = usePaper((st) => st.shares);
  // Belt-and-braces with the store's sanitizeShares: a single non-finite field
  // reaching `.toFixed()` in the status strip whitescreened the whole workspace
  // with no in-app recovery. Never let one bad row take the page down.
  const rawPosition = sharePositions[symbol.sym] ?? null;
  const position =
    rawPosition && Number.isFinite(rawPosition.qty) && Number.isFinite(rawPosition.avgPrice)
      ? rawPosition
      : null;

  // ── alerts + replay
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [tradeOpen, setTradeOpen] = useState(false);
  const [replayActive, setReplayActive] = useState(false);
  const [replayCursor, setReplayCursor] = useState(0);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replaySpeed, setReplaySpeed] = useState(2);
  const [toast, setToast] = useState<{ id: number; text: string; tone?: "ok" | "warn" } | null>(null);
  const showToast = (text: string, tone?: "ok" | "warn") => setToast({ id: Date.now(), text, tone });
  // The plan's saved-workspace cap — /api/workspaces answers 402 with the
  // paywall body (lib/billing/gate.ts); this holds it until dismissed.
  const [nudge, setNudge] = useState<PaywallBody | null>(null);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(id);
  }, [toast]);

  // ── live data
  const [bars, setBars] = useState<Bar[]>([]);
  // What `bars` are bars of, e.g. "AAPL|5m|live". It changes in the same update
  // as the bars of a NEW series and stays put while that series refetches or
  // ticks: that is how the chart tells "show something else" (refit, play the
  // entrance) from "the same thing again" (keep the view). See Chart.tsx.
  const [seriesId, setSeriesId] = useState("");
  // The series the page wants right now, and what is on screen, for callbacks
  // that outlive a render.
  const wantRef = useRef("");
  wantRef.current = `${symbol.sym}|${timeframe}`;
  const shownRef = useRef<{ id: string; bars: Bar[] }>({ id: "", bars: [] });
  shownRef.current = { id: seriesId, bars };
  const [meta, setMeta] = useState<{ exchangeName?: string; currency?: string; regularMarketPrice?: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [fetchErr, setFetchErr] = useState<string | null>(null);
  // true when the visible bars are the deterministic synthetic tape (the live
  // feed was unavailable) rather than real quotes — surfaced honestly in the bar.
  const [synthetic, setSynthetic] = useState(false);
  // true when the site has no source for the symbol at all: the pane is empty
  // and says so (lib/pro/no-feed.ts), and nothing is refetched.
  const [noFeed, setNoFeed] = useState(false);

  // Mark the open position to the latest bar. Declared here rather than beside
  // `position` because it needs `bars`, which is fetched below.
  const lastPrice = bars[bars.length - 1]?.c ?? null;
  // moveOrder is defined above `bars`, so it reads the mark through a ref.
  lastPriceRef.current = lastPrice;
  const livePnl = unrealizedPnl(position, lastPrice ?? NaN);

  // Feed the order book. Every price update sweeps working orders for this
  // symbol, so a resting limit/stop fills the moment the market reaches it.
  // Replay is excluded: filling against historical bars would book trades that
  // never happened.
  const markPrice = usePaper((st) => st.markPrice);
  useEffect(() => {
    if (replayActive || lastPrice == null) return;
    markPrice(symbol.sym, lastPrice);
  }, [markPrice, symbol.sym, lastPrice, replayActive]);

  // Working orders for the charted symbol, drawn as lines.
  const allOrders = usePaper((st) => st.orders);

  // THE FILL RITUAL — a fill is the emotional peak of a trading sim and it
  // used to be a silent state mutation. Diff order statuses: anything that
  // just became "filled" (resting order filling, or a market order arriving
  // already-filled) spawns a ~700ms pulse on the chart at its fill price.
  // The first pass only primes the map so historical fills never replay.
  const [fillRituals, setFillRituals] = useState<
    { id: string; price: number; side: "buy" | "sell" }[]
  >([]);
  const orderStatusRef = useRef<Map<string, string> | null>(null);
  useEffect(() => {
    const prev = orderStatusRef.current;
    orderStatusRef.current = new Map(allOrders.map((o) => [o.id, o.status]));
    if (!prev) return; // priming pass
    const fresh: { id: string; price: number; side: "buy" | "sell" }[] = [];
    for (const o of allOrders) {
      if (o.status !== "filled" || o.sym !== symbol.sym) continue;
      const was = prev.get(o.id);
      if (was === "filled" || was === "cancelled" || was === "expired") continue;
      const price = o.fillPrice ?? o.limitPrice ?? o.stopPrice;
      if (!Number.isFinite(price)) continue;
      fresh.push({ id: o.id, price: price as number, side: o.side });
    }
    if (fresh.length) {
      setFillRituals((cur) => [...cur, ...fresh]);
      const ids = new Set(fresh.map((f) => f.id));
      window.setTimeout(
        () => setFillRituals((cur) => cur.filter((f) => !ids.has(f.id))),
        900
      );
    }
  }, [allOrders, symbol.sym]);

  const workingOrders = useMemo(() => {
    const live = allOrders.filter((o) => o.status === "working" && o.sym === symbol.sym);
    const lines = live
      .map((o) => ({
        id: o.id,
        side: o.side,
        type: o.type as "limit" | "stop",
        price: (o.type === "limit" ? o.limitPrice : o.stopPrice) ?? 0,
        qty: o.qty,
        reduceOnly: !!o.reduceOnly,
        pending: false,
      }))
      .filter((o) => o.price > 0);

    // A resting ENTRY carries its bracket as intent, not yet as orders — the
    // exits are only created when it fills. Without drawing them you set a take
    // profit and a stop loss and then see nothing on the chart, which reads as
    // the feature being broken. Draw them as pending previews so the plan is
    // visible before the entry is hit.
    for (const o of live) {
      if (o.reduceOnly) continue;
      const exitSide = o.side === "buy" ? "sell" : "buy";
      if (o.takeProfit) {
        lines.push({
          id: `${o.id}:tp`, side: exitSide, type: "limit",
          price: o.takeProfit, qty: o.qty, reduceOnly: true, pending: true,
        });
      }
      if (o.stopLoss) {
        lines.push({
          id: `${o.id}:sl`, side: exitSide, type: "stop",
          price: o.stopLoss, qty: o.qty, reduceOnly: true, pending: true,
        });
      }
    }
    return lines;
  }, [allOrders, symbol.sym]);
  const cancelOrder = usePaper((st) => st.cancelOrder);
  const moveOrderRaw = usePaper((st) => st.moveOrder);
  /** Drag-commit for the chart's order lines; surfaces a refusal as a toast. */
  const moveOrder = useCallback(
    (id: string, price: number) => {
      const res = moveOrderRaw(id, price, lastPriceRef.current ?? undefined);
      if (!res.ok) showToast(res.error ?? "Could not move order", "warn");
      return res;
    },
    [moveOrderRaw]
  );

  // Right-click on the chart: rest a limit at that price, or drop an alert.
  const submitOrderStore = usePaper((st) => st.submitOrder);
  const tradeAtPrice = useCallback(
    (side: "buy" | "sell", price: number) => {
      const res = submitOrderStore({
        sym: symbol.sym,
        side,
        type: "limit",
        qty: 100,
        limitPrice: Math.round(price * 100) / 100,
        tif: "week",
        marketPrice: lastPriceRef.current ?? undefined,
      });
      if (!res.ok) showToast(`Rejected: ${res.error}`, "warn");
      else showToast(`Limit ${side} 100 ${symbol.sym} @ ${price.toFixed(2)} is working`, "ok");
    },
    [submitOrderStore, symbol.sym]
  );
  const alertAtPrice = useCallback(
    (price: number) => {
      const last = lastPriceRef.current;
      setAlerts((prev) => [
        ...prev,
        {
          id: `al-${Date.now()}`,
          price: Math.round(price * 100) / 100,
          // The alert should fire when price REACHES the level from here.
          cond: last != null && price < last ? "below" : "above",
          note: "from chart",
        },
      ]);
      showToast(`Alert set @ ${price.toFixed(2)}`, "ok");
    },
    []
  );

  // TradingView-style ✕ on the position line: flatten at the last price.
  const closeAtMarket = () => {
    if (!position || lastPrice == null || replayActive) return;
    const res = placePaperOrder({
      sym: symbol.sym,
      side: position.qty > 0 ? "sell" : "buy",
      type: "market",
      qty: Math.abs(position.qty),
      price: lastPrice,
    });
    if (!res.ok) {
      showToast(`Close rejected: ${res.error}`, "warn");
      return;
    }
    const pnl = (lastPrice - position.avgPrice) * position.qty;
    showToast(`✓ Closed ${symbol.sym} — ${pnl >= 0 ? "+" : "−"}$${Math.abs(pnl).toFixed(2)} realized`, pnl >= 0 ? "ok" : "warn");
  };

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setFetchErr(null);
    setNoFeed(false);
    (async () => {
      // The body of a failed answer, kept for the catch: its `reason` says
      // whether the symbol is missing for now or was never carried here.
      let answer: { reason?: unknown } | null = null;
      try {
        const r = await fetch(`/api/quote?symbol=${encodeURIComponent(symbol.sym)}&tf=${timeframe}`);
        const j = await r.json();
        answer = j;
        if (!alive) return;
        if (!j.ok) throw new Error(j.error || "quote failed");
        barsSymRef.current = symbol.sym;
        barsTfRef.current = timeframe;
        setBars(reconcileLive(j.bars as Bar[], j.meta, symbol.sym, freshestRef, rollStep(timeframe, j.meta?.marketState)));
        setSeriesId(`${symbol.sym}|${timeframe}|live`);
        setMeta(j.meta || null);
        setSynthetic(false);
      } catch {
        if (!alive) return;
        barsSymRef.current = symbol.sym;
        barsTfRef.current = timeframe;
        setMeta(null);
        setFetchErr(null);
        if (isNoFeed(answer, symbol.sym)) {
          // Nothing here carries this symbol (an index, an Indian listing, a
          // ticker nobody listed). An empty pane that says so: a made-up tape
          // would be an invented chart of a real market.
          setBars(NO_BARS);
          setSeriesId(`${symbol.sym}|${timeframe}|none`);
          setSynthetic(false);
          setNoFeed(true);
          return;
        }
        // A symbol the site does carry, with the feed not answering (a provider
        // down, offline): fall back to a deterministic synthetic tape so the
        // terminal stays fully usable (draw / indicators / replay). Labelled
        // synthetic in the app bar — never presented as real quotes.
        setBars(syntheticBars(symbol.sym, timeframe) as Bar[]);
        setSeriesId(`${symbol.sym}|${timeframe}|sim`);
        setSynthetic(true); // we HAVE bars (synthetic) — not a dead error state
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, [symbol.sym, timeframe]);

  // refresh quote every 30s if not in replay, and not for a symbol the site
  // has no source for: asking again every half minute changes nothing
  useEffect(() => {
    if (replayActive || noFeed) return;
    const want = `${symbol.sym}|${timeframe}`;
    const id = setInterval(async () => {
      try {
        const r = await fetch(`/api/quote?symbol=${encodeURIComponent(symbol.sym)}&tf=${timeframe}`);
        const j = await r.json();
        // Another symbol or bar size was picked while this was in flight: these
        // bars are of a series nobody is looking at, and used to be drawn anyway.
        if (wantRef.current !== want) return;
        if (j.ok) {
          barsSymRef.current = symbol.sym;
          barsTfRef.current = timeframe;
          // A refetch of the live series on screen: what is showing goes along,
          // so the bars the chart built from ticks outlast a feed that is a
          // minute behind.
          const shown = shownRef.current;
          const same = shown.id === `${want}|live` ? shown.bars : null;
          setBars(reconcileLive(j.bars as Bar[], j.meta, symbol.sym, freshestRef, rollStep(timeframe, j.meta?.marketState), same));
          // The same id while the feed stays live, so the chart keeps its view;
          // a recovery from the made-up tape is a different series.
          setSeriesId(`${want}|live`);
          setMeta(j.meta || null);
          setSynthetic(false); // feed recovered (or a key was added) → back to live
        }
      } catch {}
    }, 30000);
    return () => clearInterval(id);
  }, [symbol.sym, timeframe, replayActive, noFeed]);

  // Live tick → developing candle. The quote rail polls every 15s while the
  // bars proxy caches for 30s, so the chart's last price could sit a few cents
  // behind the rail (326.81 on the tag vs 326.94 in the rail). Patching the
  // fresh trade price into the last bar — close, stretched high/low — makes
  // the tag, legend, P&L sweep and the rail read one number, the way a
  // terminal's tick stream drives the current bar. Replay stays untouched:
  // live ticks must never rewrite history mid-scrub.
  const onLiveQuote = useCallback(
    (sym: string, last: number, marketTime?: number, marketState?: string) => {
      if (replayActive || !Number.isFinite(last)) return;
      if (sym !== barsSymRef.current) return;
      const t = marketTime ?? 0;
      const f = freshestRef.current;
      if (f && f.sym === sym && f.t > t) return; // stale cache hit — never walk the tape backwards
      freshestRef.current = { sym, price: last, t };
      // With the market shut the candles are left as the feed lists them: a
      // print after the close is one odd lot, and folded into the last candle
      // it bent the session's close (lib/pro/live-candle.ts, isShut).
      if (isShut(marketState)) return;
      // Inside the developing bar the trade moves it; past its end, on an
      // intraday frame while the market trades, it opens the next bar
      // (lib/pro/live-candle.ts). The step is that of the bars on screen, which lag
      // the timeframe state by one fetch after a switch.
      const step = rollStep(barsTfRef.current, marketState);
      setBars((prev) => foldTrade(prev, last, t ? t * 1000 : undefined, step));
    },
    [replayActive]
  );

  // The chart listens to the live stream (lib/streaming): a price about every
  // two seconds while the market trades. It used to hear one only from the
  // watchlist's 15 s poll, so the last candle stood still for a quarter of a
  // minute at a time. The watchlist still calls onLiveQuote; the older of two
  // prices is dropped above. Indian listings are lagged by policy and never
  // tick (lib/region.ts).
  const streamed = useLiveQuote(replayActive ? null : symbol.sym);
  useEffect(() => {
    if (!streamed || streamed.delayed) return;
    if (streamed.sym.toUpperCase() !== symbol.sym.toUpperCase()) return;
    onLiveQuote(symbol.sym, streamed.last, streamed.marketTime ?? undefined, streamed.marketState);
  }, [streamed, symbol.sym, onLiveQuote]);
  // With the regular session shut the candles stand as the feed lists them
  // (isShut), and the stretch that is on shows as a line of its own.
  const liveMark = useMemo(
    () => (streamed && streamed.sym.toUpperCase() === symbol.sym.toUpperCase() ? sessionMark(streamed) : null),
    [streamed, symbol.sym]
  );

  // intro fade
  useEffect(() => {
    const id = setTimeout(() => setIntro(false), 900);
    return () => clearTimeout(id);
  }, []);

  // reset replay cursor when bars change
  useEffect(() => { setReplayCursor(Math.max(0, bars.length - 1)); }, [bars.length]);

  // chart imperative ref for snapshot/fit
  const chartRef = useRef<ChartHandle>(null);

  // A range button is a span of time and the bar size that suits it
  // (lib/pro/ranges.ts): "1D" is the last session in 5-minute bars, "1Y" a year
  // of daily ones. The view is fitted once bars of that size are on screen: at
  // once when they already are, otherwise when they arrive (the effect below).
  const fitRange = (p: string, series: Bar[]) => {
    const plan = rangePlan(p, symbol.sym);
    if (plan && series.length) chartRef.current?.fit(rangeBars(series, plan));
  };
  const onPreset = (p: string) => {
    const plan = rangePlan(p, symbol.sym);
    if (!plan) return;
    setPreset(p);
    if (plan.tf !== timeframe) setTimeframe(plan.tf);
    else fitRange(p, bars);
  };
  // A new series is on screen: if a range is lit and these bars are the size it
  // asks for, show that range of them. A layout effect like the chart's own
  // refit, which as the child's runs first: both land before the first paint
  // of the new bars, so the range is what appears, not 120 bars and then it.
  useLayoutEffect(() => {
    if (!seriesId || !preset) return;
    if (rangePlan(preset, symbol.sym)?.tf === timeframe) fitRange(preset, bars);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seriesId]);
  // A lit range follows the symbol: crypto and stocks use different bar sizes
  // for three of them.
  useEffect(() => {
    if (!preset) return;
    const plan = rangePlan(preset, symbol.sym);
    if (plan && plan.tf !== timeframe) setTimeframe(plan.tf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol.sym]);
  // The user picked a bar size, or zoomed or scrolled by hand: the view is no
  // longer any of the ranges, so none stays lit.
  const clearPreset = useCallback(() => setPreset(""), []);
  const pickTimeframe = useCallback((tf: string) => { setPreset(""); setTimeframe(tf); }, []);

  // ── workspace save/load (Publish)
  // When signed in: persists to /api/workspaces (Mongo). When not: falls
  // back to localStorage so anonymous users still get a saved layout.
  const saveWorkspace = async () => {
    const ws: Workspace = { symbol, timeframe, drawings, indicators, layout, chart: chartType, color, alerts };
    // Always cache locally as a fallback.
    try { localStorage.setItem("lb-pro-workspace", JSON.stringify(ws)); } catch {}

    // Try server-side save (requires auth).
    try {
      const r = await fetch("/api/workspaces", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "pro",
          name: `${symbol.sym} · ${timeframe}`,
          state: ws,
          isPublic: false,
        }),
      });
      if (r.status === 401) {
        // Not signed in — share-link fallback.
        navigator.clipboard
          .writeText(`${location.origin}/pro?ws=${encodeURIComponent(btoa(JSON.stringify(ws)))}`)
          .catch(() => {});
        showToast("Saved locally · sign in to sync across devices", "ok");
        return;
      }
      const j = await r.json();
      if (isPaywall(r.status, j)) {
        // Plan cap on saved workspaces. The layout is already in localStorage
        // (above); the nudge says what lifts the cap.
        setNudge(j);
        showToast("Saved locally · plan limit on synced workspaces", "warn");
        return;
      }
      if (!j.ok) throw new Error(j.error || "save failed");
      showToast(`Saved as "${j.workspace.name}" — synced to your account`, "ok");
    } catch (e) {
      showToast(`Save failed: ${(e as Error).message}`, "warn");
    }
  };

  // load shared / saved
  useEffect(() => {
    if (typeof window === "undefined") return;
    const url = new URL(location.href);
    const wsParam = url.searchParams.get("ws");
    try {
      const raw = wsParam ? atob(wsParam) : localStorage.getItem("lb-pro-workspace");
      if (!raw) return;
      const ws = JSON.parse(raw) as Workspace;
      setSymbol(ws.symbol);
      setTimeframe(ws.timeframe);
      if (ws.timeframe !== DEFAULT_WORKSPACE.timeframe) setPreset(""); // a saved bar size is not a range
      // Load a workspace WITHOUT recording an undo entry (there is nothing to
      // undo back to), but still through the funnel so drawingsRef stays in
      // sync — otherwise the first edit after a load would compute from the
      // pre-load array and silently discard the loaded drawings.
      commitDrawings(ws.drawings || []);
      setIndicators(ws.indicators || []);
      setLayout(ws.layout || 1);
      setChartType(ws.chart || "candles");
      setColor(ws.color || "#00ff87");
      setAlerts(ws.alerts || []);
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── alert fire handler
  const onAlertFire = useCallback((a: Alert) => {
    setAlerts((cur) => cur.map((x) => (x.id === a.id ? { ...x, triggered: true } : x)));
    showToast(`⚡ Alert · ${symbol.sym} ${a.cond} ${a.price.toFixed(2)}${a.note ? ` — ${a.note}` : ""}`, "warn");
  }, [symbol.sym]);

  // ── fullscreen
  const wrapperRef = useRef<HTMLDivElement>(null);
  const toggleFullscreen = async () => {
    const el = wrapperRef.current || document.documentElement;
    try {
      if (!document.fullscreenElement) {
        if (!el.requestFullscreen) {
          showToast("Fullscreen not supported in this browser", "warn");
          return;
        }
        await el.requestFullscreen();
      } else {
        await document.exitFullscreen?.();
      }
    } catch (e) {
      showToast(`Fullscreen blocked: ${(e as Error).message || "browser refused"}`, "warn");
    }
  };

  // ── trade drawer
  const onTrade = () => setTradeOpen(true);

  // The desk's actions, addressable from the ⌘K Command Deck — hotkeys shown
  // where a direct one exists, so the deck doubles as the shortcut reference.
  useEffect(() => {
    return registerCommands("pro", [
      { id: "pro-search", label: "Search symbol / change interval", group: "chart", hotkey: "any key", run: () => setSearch({ open: true, seed: "" }) },
      { id: "pro-log", label: logScale ? "Switch to linear scale" : "Switch to log scale", group: "chart", run: () => setLogScale((v) => !v) },
      { id: "pro-replay", label: "Start bar replay", group: "chart", run: startReplay },
      { id: "pro-trade", label: "Open the trade ticket", group: "trade", run: onTrade },
      { id: "pro-save", label: "Save · share workspace", group: "workspace", run: () => void saveWorkspace() },
      { id: "pro-undo", label: "Undo drawing", group: "chart", hotkey: "⌘Z", run: undo },
      { id: "pro-tool-trend", label: "Trend line tool", group: "tools", hotkey: "⌥T", run: () => setTool("trendline") },
      { id: "pro-tool-horiz", label: "Horizontal line tool", group: "tools", hotkey: "⌥H", run: () => setTool("horizontal") },
      { id: "pro-tool-fib", label: "Fib retracement tool", group: "tools", hotkey: "⌥F", run: () => setTool("fib") },
      { id: "pro-fullscreen", label: "Toggle fullscreen", group: "view", run: () => void toggleFullscreen() },
    ]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [logScale]);

  // ── replay activation
  const startReplay = () => {
    if (loading) {
      showToast("Bars still loading — try again in a sec", "warn");
      return;
    }
    if (!bars.length) {
      showToast(fetchErr ? `Can't replay — ${fetchErr}` : "No bars yet for this symbol", "warn");
      return;
    }
    setReplayActive(true);
    setReplayCursor(Math.max(20, Math.floor(bars.length * 0.6)));
    setReplayPlaying(false);
    showToast("Replay armed — drag the slider or press play", "ok");
  };

  const symbolMetaForChart = useMemo(() => {
    return { sym: symbol.sym, exch: meta?.exchangeName || symbol.exch || "" };
  }, [symbol, meta]);

  // ── what the guide can do here (components/guide) ──
  // We keep a per-render `latest` ref of the real implementations (so they always
  // see fresh state), and expose a STABLE `voiceActions` object that delegates to
  // it — so the guide holds one desk for as long as the page is open.
  // Live mirrors so a multi-action reply (e.g. "set colour red then draw a line")
  // reads the value the previous action just set, not the stale render snapshot.
  const colorRef = useRef(color); colorRef.current = color;
  const barsRef = useRef<Bar[]>(bars); barsRef.current = bars;
  const alertsRef = useRef<Alert[]>(alerts); alertsRef.current = alerts;

  // helpers for agent-drawn objects: bar index from "N bars ago", unique ids
  const idxFromAgo = (ago = 0) => {
    const li = Math.max(0, barsRef.current.length - 1);
    return Math.max(0, Math.min(li, li - Math.max(0, Math.round(ago))));
  };
  const hasBars = () => barsRef.current.length > 0;
  const rid = () => `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const readLS = <T,>(k: string, fallback: T): T => {
    try { return JSON.parse(localStorage.getItem(k) || "null") ?? fallback; } catch { return fallback; }
  };
  // RightPanel owns the watchlist; we send it an intent rather than writing
  // localStorage behind its back (which raced its own persist effect).
  const watchlistIntent = (kind: "add" | "remove", ticker: string) => {
    try { window.dispatchEvent(new CustomEvent(`lb-watchlist-${kind}`, { detail: { ticker } })); } catch {}
  };

  const voiceLatest = useRef<VoiceActions | null>(null);
  voiceLatest.current = {
    // ── chart ──
    setSymbolByTicker: async (ticker: string) => {
      const t = ticker.trim().toUpperCase();
      if (!t) return { ok: false, error: "no ticker" };
      const seed = SEED_SYMBOLS.find((s) => s.sym === t);
      if (seed) { setSymbol(seed); return { ok: true, symbol: seed.sym, name: seed.name }; }
      try {
        const r = await fetch(`/api/symbol-search?q=${encodeURIComponent(t)}`);
        const j = await r.json();
        const items = (j.items || []) as { sym: string; name: string; exch: string }[];
        const hit = items.find((x) => x.sym === t) ?? items[0];
        if (!hit) return { ok: false, error: `there is no ${t} here` };
        if (hit?.sym) { const s = { sym: hit.sym, name: hit.name, exch: hit.exch }; setSymbol(s); return { ok: true, symbol: s.sym, name: s.name }; }
      } catch { /* fall through to raw ticker */ }
      setSymbol({ sym: t, name: t, exch: "" });
      return { ok: true, symbol: t, name: t };
    },
    setTimeframe: pickTimeframe,
    setChartType: (c: string) => setChartType(c as Workspace["chart"]),
    setLayout,
    setRangePreset: (p: string) => onPreset(p),
    zoomTo: (n: number) => { setPreset(""); chartRef.current?.fit(Math.max(5, Math.round(n))); },
    toggleFullscreen,
    snapshot: () => chartRef.current?.snapshot(),
    saveWorkspace: () => { void saveWorkspace(); },
    // ── indicators ──
    addIndicator: (id: string) => setIndicators((cur) => (cur.includes(id) ? cur : [...cur, id])),
    removeIndicator: (id: string) => setIndicators((cur) => cur.filter((x) => x !== id)),
    clearIndicators: () => setIndicators([]),
    // ── drawing ──
    selectTool: (t: string) => setTool(t as ToolKind),
    setColor: (c: string) => setColor(c),
    drawHorizontal: (price: number) =>
      setDrawings((cur) => [...cur, { id: `d-${rid()}`, tool: "horizontal", p: price, color: colorRef.current, sym: symbol.sym }]),
    drawTrendline: (fromPrice, toPrice, fromBarsAgo = 30, toBarsAgo = 0) => {
      if (!hasBars()) return;
      setDrawings((cur) => [...cur, {
        id: `d-${rid()}`, tool: "trendline",
        a: { i: idxFromAgo(fromBarsAgo), p: fromPrice },
        b: { i: idxFromAgo(toBarsAgo), p: toPrice }, color: colorRef.current, sym: symbol.sym, tf: timeframe,
      }]);
    },
    drawFib: (fromPrice, toPrice) => {
      if (!hasBars()) return;
      setDrawings((cur) => [...cur, {
        id: `d-${rid()}`, tool: "fib",
        a: { i: idxFromAgo(30), p: fromPrice },
        b: { i: idxFromAgo(0), p: toPrice }, sym: symbol.sym, tf: timeframe,
      }]);
    },
    drawRect: (fromPrice, toPrice, fromBarsAgo = 20, toBarsAgo = 0) => {
      if (!hasBars()) return;
      setDrawings((cur) => [...cur, {
        id: `d-${rid()}`, tool: "rect",
        a: { i: idxFromAgo(fromBarsAgo), p: fromPrice },
        b: { i: idxFromAgo(toBarsAgo), p: toPrice }, color: colorRef.current, sym: symbol.sym, tf: timeframe,
      }]);
    },
    drawText: (price, text, barsAgo = 0) => {
      if (!hasBars()) return;
      setDrawings((cur) => [...cur, {
        id: `d-${rid()}`, tool: "text", a: { i: idxFromAgo(barsAgo), p: price }, text, color: colorRef.current, sym: symbol.sym, tf: timeframe,
      }]);
    },
    clearDrawings: () => setDrawings((cur) => cur.filter((d) => d.sym && d.sym !== symbol.sym)),
    undo,
    redo,
    // ── alerts ──
    createAlert: (price: number, cond: "above" | "below", note?: string) => {
      // unique id — several create_alert actions can land in one model reply
      const a: Alert = { id: `al-${rid()}`, price, cond, note, triggered: false };
      alertsRef.current = [...alertsRef.current, a];
      setAlerts((cur) => [...cur, a]);
      showToast(`⚡ Alert · ${symbol.sym} ${cond} ${price.toFixed(2)}`, "ok");
    },
    deleteAlert: (price: number) => {
      // Match by identity against the live mirror, never by a precomputed index —
      // two deletes in one reply used to remove the wrong alert.
      const tol = Math.max(0.01, Math.abs(price) * 0.005);
      const target = alertsRef.current.find((a) => Math.abs(a.price - price) <= tol);
      if (!target) return false;
      alertsRef.current = alertsRef.current.filter((a) => a.id !== target.id);
      setAlerts((cur) => cur.filter((a) => a.id !== target.id));
      return true;
    },
    clearAlerts: () => { alertsRef.current = []; setAlerts([]); },
    openAlerts: (open: boolean) => setAlertsOpen(open),
    // ── replay ──
    startReplay,
    stopReplay: () => { setReplayActive(false); setReplayPlaying(false); },
    setReplayPlaying: (p: boolean) => setReplayPlaying(p),
    setReplaySpeed: (s: number) => setReplaySpeed(Math.max(1, Math.min(10, Math.round(s)))),
    replaySeek: ({ to, step }) => setReplayCursor((c) => {
      const max = Math.max(0, bars.length - 1);
      const next = to != null ? to : c + (step ?? 0);
      return Math.max(0, Math.min(max, Math.round(next)));
    }),
    // ── trading ──
    openTradePanel: (open: boolean) => setTradeOpen(open),
    // ── watchlist ──
    addToWatchlist: (ticker: string) => {
      const t = ticker.trim().toUpperCase();
      if (t) watchlistIntent("add", t);
    },
    removeFromWatchlist: (ticker: string) => {
      const t = ticker.trim().toUpperCase();
      if (t) watchlistIntent("remove", t);
    },
    // ── state read-back ──
    getWorkspaceState: () => ({
      symbol: symbol.sym,
      timeframe,
      chartType,
      layout,
      rangePreset: preset,
      tool,
      color,
      indicators,
      // scoped to the visible chart — the guide talks about what's on screen
      drawingCount: visibleDrawings.length,
      // capped — this is injected into the model prompt every turn
      alerts: alerts.slice(0, 20).map((a) => ({ price: a.price, cond: a.cond, note: a.note?.slice(0, 60), triggered: a.triggered })),
      orders: readLS<PlacedOrder[]>("lb-pro-orders", []).slice(0, 10)
        .map((o) => ({ side: o.side, qty: o.qty, sym: o.sym, price: o.price, type: o.type })),
      watchlist: readLS<string[]>("lb-pro-watchlist", []).slice(0, 30),
      replay: { active: replayActive, playing: replayPlaying, speed: replaySpeed, cursor: replayCursor, total: bars.length },
    }),
    // ── plumbing ──
    onOrderPlaced: (o: PlacedOrder) => showToast(`⚡ Paper ${o.side.toUpperCase()} ${o.qty} ${o.sym} placed`, "ok"),
    showToast,
  };

  // Stable delegate — always calls the freshest implementation above.
  const voiceActions = useMemo<VoiceActions>(() => {
    const L = () => voiceLatest.current!;
    return {
      setSymbolByTicker: (t) => L().setSymbolByTicker(t),
      setTimeframe: (tf) => L().setTimeframe(tf),
      setChartType: (c) => L().setChartType(c),
      setLayout: (n) => L().setLayout(n),
      setRangePreset: (p) => L().setRangePreset(p),
      zoomTo: (n) => L().zoomTo(n),
      toggleFullscreen: () => L().toggleFullscreen(),
      snapshot: () => L().snapshot(),
      saveWorkspace: () => L().saveWorkspace(),
      addIndicator: (id) => L().addIndicator(id),
      removeIndicator: (id) => L().removeIndicator(id),
      clearIndicators: () => L().clearIndicators(),
      selectTool: (t) => L().selectTool(t),
      setColor: (c) => L().setColor(c),
      drawHorizontal: (p) => L().drawHorizontal(p),
      drawTrendline: (a, b, c, d) => L().drawTrendline(a, b, c, d),
      drawFib: (a, b) => L().drawFib(a, b),
      drawRect: (a, b, c, d) => L().drawRect(a, b, c, d),
      drawText: (p, t, ago) => L().drawText(p, t, ago),
      clearDrawings: () => L().clearDrawings(),
      undo: () => L().undo(),
      redo: () => L().redo(),
      createAlert: (p, c, n) => L().createAlert(p, c, n),
      deleteAlert: (p) => L().deleteAlert(p),
      clearAlerts: () => L().clearAlerts(),
      openAlerts: (o) => L().openAlerts(o),
      startReplay: () => L().startReplay(),
      stopReplay: () => L().stopReplay(),
      setReplayPlaying: (p) => L().setReplayPlaying(p),
      setReplaySpeed: (s) => L().setReplaySpeed(s),
      replaySeek: (o) => L().replaySeek(o),
      openTradePanel: (o) => L().openTradePanel(o),
      addToWatchlist: (t) => L().addToWatchlist(t),
      removeFromWatchlist: (t) => L().removeFromWatchlist(t),
      getWorkspaceState: () => L().getWorkspaceState(),
      onOrderPlaced: (o) => L().onOrderPlaced?.(o),
      showToast: (t, tone) => L().showToast?.(t, tone),
    };
  }, []);

  const deskLatest = useRef<Omit<Desk, "actions"> | null>(null);
  deskLatest.current = {
    view: () => ({
      ...voiceActions.getWorkspaceState(), name: symbol.name || symbol.sym, bars, synthetic, noFeed,
      ready: !loading && bars.length > 0 && barsSymRef.current === symbol.sym && barsTfRef.current === timeframe,
    }),
    mark: (r) => {
      if (r.sym !== symbol.sym) return { levels: 0, lines: 0 };
      const label = (l: Level) => [l.side === "here" ? "Price is here" : l.side === "support" ? "Support" : "Resistance", l.frames.join(" ")].filter(Boolean).join(" · ");
      const levels = [...r.above, ...r.below, ...(r.here ? [r.here] : [])].map((l): Drawing => ({
        id: `g-${rid()}`, tool: "zone", p: l.p, lo: l.lo, hi: l.hi, side: l.side, strength: l.strength, text: label(l), sym: symbol.sym, by: "guide",
      }));
      const lines = linesOf(replayActive ? bars.slice(0, replayCursor + 1) : bars).map((l): Drawing => ({
        id: `g-${rid()}`, tool: "trendline", a: l.a, b: l.b, color: l.kind === "support" ? "#00c46a" : "#ff2e63", sym: symbol.sym, tf: timeframe, by: "guide",
      }));
      setDrawings((cur) => [...cur.filter((d) => d.by !== "guide" || d.sym !== symbol.sym), ...levels, ...lines]);
      return { levels: levels.length, lines: lines.length };
    },
    unmark: () => setDrawings((cur) => cur.filter((d) => d.by !== "guide" || d.sym !== symbol.sym)),
    place: (t) => {
      if (replayActive) return { ok: false, say: "No orders during a replay. Stop it first." };
      if (t.orderType === "limit") {
        const r = submitOrderStore({ sym: t.sym, side: t.side, type: "limit", qty: t.qty, limitPrice: t.estPrice, tif: "week", marketPrice: t.sym === symbol.sym ? lastPriceRef.current ?? undefined : undefined });
        return r.ok ? { ok: true, say: `The limit order is in: ${t.side} ${t.qty} ${t.sym} at ${t.estPrice.toFixed(2)}, on paper.` } : { ok: false, say: r.error ?? "The order was refused." };
      }
      const price = t.sym === symbol.sym ? lastPriceRef.current : null;
      if (price == null) return { ok: false, say: `Open ${t.sym} on the chart first, so there is a price to fill it at.` };
      const r = placePaperOrder({ sym: t.sym, side: t.side, type: "market", qty: t.qty, price });
      return r.ok ? { ok: true, say: `Done, on paper: ${t.side === "buy" ? "bought" : "sold"} ${t.qty} ${t.sym} at ${r.order.price.toFixed(2)}.` } : { ok: false, say: r.error };
    },
  };
  useEffect(() => setDesk({
    actions: voiceActions,
    view: () => deskLatest.current!.view(), mark: (r) => deskLatest.current!.mark(r), unmark: () => deskLatest.current!.unmark(), place: (t) => deskLatest.current!.place(t),
  }), [voiceActions]);

  // ── multi-pane layout
  const panes = useMemo(() => Array.from({ length: layout }, (_, i) => i), [layout]);
  const paneSymbols = useMemo<SymbolDef[]>(() => {
    // pane 0 follows the active symbol; the rest seed from defaults
    const fillers = SEED_SYMBOLS.filter((s) => s.sym !== symbol.sym).slice(0, layout - 1);
    return [symbol, ...fillers];
  }, [symbol, layout]);

  return (
    // <main>, not <div>: the root layout stopped claiming the main landmark
    // (it was nesting one inside every page's own), and /pro was one of only
    // two routes that never declared its own — leaving it with none at all.
    // The pitch deck's skin (globals.css, THE DECK SKIN), with opaque surfaces
    // (.deck-opaque): menus and panels sit over a live chart here.
    <main ref={wrapperRef} className="tap-floor deck deck-opaque flex min-h-screen flex-col bg-bg text-fg lg:h-screen lg:min-h-0 lg:overflow-hidden">
      {/* THE APP BAR (owner, 2026-11-17). No site navbar on /pro: it opens in
          its own tab from the navbar, and this bar is the page's one bar — the
          wordmark home, what this is, the workspace status, and the account.
          Relative + z-40 so the account panel opens over the toolbar below. */}
      <header className="deck-navbar relative z-40 flex h-11 items-center gap-3 px-3 sm:px-4">
        {/* The document's one h1. /pro shipped with no headings at all, so a
            screen reader landed on an unnamed page and had no outline to
            navigate. There is no visible title to promote here — the terminal
            identifies itself with a badge and a workspace strip — so the
            heading is screen-reader-only rather than invented chrome. */}
        <h1 className="sr-only">Pro terminal — charting, indicators and paper trading</h1>
        <Link href="/" aria-label="lazybull, home" className="deck-wordmark flex shrink-0 items-center">
          lazybull<span className="text-bull">.</span>
        </Link>
        <span aria-hidden className="h-5 w-px shrink-0 bg-border" />
        <span className="deck-label shrink-0 text-fg">Pro charts</span>
        <div className="ml-1 hidden items-center gap-2 t-label text-fg-dim md:flex">
          <span>Workspace · “godmode”</span>
          {loading && <span className="animate-pulse text-fg-faint">· Loading bars…</span>}
          {fetchErr && <span className="text-amber">· Error · {fetchErr}</span>}
        </div>
        {/* Provenance is NOT gated by width. The Nav's TruthBadge used to
            appear only at min-[1360px] (it has since moved off the nav, onto
            /trade and /trade/chain) and the workspace cluster above starts at
            md, which between them left a phone showing synthetic prices with
            nothing saying so. Disclosure is not a thing that should respond to a
            breakpoint. */}
        {synthetic && !loading && (
          <span
            className="ml-1"
            title="The live feed is not answering, so this is a practice tape made by the site, not real quotes."
          >
            <Chip tone="warn">Synthetic tape</Chip>
          </span>
        )}
        {/* The action cluster that used to sit here is gone. Every one of its
            four controls — alerts, fullscreen, trade, save — is wired into
            <TopBar/> immediately below with the SAME handlers, so the top 190px
            of this page carried five duplicated controls and TWO solid-green
            primaries firing the same function. One row of controls, one primary. */}
        <div className="ml-auto flex shrink-0 items-center">
          <AuthButtons always />
        </div>
      </header>

      <TopBar
        symbol={symbol}
        setSymbol={setSymbol}
        timeframe={timeframe}
        setTimeframe={pickTimeframe}
        chart={chartType}
        setChart={setChartType}
        indicators={indicators}
        toggleIndicator={(id) =>
          setIndicators((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]))
        }
        onReplay={startReplay}
        onAlert={() => setAlertsOpen(true)}
        layout={layout}
        setLayout={setLayout}
        onUndo={undo}
        onRedo={redo}
        onFullscreen={toggleFullscreen}
        onSnapshot={() => chartRef.current?.snapshot()}
        onTrade={onTrade}
        onPublish={saveWorkspace}
      />

      {/* <lg: toolbar+chart become a fixed-height band and the right panel stacks
          below (page scrolls); lg+: the original single-screen three-pane row. */}
      <div className="flex flex-1 flex-col lg:flex-row lg:overflow-hidden">
        {/* /var(--ui-zoom): html renders zoomed, so raw vh over-measures. */}
        <div className="flex h-[calc(62vh/var(--ui-zoom))] min-h-[26.25rem] shrink-0 overflow-hidden lg:h-auto lg:min-h-0 lg:flex-1">
        <LeftToolbar
          tool={tool}
          setTool={setTool}
          color={color}
          setColor={setColor}
          onClear={() => setDrawings((prev) => prev.filter((d) => d.sym && d.sym !== symbol.sym))}
          count={visibleDrawings.length}
        />

        <div className="relative flex flex-1 overflow-hidden">
          {/* On-chart order ticket — TradingView's SELL | qty | BUY, top-left.
              Only in trade mode: rendered unconditionally it sat exactly on the
              indicator legend, and clicks aimed at "remove EMA" landed on SELL. */}
          {tradeOpen && (
            <div className="pointer-events-none absolute left-2 top-8 z-20">
              <OrderTicket
                symbol={symbol.sym}
                price={lastPrice}
                disabled={replayActive}
                onResult={showToast}
              />
            </div>
          )}
          {/* Multi-pane chart layout */}
          <div className={`grid w-full h-full gap-px bg-border ${
            layout === 1 ? "grid-cols-1 grid-rows-1"
            : layout === 2 ? "grid-cols-2 grid-rows-1"
            : layout === 3 ? "grid-cols-3 grid-rows-1"
            : "grid-cols-2 grid-rows-2"
          }`}>
            {panes.map((p, i) => (
              <PaneChart
                key={p}
                primary={i === 0}
                symbol={i === 0 ? symbol : paneSymbols[i] || symbol}
                timeframe={timeframe}
                tool={tool}
                drawings={i === 0 ? visibleDrawings : []}
                setDrawings={i === 0 ? setDrawings : () => {}}
                color={color}
                indicators={i === 0 ? indicators : []}
                replayCursor={i === 0 && replayActive ? replayCursor : null}
                alerts={i === 0 ? alerts : []}
                onAlertFire={onAlertFire}
                chartRef={i === 0 ? chartRef : undefined}
                bars={i === 0 ? bars : undefined}
                seriesId={i === 0 ? seriesId : undefined}
                sessionMark={i === 0 ? liveMark : null}
                emptyNote={i === 0 && noFeed && !loading ? noFeedNote(symbol.sym) : null}
                onUserView={i === 0 ? clearPreset : undefined}
                meta={i === 0 ? meta : undefined}
                exchangeFallback={i === 0 ? symbolMetaForChart.exch : ""}
                chartType={chartType}
                position={i === 0 ? position : null}
                onClosePosition={i === 0 && !replayActive ? closeAtMarket : undefined}
                workingOrders={i === 0 ? workingOrders : []}
                fills={i === 0 ? fillRituals : undefined}
                onCancelOrder={i === 0 ? cancelOrder : undefined}
                onMoveOrder={i === 0 && !replayActive ? moveOrder : undefined}
                scale={logScale ? "log" : "linear"}
                onRemoveIndicator={i === 0 ? (id) => setIndicators((cur) => cur.filter((x) => x !== id)) : undefined}
                legendOffset={i === 0 && tradeOpen}
                onTradeAt={i === 0 && !replayActive ? tradeAtPrice : undefined}
                onAlertAt={i === 0 ? alertAtPrice : undefined}
              />
            ))}
          </div>

          {/* Toast */}
          <AnimatePresence>
            {toast && (
              <motion.div
                key={toast.id}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 12 }}
                className={`absolute inset-x-0 bottom-3 mx-auto w-fit surface-instrument border border-border bg-surface px-3 py-1.5 t-label ${
                  toast.tone === "warn" ? "text-amber" : "text-fg"
                }`}
              >
                {toast.text}
              </motion.div>
            )}
          </AnimatePresence>

          {/* Plan cap on save — the 402 nudge (lib/billing/gate.ts) */}
          {nudge && (
            <div className="absolute inset-x-0 bottom-12 z-30 mx-auto w-full max-w-sm px-3">
              <UpgradeNudge paywall={nudge} onClose={() => setNudge(null)} />
            </div>
          )}

          {/* Boot intro */}
          <AnimatePresence>
            {intro && (
              <motion.div
                initial={{ opacity: 1 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.4 }}
                className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-bg"
              >
                <div className="flex flex-col items-center gap-3">
                  <motion.div initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ duration: 0.4 }} className="font-display text-5xl tracking-tightest">
                    lazybull<span className="t-accent">.pro</span>
                  </motion.div>
                  <motion.div initial={{ width: 0 }} animate={{ width: "200px" }} transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }} className="h-px rule-grad" />
                  <div className="t-eyebrow text-fg-faint">Connecting to the market feed</div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        </div>

        {/* Docked order panel — the primary trading surface, the way a real
            terminal has one always in reach rather than behind a drawer. */}
        {tradeOpen && (
          <OrderPanel
            symbol={symbol.sym}
            price={lastPrice}
            disabled={replayActive}
            onResult={showToast}
            onClose={() => setTradeOpen(false)}
          />
        )}

        <RightPanel symbol={symbol} onPickSymbol={setSymbol} onQuote={onLiveQuote} noData={noFeed} />
      </div>

      {replayActive && (
        <ReplayBar
          total={bars.length}
          cursor={replayCursor}
          onChange={setReplayCursor}
          playing={replayPlaying}
          setPlaying={setReplayPlaying}
          speed={replaySpeed}
          setSpeed={setReplaySpeed}
          onClose={() => { setReplayActive(false); setReplayPlaying(false); }}
        />
      )}

      <SymbolSearch
        open={search.open}
        seed={search.seed}
        onClose={() => setSearch({ open: false, seed: "" })}
        onPickSymbol={(sm) => setSymbol(sm)}
        onPickInterval={pickTimeframe}
      />

      <TradingPanel
        chartSymbol={symbol.sym}
        chartLast={lastPrice}
        replayActive={replayActive}
        onResult={showToast}
      />

      <BottomBar
        preset={preset}
        onPreset={onPreset}
        log={logScale}
        onToggleLog={() => setLogScale((v) => !v)}
        status={[
          // Position first — it is the only line here that is about the user's
          // money rather than the workspace.
          position
            ? `${position.qty > 0 ? "Long" : "Short"} ${Math.abs(position.qty)} @ ${position.avgPrice.toFixed(2)} · ` +
              `${livePnl >= 0 ? "+" : "−"}$${Math.abs(livePnl).toFixed(2)}`
            : null,
          `${visibleDrawings.length} drawing`,
          `${indicators.length} indicator`,
          `${alerts.length} alert`,
          `${bars.length} bars`,
          // the terminal renders no footer; this is its disclaimer
          "paper only · not advice · not SEBI-registered",
        ]
          .filter(Boolean)
          .join(" · ")}
      />

      <AlertsPanel
        open={alertsOpen}
        onClose={() => setAlertsOpen(false)}
        symbol={symbol.sym}
        spot={bars[bars.length - 1]?.c ?? 0}
        alerts={alerts}
        setAlerts={setAlerts}
      />
      {/* The old TradeDrawer is gone. It was a fixed inset-0 z-110 overlay bound
          to the same `tradeOpen` flag as the docked OrderPanel, so it covered
          the new panel entirely — and it still booked through the legacy
          instant-fill path, which is why "limit" orders were filling at the
          market. The docked panel is now the only order surface. */}

    </main>
  );
}

// ── per-pane chart that fetches its own bars when secondary ──
function PaneChart({
  primary,
  symbol,
  timeframe,
  tool,
  drawings,
  setDrawings,
  color,
  indicators,
  replayCursor,
  alerts,
  fills,
  onAlertFire,
  chartRef,
  bars: barsProp,
  seriesId: seriesIdProp,
  sessionMark,
  emptyNote: emptyNoteProp,
  onUserView,
  meta: metaProp,
  exchangeFallback,
  chartType,
  position,
  onClosePosition,
  workingOrders,
  onCancelOrder,
  onMoveOrder,
  scale,
  onRemoveIndicator,
  onTradeAt,
  onAlertAt,
  legendOffset,
}: {
  primary: boolean;
  symbol: SymbolDef;
  timeframe: string;
  tool: ToolKind;
  drawings: Drawing[];
  setDrawings: (d: Drawing[] | ((prev: Drawing[]) => Drawing[])) => void;
  color: string;
  indicators: string[];
  chartType: Workspace["chart"];
  position: { qty: number; avgPrice: number } | null;
  onClosePosition?: () => void;
  workingOrders?: { id: string; side: "buy" | "sell"; type: "limit" | "stop"; price: number; qty: number; reduceOnly: boolean; pending?: boolean }[];
  onCancelOrder?: (id: string) => void;
  onMoveOrder?: (id: string, price: number) => { ok: boolean; error?: string };
  scale?: "linear" | "log";
  onRemoveIndicator?: (id: string) => void;
  onTradeAt?: (side: "buy" | "sell", price: number) => void;
  onAlertAt?: (price: number) => void;
  legendOffset?: boolean;
  replayCursor: number | null;
  alerts: Alert[];
  onAlertFire?: (a: Alert) => void;
  fills?: { id: string; price: number; side: "buy" | "sell" }[];
  chartRef?: React.RefObject<ChartHandle | null>;
  bars?: Bar[];
  /** Names the primary pane's bars (see the page's seriesId). */
  seriesId?: string;
  /** The price of the stretch that is on while the regular session is shut (the primary pane only). */
  sessionMark?: { price: number; label: string } | null;
  /** Primary pane only: the page's own "no source for this symbol" sentence. */
  emptyNote?: string | null;
  onUserView?: () => void;
  meta?: { exchangeName?: string } | null;
  exchangeFallback: string;
}) {
  // A secondary pane fetches bars of its own. The primary one shows the page's,
  // passed straight through: copied into state here they reached the chart one
  // render after the id that names them.
  const [own, setOwn] = useState<{ id: string; bars: Bar[]; meta: { exchangeName?: string } | null; none?: boolean }>({ id: "", bars: NO_BARS, meta: null });

  useEffect(() => {
    if (primary) return;
    let alive = true;
    const id = `${symbol.sym}|${timeframe}`;
    // secondary pane: the same two fallbacks as the primary. A symbol the site
    // has no source for gets an empty pane that says so; one it does carry,
    // with the feed not answering, gets the made-up practice tape.
    const fallBack = (answer: { reason?: unknown } | null) =>
      isNoFeed(answer, symbol.sym)
        ? setOwn({ id: `${id}|none`, bars: NO_BARS, meta: null, none: true })
        : setOwn({ id: `${id}|sim`, bars: syntheticBars(symbol.sym, timeframe) as Bar[], meta: null });
    (async () => {
      try {
        const r = await fetch(`/api/quote?symbol=${encodeURIComponent(symbol.sym)}&tf=${timeframe}`);
        const j = await r.json();
        if (!alive) return;
        if (!j.ok) { fallBack(j); return; }
        setOwn({ id: `${id}|live`, bars: j.bars as Bar[], meta: j.meta || null });
      } catch {
        if (alive) fallBack(null);
      }
    })();
    return () => { alive = false; };
  }, [primary, symbol.sym, timeframe]);

  const bars = primary ? barsProp || NO_BARS : own.bars;
  const meta = primary ? metaProp || null : own.meta;
  const seriesId = primary ? seriesIdProp : own.id;
  const emptyNote = primary ? emptyNoteProp ?? null : own.none && own.id.startsWith(`${symbol.sym}|`) ? noFeedNote(symbol.sym) : null;

  return (
    <div className="relative bg-bg">
      <Chart
        ref={chartRef as React.Ref<ChartHandle>}
        bars={bars}
        seriesId={seriesId}
        sessionMark={primary ? sessionMark : null}
        emptyNote={emptyNote}
        onUserView={onUserView}
        symbol={symbol.sym}
        exchange={meta?.exchangeName || exchangeFallback}
        timeframe={timeframe}
        tool={tool}
        drawings={drawings}
        setDrawings={setDrawings}
        color={color}
        indicators={indicators}
        chart={chartType}
        position={position}
        onClosePosition={onClosePosition}
        workingOrders={workingOrders}
        onCancelOrder={onCancelOrder}
        onMoveOrder={onMoveOrder}
        scale={scale}
        onRemoveIndicator={onRemoveIndicator}
        onTradeAt={onTradeAt}
        onAlertAt={onAlertAt}
        legendOffset={legendOffset}
        replayBar={replayCursor}
        alerts={alerts}
        onAlertFire={onAlertFire}
        fills={fills}
      />
    </div>
  );
}
