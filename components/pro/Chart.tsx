"use client";

import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  autoY,
  barOfX,
  ChartGeom,
  Drawing,
  fmt,
  innerH,
  innerW,
  priceOfY,
  ToolKind,
  Viewport,
  xOfBar,
  yOfPrice,
  FIB_LEVELS,
  FIB_COLORS,
  distToSeg,
  type Bar,
} from "./chartCore";
import { fmtAxisTime, fmtBarTime, keepWindow } from "./chartView";
import { bollinger, ema, ichimoku, macd, rsi, supertrend, vwap, type Series } from "./indicators";
import { backdropOf, selfContainedSvg } from "./snapshot";
import { narrate } from "@/lib/narrator";

/** Every indicator's exact shape — inferred from the math module itself so a
    renamed field breaks the build here instead of blanking a legend. */
type IndicatorData = {
  ema20?: Series;
  ema50?: Series;
  rsi?: Series;
  macd?: ReturnType<typeof macd>;
  bb?: ReturnType<typeof bollinger>;
  vwap?: Series;
  ichi?: ReturnType<typeof ichimoku>;
  st?: ReturnType<typeof supertrend>;
};

export type Alert = { id: string; price: number; cond: "above" | "below"; note?: string; triggered?: boolean };

type Props = {
  bars: Bar[];
  /** What `bars` are bars of. A new id is a different series: the chart refits
      and plays its entrance. The same id with a new array is that series
      again (a refetch, a live tick, a bar added) and keeps the window the user
      is looking at. Left out, every new array counts as a new series. */
  seriesId?: string;
  /** The user zoomed or scrolled the time axis by hand. */
  onUserView?: () => void;
  /** With the regular session shut, the price of the stretch that is on and
      its name (lib/pro/session-price.ts). Drawn as a quiet line of its own:
      the candles and the last-price tag stay the session's. */
  sessionMark?: { price: number; label: string } | null;
  /** Why there are no bars and none are coming (the site has no source for
      this symbol). Shown in place of the loading line, which otherwise pulses
      for as long as the pane is empty. */
  emptyNote?: string | null;
  symbol: string;
  exchange: string;
  timeframe: string;
  tool: ToolKind;
  drawings: Drawing[];
  setDrawings: (d: Drawing[] | ((prev: Drawing[]) => Drawing[])) => void;
  color: string;
  showVolume?: boolean;
  indicators: string[]; // ids
  replayBar?: number | null; // if set, hide bars after this index
  /** Price-series style. The TopBar switcher used to set state nothing read. */
  chart?: "candles" | "line" | "area" | "bars";
  /** Price-axis scale. Log flips every mapped element together (see chartCore). */
  scale?: "linear" | "log";
  /** Remove one indicator from the pane — the legend rows' per-row ✕. */
  onRemoveIndicator?: (id: string) => void;
  /** Right-click → place a resting limit at the clicked price. */
  onTradeAt?: (side: "buy" | "sell", price: number) => void;
  /** Right-click → create an alert at the clicked price. */
  onAlertAt?: (price: number) => void;
  /** Drop the indicator legend below the on-chart OrderTicket (trade mode),
      so the two can never share the top-left corner. */
  legendOffset?: boolean;
  /** Open share position in this symbol, drawn as an average-entry line. */
  position?: { qty: number; avgPrice: number } | null;
  /** Close-at-market for the position badge's ✕ (TradingView-style). */
  onClosePosition?: () => void;
  /** Resting orders for this symbol, drawn as cancellable lines. */
  workingOrders?: { id: string; side: "buy" | "sell"; type: "limit" | "stop"; price: number; qty: number; reduceOnly: boolean; pending?: boolean }[];
  /** Ephemeral fill events — each plays the ~700ms fill ritual at its price. */
  fills?: { id: string; price: number; side: "buy" | "sell" }[];
  onCancelOrder?: (id: string) => void;
  /** Commit a dragged order to a new price. Returns an error to surface. */
  onMoveOrder?: (id: string, price: number) => { ok: boolean; error?: string };
  alerts: Alert[];
  onAlertFire?: (a: Alert) => void;
};

export type ChartHandle = {
  snapshot: () => void;
  fit: (lastN: number) => void;
};

const PAD = { L: 16, R: 72, T: 12, B: 28 };
const VOLUME_FRAC = 0.18;

export const Chart = forwardRef<ChartHandle, Props>(function Chart(
  {
    bars: allBars,
    seriesId,
    onUserView,
    sessionMark = null,
    emptyNote = null,
    symbol,
    exchange,
    timeframe,
    tool,
    drawings,
    setDrawings,
    color,
    showVolume = true,
    indicators,
    replayBar = null,
    chart = "candles",
    scale = "linear",
    onRemoveIndicator,
    onTradeAt,
    onAlertAt,
    legendOffset = false,
    position = null,
    onClosePosition,
    workingOrders = [],
    fills,
    onCancelOrder,
    onMoveOrder,
    alerts,
    onAlertFire,
  },
  ref
) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 1000, h: 600 });

  // Apply replay cutoff
  const bars = useMemo(() => (replayBar != null ? allBars.slice(0, Math.max(2, replayBar + 1)) : allBars), [allBars, replayBar]);

  // Bottom panes (RSI, MACD)
  const bottomPanes: string[] = useMemo(() => indicators.filter((i) => i === "rsi" || i === "macd"), [indicators]);
  const paneH = bottomPanes.length ? 110 : 0;
  const totalBottomPanes = bottomPanes.length * paneH;

  const geom: ChartGeom = useMemo(
    () => ({
      width: size.w,
      height: size.h,
      padL: PAD.L,
      padR: PAD.R,
      padT: PAD.T,
      padB: PAD.B + (showVolume ? size.h * VOLUME_FRAC : 0) + totalBottomPanes,
    }),
    [size, showVolume, totalBottomPanes]
  );

  // Viewport
  const [vp, setVp] = useState<Viewport>(() => ({
    start: 0,
    span: 120,
    yMin: 0,
    yMax: 1,
  }));

  // A new series (another symbol or timeframe) refits to its last 120 bars and
  // replays the candle fast-forward entrance. The SAME series arriving again
  // keeps its window. This used to run for every new array, and the page makes
  // one on each 30 s refetch and each live tick: a range or a zoom lasted until
  // the next poll, and a new price arrived as a redraw of the whole chart
  // instead of a candle moving (owner, 2026-11-22).
  //
  // A layout effect, so the new window is in place before the browser paints:
  // as a passive effect it left one frame of the new bars in the old window,
  // which between a 1,300-bar daily chart and a 77-bar monthly one is a blank.
  const lastBarsRef = useRef<Bar[] | null>(null);
  const seriesRef = useRef<string | undefined>(undefined);
  const [introToken, setIntroToken] = useState(0);
  const [introPlaying, setIntroPlaying] = useState(true);
  useLayoutEffect(() => {
    const prev = lastBarsRef.current;
    if (prev === allBars) return;
    lastBarsRef.current = allBars;
    if (!allBars.length) return;
    if (seriesId !== undefined && seriesRef.current === seriesId && prev && prev.length) {
      setVp((v) => ({ ...v, ...keepWindow(v, prev, allBars) }));
      return;
    }
    seriesRef.current = seriesId;
    const span = Math.min(120, allBars.length || 120);
    const start = Math.max(0, allBars.length - span);
    const yr = autoY(allBars, start, span);
    setVp((v) => ({ ...v, start, span, yMin: yr.yMin, yMax: yr.yMax }));
    setYLocked(false);
    setIntroToken((n) => n + 1);
    setIntroPlaying(true);
  }, [allBars, seriesId]);

  // The per-candle fade-in is over within 0.75 s (a sweep of at most 450 ms,
  // see introStep, plus the 280 ms fade). Drop the animation class then, so
  // subsequent pan/zoom doesn't re-flicker the candles.
  useEffect(() => {
    if (!introPlaying) return;
    const t = setTimeout(() => setIntroPlaying(false), 800);
    return () => clearTimeout(t);
  }, [introToken, introPlaying]);

  // Refit viewport on replay enter/exit so the chart isn't blank.
  // (Slicing `allBars` for replay leaves the viewport anchored past the
  // sliced length until we explicitly re-fit.)
  const wasReplayingRef = useRef(false);
  useEffect(() => {
    const isReplaying = replayBar != null;
    if (isReplaying && !wasReplayingRef.current) {
      const cutoff = Math.max(2, (replayBar as number) + 1);
      const sliced = allBars.slice(0, cutoff);
      const span = Math.min(120, sliced.length || 120);
      const start = Math.max(0, sliced.length - span);
      const yr = autoY(sliced, start, span);
      setVp((v) => ({ ...v, start, span, yMin: yr.yMin, yMax: yr.yMax }));
      setYLocked(false);
    } else if (!isReplaying && wasReplayingRef.current) {
      const span = Math.min(120, allBars.length || 120);
      const start = Math.max(0, allBars.length - span);
      const yr = autoY(allBars, start, span);
      setVp((v) => ({ ...v, start, span, yMin: yr.yMin, yMax: yr.yMax }));
      setYLocked(false);
    }
    wasReplayingRef.current = isReplaying;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replayBar]);

  // Auto-pan during replay: if the cursor moves out of the visible window,
  // shift the viewport so the latest replay bar stays in view.
  useEffect(() => {
    if (replayBar == null) return;
    setVp((v) => {
      const rightEdge = v.start + v.span;
      const padding = Math.max(2, v.span * 0.05);
      if (replayBar > rightEdge - padding) {
        return { ...v, start: Math.max(0, replayBar + padding - v.span) };
      }
      if (replayBar < v.start) {
        return { ...v, start: Math.max(0, replayBar - v.span * 0.5) };
      }
      return v;
    });
  }, [replayBar]);

  // Resize observer
  useEffect(() => {
    if (!wrapRef.current) return;
    const ro = new ResizeObserver(([entry]) => {
      const r = entry.contentRect;
      setSize({ w: Math.max(320, r.width), h: Math.max(280, r.height) });
    });
    ro.observe(wrapRef.current);
    return () => ro.disconnect();
  }, []);

  // Auto-fit Y when scrolling unless user dragged Y
  const [yLocked, setYLocked] = useState(false);
  useEffect(() => {
    if (yLocked || !bars.length) return;
    const yr = autoY(bars, vp.start, vp.span);
    setVp((v) => ({ ...v, yMin: yr.yMin, yMax: yr.yMax }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vp.start, vp.span, bars, yLocked]);

  // ── interactions
  // Dragging a working order's line. `preview` is the price under the cursor,
  // rendered live so the handle tracks the pointer before anything is committed.
  const [orderDrag, setOrderDrag] = useState<{ id: string; preview: number } | null>(null);

  // THE FIDELITY LADDER — the crosshair lives OUTSIDE React's render. Raw
  // mousemove used to setState on this 1,700-line component, reconciling the
  // whole SVG per pointer event (a render flood on 120Hz input). Now the
  // pointer writes a ref and notifies (rAF-coalesced) only the three tiny
  // subscriber components that actually follow the cursor: the crosshair
  // overlay, the OHLC legend values, and the indicator legend values.
  const hoverPtRef = useRef<{ x: number; y: number } | null>(null);
  const hoverSubsRef = useRef(new Set<() => void>());
  const hoverRafRef = useRef(0);
  const hoverApi = useMemo<HoverApi>(
    () => ({
      subscribe: (fn: () => void) => {
        hoverSubsRef.current.add(fn);
        return () => {
          hoverSubsRef.current.delete(fn);
        };
      },
      get: () => hoverPtRef.current,
    }),
    []
  );
  const setHover = (pt: { x: number; y: number } | null) => {
    hoverPtRef.current = pt;
    if (hoverRafRef.current) return;
    hoverRafRef.current = requestAnimationFrame(() => {
      hoverRafRef.current = 0;
      for (const fn of hoverSubsRef.current) fn();
    });
  };
  // Right-click context menu: chart-space point + the price under the cursor.
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; price: number } | null>(null);

  useEffect(() => {
    if (!ctxMenu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setCtxMenu(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ctxMenu]);

  // Fold the scale prop into the viewport so every yOfPrice/priceOfY caller —
  // candles, drawings, order lines, crosshair — flips in the same frame.
  useEffect(() => {
    setVp((v) => (Boolean(v.log) === (scale === "log") ? v : { ...v, log: scale === "log" }));
  }, [scale]);
  const draftRef = useRef<Drawing | null>(null);
  const [draft, _setDraft] = useState<Drawing | null>(null);
  const setDraft = (next: Drawing | null | ((prev: Drawing | null) => Drawing | null)) => {
    const value = typeof next === "function" ? (next as (p: Drawing | null) => Drawing | null)(draftRef.current) : next;
    draftRef.current = value;
    _setDraft(value);
  };
  const panRef = useRef<{ x: number; y: number; vp: Viewport } | null>(null);
  // Read through a ref: the handlers below are bound once and must call the
  // page's latest callback.
  const userViewRef = useRef(onUserView);
  userViewRef.current = onUserView;
  const yAxisDragRef = useRef<{ y: number; vp: Viewport } | null>(null);
  const xAxisDragRef = useRef<{ x: number; vp: Viewport } | null>(null);

  // Axis-drag handlers — bound globally so dragging works even when the
  // pointer leaves the axis region during the drag.
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const yDrag = yAxisDragRef.current;
      const xDrag = xAxisDragRef.current;
      if (yDrag) {
        // Drag DOWN → expand price range (zoom out vertically).
        // Drag UP   → compress range (zoom in).
        const dy = e.clientY - yDrag.y;
        const startVp = yDrag.vp;
        const range = startVp.yMax - startVp.yMin;
        const center = (startVp.yMin + startVp.yMax) / 2;
        const factor = Math.exp(dy * 0.005);
        const newRange = Math.max(0.01, range * factor);
        setVp((v) => ({ ...v, yMin: center - newRange / 2, yMax: center + newRange / 2 }));
        setYLocked(true);
      }
      if (xDrag) {
        // Drag RIGHT → expand bar span (zoom out).
        // Drag LEFT  → compress span (zoom in).
        // Anchor the right edge so newer bars stay visible.
        const dx = e.clientX - xDrag.x;
        const startVp = xDrag.vp;
        const factor = Math.exp(-dx * 0.005);
        const newSpan = Math.max(20, Math.min((allBars.length || 1000), startVp.span * factor));
        const rightEdge = startVp.start + startVp.span;
        const newStart = rightEdge - newSpan;
        setVp((v) => ({ ...v, start: newStart, span: newSpan }));
        setYLocked(false);
        userViewRef.current?.();
      }
    };
    const onUp = () => {
      yAxisDragRef.current = null;
      xAxisDragRef.current = null;
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [allBars.length]);

  const onYAxisDown = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    yAxisDragRef.current = { y: e.clientY, vp };
  };
  const onYAxisDoubleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    // Reset price range to auto-fit visible bars.
    setYLocked(false);
    if (bars.length) {
      const yr = autoY(bars, vp.start, vp.span);
      setVp((v) => ({ ...v, yMin: yr.yMin, yMax: yr.yMax }));
    }
  };
  const onXAxisDown = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    xAxisDragRef.current = { x: e.clientX, vp };
  };
  const onXAxisDoubleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    // Reset span to last 120 bars (the default fit window).
    if (!allBars.length) return;
    const span = Math.min(120, allBars.length);
    const start = Math.max(0, allBars.length - span);
    const yr = autoY(allBars, start, span);
    setVp((v) => ({ ...v, start, span, yMin: yr.yMin, yMax: yr.yMax }));
    setYLocked(false);
    userViewRef.current?.();
  };
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const screenPt = (e: React.MouseEvent | MouseEvent | WheelEvent | React.WheelEvent) => {
    const rect = wrapRef.current!.getBoundingClientRect();
    return { x: (e as MouseEvent).clientX - rect.left, y: (e as MouseEvent).clientY - rect.top };
  };
  const dataPt = (x: number, y: number) => ({ i: barOfX(x, vp, geom), p: priceOfY(y, vp, geom) });
  const newId = () => `dr-${Math.random().toString(36).slice(2, 8)}`;

  const panPendingRef = useRef<{ start: number; yMin: number; yMax: number } | null>(null);
  const panRafRef = useRef(0);
  const onMouseMove = (e: React.MouseEvent) => {
    const pt = screenPt(e);
    setHover(pt);
    if (panRef.current && tool === "cursor") {
      const dx = pt.x - panRef.current.x;
      const dy = pt.y - panRef.current.y;
      const slot = innerW(geom) / panRef.current.vp.span;
      const dBars = -dx / slot;
      const dPrice = (dy / innerH(geom)) * (panRef.current.vp.yMax - panRef.current.vp.yMin);
      // rAF-coalesced: one viewport commit per frame no matter the input Hz.
      // Updater form on flush — the plain-object form here silently dropped
      // the viewport's `log` flag, snapping log charts to linear mid-pan.
      panPendingRef.current = {
        start: Math.max(-50, Math.min(allBars.length - 5, panRef.current.vp.start + dBars)),
        yMin: panRef.current.vp.yMin + dPrice,
        yMax: panRef.current.vp.yMax + dPrice,
      };
      if (!panRafRef.current) {
        panRafRef.current = requestAnimationFrame(() => {
          panRafRef.current = 0;
          const pending = panPendingRef.current;
          if (pending) setVp((v) => ({ ...v, ...pending }));
        });
      }
      setYLocked(true);
      if (Math.abs(dBars) > 0.5) userViewRef.current?.();
      return;
    }
    if (draftRef.current) {
      const d = dataPt(pt.x, pt.y);
      setDraft((prev) => {
        if (!prev) return prev;
        if (prev.tool === "brush") return { ...prev, pts: [...prev.pts, d] };
        if ("b" in prev) return { ...prev, b: d };
        return prev;
      });
    }
  };

  const onMouseDown = (e: React.MouseEvent) => {
    if (ctxMenu) setCtxMenu(null);
    const pt = screenPt(e);
    const d = dataPt(pt.x, pt.y);
    if (tool === "cursor") {
      const hit = pickDrawing(pt.x, pt.y);
      if (hit) {
        setSelectedId(hit);
        return;
      }
      setSelectedId(null);
      panRef.current = { x: pt.x, y: pt.y, vp };
      return;
    }
    if (tool === "eraser") {
      const hit = pickDrawing(pt.x, pt.y);
      if (hit) setDrawings((prev) => prev.filter((d) => d.id !== hit));
      return;
    }
    if (tool === "horizontal") {
      setDrawings((prev) => [...prev, { id: newId(), tool: "horizontal", p: d.p, color, sym: symbol }]);
      return;
    }
    if (tool === "text") {
      const text = window.prompt("Note text:", "Note");
      if (text) setDrawings((prev) => [...prev, { id: newId(), tool: "text", a: d, text, color, sym: symbol }]);
      return;
    }
    if (tool === "callout") {
      const text = window.prompt("Callout:", "Watch this level");
      if (text) setDrawings((prev) => [...prev, { id: newId(), tool: "callout", a: d, text, color, sym: symbol }]);
      return;
    }
    if (tool === "brush") {
      setDraft({ id: newId(), tool: "brush", pts: [d], color });
      return;
    }
    if (tool === "trendline" || tool === "ray") {
      setDraft({ id: newId(), tool, a: d, b: d, color });
      return;
    }
    if (tool === "rect") {
      setDraft({ id: newId(), tool: "rect", a: d, b: d, color });
      return;
    }
    if (tool === "fib") {
      setDraft({ id: newId(), tool: "fib", a: d, b: d });
      return;
    }
    if (tool === "channel") {
      setDraft({ id: newId(), tool: "channel", a: d, b: d, offset: 0, color });
      return;
    }
    if (tool === "measure") {
      setDraft({ id: newId(), tool: "measure", a: d, b: d });
      return;
    }
  };

  const onMouseUp = () => {
    panRef.current = null;
    const d = draftRef.current;
    if (d) {
      if ("a" in d && "b" in d) {
        const sameI = d.a.i === d.b.i;
        const sameP = Math.abs(d.a.p - d.b.p) < 1e-9;
        if (!(sameI && sameP)) setDrawings((prev) => [...prev, { ...d, sym: symbol }]);
      } else if (d.tool === "brush" && d.pts.length > 1) {
        setDrawings((prev) => [...prev, { ...d, sym: symbol }]);
      }
    }
    setDraft(null);
  };

  const onMouseLeave = () => {
    setHover(null);
    onMouseUp();
  };

  // 1,255 bars finally have words: focus the chart and the arrow keys step a
  // keyboard crosshair bar-by-bar (Home/End jump, Escape clears). The hover
  // subscribers draw it exactly like a mouse crosshair, and each step is
  // narrated politely for screen readers.
  const kbIdxRef = useRef<number | null>(null);
  const onChartKeyDown = (e: React.KeyboardEvent) => {
    if (!bars.length) return;
    const step = (delta: number) => {
      const cur = kbIdxRef.current ?? bars.length - 1;
      const next = Math.max(0, Math.min(bars.length - 1, cur + delta));
      kbIdxRef.current = next;
      const b = bars[next];
      setHover({ x: xOfBar(next, vp, geom), y: yOfPrice(b.c, vp, geom) });
      narrate(`${fmtBarTime(b.t, timeframe)}: open ${fmt(b.o, 2)}, high ${fmt(b.h, 2)}, low ${fmt(b.l, 2)}, close ${fmt(b.c, 2)}.`);
    };
    if (e.key === "ArrowLeft") { e.preventDefault(); step(-1); }
    else if (e.key === "ArrowRight") { e.preventDefault(); step(1); }
    else if (e.key === "Home") { e.preventDefault(); kbIdxRef.current = null; step(-(bars.length)); }
    else if (e.key === "End") { e.preventDefault(); kbIdxRef.current = null; step(0); }
    else if (e.key === "Escape") { kbIdxRef.current = null; setHover(null); }
  };

  // Wheel zoom — bound as a native non-passive listener so preventDefault()
  // actually cancels the browser pinch-zoom (Ctrl+wheel from trackpad).
  // React's synthetic onWheel is passive, where preventDefault is a silent no-op.
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setCtxMenu(null);
      const rect = wrap.getBoundingClientRect();
      const mouseX = e.clientX - rect.left;
      // Horizontal scroll → pan; vertical scroll / pinch → zoom around cursor.
      const isPan = Math.abs(e.deltaX) > Math.abs(e.deltaY) && !e.ctrlKey;
      setVp((v) => {
        if (isPan) {
          const slot = innerW(geom) / v.span;
          const dBars = e.deltaX / slot;
          return {
            ...v,
            start: Math.max(-50, Math.min(allBars.length - 5, v.start + dBars)),
          };
        }
        const factor = Math.exp(e.deltaY * 0.0015);
        const pivot = barOfX(mouseX, v, geom);
        const newSpan = Math.max(20, Math.min(allBars.length || 1000, v.span * factor));
        const newStart = pivot - ((pivot - v.start) * newSpan) / v.span;
        return { ...v, start: newStart, span: newSpan };
      });
      setYLocked(false);
      userViewRef.current?.();
    };
    wrap.addEventListener("wheel", handleWheel, { passive: false });
    return () => wrap.removeEventListener("wheel", handleWheel);
  }, [geom, allBars.length]);

  const pickDrawing = (px: number, py: number) => {
    for (let k = drawings.length - 1; k >= 0; k--) {
      const d = drawings[k];
      const tol = 6;
      if (d.tool === "horizontal") {
        const y = yOfPrice(d.p, vp, geom);
        if (Math.abs(py - y) <= tol) return d.id;
      } else if (d.tool === "zone") {
        if (py >= yOfPrice(d.hi, vp, geom) - 3 && py <= yOfPrice(d.lo, vp, geom) + 3) return d.id;
      } else if (d.tool === "trendline" || d.tool === "ray" || d.tool === "measure" || d.tool === "channel" || d.tool === "fib") {
        const ax = xOfBar(d.a.i, vp, geom);
        const ay = yOfPrice(d.a.p, vp, geom);
        const bx = xOfBar(d.b.i, vp, geom);
        const by = yOfPrice(d.b.p, vp, geom);
        if (distToSeg(px, py, ax, ay, bx, by) <= tol) return d.id;
      } else if (d.tool === "rect") {
        const ax = xOfBar(d.a.i, vp, geom);
        const ay = yOfPrice(d.a.p, vp, geom);
        const bx = xOfBar(d.b.i, vp, geom);
        const by = yOfPrice(d.b.p, vp, geom);
        const x1 = Math.min(ax, bx), x2 = Math.max(ax, bx);
        const y1 = Math.min(ay, by), y2 = Math.max(ay, by);
        if (px >= x1 && px <= x2 && py >= y1 && py <= y2) return d.id;
      } else if (d.tool === "text" || d.tool === "callout") {
        const ax = xOfBar(d.a.i, vp, geom);
        const ay = yOfPrice(d.a.p, vp, geom);
        if (Math.abs(px - ax) < 60 && Math.abs(py - ay) < 18) return d.id;
      } else if (d.tool === "brush") {
        for (let i = 1; i < d.pts.length; i++) {
          const ax = xOfBar(d.pts[i - 1].i, vp, geom);
          const ay = yOfPrice(d.pts[i - 1].p, vp, geom);
          const bx = xOfBar(d.pts[i].i, vp, geom);
          const by = yOfPrice(d.pts[i].p, vp, geom);
          if (distToSeg(px, py, ax, ay, bx, by) <= tol) return d.id;
        }
      }
    }
    return null;
  };

  // ── derived series
  const closes = useMemo(() => bars.map((b) => b.c), [bars]);
  const ind = useMemo((): IndicatorData => {
    // Typed per-id shapes, NOT Record<string, unknown>: the legend once read
    // `.histogram` off a shape that only has `.hist` and the compiler was
    // structurally prevented from noticing — the MACD legend value silently
    // never rendered.
    const out: IndicatorData = {};
    if (indicators.includes("ema20")) out.ema20 = ema(closes, 20);
    if (indicators.includes("ema50")) out.ema50 = ema(closes, 50);
    if (indicators.includes("rsi")) out.rsi = rsi(closes, 14);
    if (indicators.includes("macd")) out.macd = macd(closes);
    if (indicators.includes("bb")) out.bb = bollinger(closes, 20, 2);
    if (indicators.includes("vwap")) out.vwap = vwap(bars);
    if (indicators.includes("ichimoku")) out.ichi = ichimoku(bars);
    if (indicators.includes("supertrend")) out.st = supertrend(bars, 10, 3);
    return out;
  }, [bars, closes, indicators]);

  // ── alerts: trigger when last bar close crosses level
  const lastClose = bars[bars.length - 1]?.c;
  const prevClose = bars[bars.length - 2]?.c;
  useEffect(() => {
    if (lastClose == null || prevClose == null) return;
    for (const a of alerts) {
      if (a.triggered) continue;
      if (a.cond === "above" && prevClose <= a.price && lastClose > a.price) onAlertFire?.(a);
      if (a.cond === "below" && prevClose >= a.price && lastClose < a.price) onAlertFire?.(a);
    }
  }, [lastClose, prevClose, alerts, onAlertFire]);

  // imperative API
  useImperativeHandle(ref, () => ({
    snapshot: () => {
      const svg = svgRef.current;
      if (!svg) return;
      // A file that opens anywhere (components/pro/snapshot.ts): resolved
      // colours, a real size, one namespace, and a line saying what it is.
      const title = `${symbol} · ${timeframe} · lazybull · ${new Date().toISOString().slice(0, 10)}`;
      const xml = selfContainedSvg(svg, title, backdropOf(svg.parentElement));
      const blob = new Blob([xml], { type: "image/svg+xml" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${symbol.replace(/[^\w.-]+/g, "")}-${timeframe}-${Date.now()}.svg`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      // Revoked a beat later: some browsers cancel a download whose URL dies mid-click.
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
    fit: (lastN: number) => {
      if (!allBars.length) return;
      const span = Math.min(lastN, allBars.length);
      const start = Math.max(0, allBars.length - span);
      const yr = autoY(allBars, start, span);
      setVp((v) => ({ ...v, start, span, yMin: yr.yMin, yMax: yr.yMax }));
      setYLocked(false);
    },
  }));

  // ── derived ── visible bars + scales
  const visibleBars = useMemo(() => {
    const lo = Math.max(0, Math.floor(vp.start));
    const hi = Math.min(bars.length - 1, Math.ceil(vp.start + vp.span));
    return bars.slice(lo, hi + 1);
  }, [bars, vp.start, vp.span]);

  const yTicks = useMemo(() => {
    const n = 7;
    const step = (vp.yMax - vp.yMin) / (n - 1);
    return Array.from({ length: n }, (_, i) => vp.yMin + i * step);
  }, [vp.yMin, vp.yMax]);

  const xTicks = useMemo(() => {
    // A "Mar 09, 26" label is ~64px — fit however many the pane width allows
    // (8 on desktop, ~3 on a phone) instead of always cramming 8.
    const maxTicks = Math.max(3, Math.min(8, Math.floor(innerW(geom) / 88)));
    const stride = Math.max(1, Math.round(vp.span / maxTicks));
    const ticks: number[] = [];
    for (let i = Math.ceil(vp.start); i < vp.start + vp.span; i += stride) {
      if (i >= 0 && i < bars.length) ticks.push(i);
    }
    return ticks;
  }, [vp.start, vp.span, bars.length, geom]);

  const slot = innerW(geom) / vp.span;
  const candleW = Math.max(1, slot * 0.65);
  // The entrance sweeps left to right in under half a second whatever the bar
  // count. At a flat 8 ms a bar, 390 one-minute candles took three seconds and
  // were cut off by the timer above, then at 1.4 s.
  const introStep = Math.min(8, 450 / Math.max(1, visibleBars.length));
  const last = bars[bars.length - 1] || { c: 0, o: 0, h: 0, l: 0, v: 0, t: 0, i: 0 };

  // Where the session's price sits on the price axis (drawn further down, by
  // "the price of the stretch that is on"). Out of view it is pinned to the
  // edge of the price area, clear of the volume bars; its tag steps clear of
  // the last-price tag when the two prices are close.
  const markAt = (() => {
    if (!sessionMark || !bars.length || !Number.isFinite(sessionMark.price)) return null;
    const rawY = yOfPrice(sessionMark.price, vp, geom);
    if (!Number.isFinite(rawY)) return null;
    const top = geom.padT;
    const bottom = geom.height - geom.padB; // the price area's own floor, above the volume
    const above = rawY < top;
    const below = rawY > bottom;
    // Under the OHLC header when pinned to the top, as a pinned order is.
    const y = above ? top + 26 + 9 : below ? bottom - 9 : Math.max(top + 9, Math.min(bottom - 9, rawY));
    const yLast = yOfPrice(last.c, vp, geom);
    const tagY = Math.abs(y - yLast) < 19 ? Math.max(top + 9, Math.min(bottom - 9, yLast + (y >= yLast ? 19 : -19))) : y;
    return { y, tagY, above, below };
  })();

  const allDrawings = draft ? [...drawings, draft] : drawings;

  // Volume area + sub-pane areas
  const candlesBottom = geom.height - PAD.B - (showVolume ? size.h * VOLUME_FRAC : 0) - totalBottomPanes;
  const volTop = candlesBottom;
  const volBottom = volTop + (showVolume ? size.h * VOLUME_FRAC : 0);
  const maxVol = Math.max(...visibleBars.map((b) => b.v), 1);

  const subPaneTops = bottomPanes.map((_, i) => volBottom + i * paneH);

  // Empty / loading state — render an empty pane with the OHLC label area still visible
  if (!bars.length) {
    return (
      <div ref={wrapRef} className="relative h-full w-full overflow-hidden bg-bg">
        <div className="pointer-events-none absolute left-3 top-3 font-mono text-[0.6875rem]">
          <span className="text-fg">{symbol}</span>
          {exchange && (
            <>
              <span className="ml-3 text-fg-faint">·</span>
              <span className="ml-3 text-fg-dim">{exchange}</span>
            </>
          )}
          <span className="ml-3 text-fg-faint">·</span>
          <span className="ml-3 text-fg-dim">{timeframe}</span>
          {emptyNote ? (
            <span className="ml-3 text-fg-faint">· no data</span>
          ) : (
            <span className="ml-3 text-cyan animate-pulse">· loading data</span>
          )}
        </div>
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="font-display text-[6.25rem] tracking-tightest text-fg/[0.03] leading-none">lazybull<span className="italic">pro</span></div>
        </div>
        {emptyNote && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-6 text-center">
            <p data-empty-note className="t-label text-fg-dim">{emptyNote}</p>
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      ref={wrapRef}
      className="relative h-full w-full select-none overflow-hidden bg-bg touch-none overscroll-contain"
      style={{ cursor: tool === "cursor" ? "crosshair" : tool === "eraser" ? "not-allowed" : "crosshair" }}
    >
      <svg
        ref={svgRef}
        width="100%"
        height="100%"
        viewBox={`0 0 ${size.w} ${size.h}`}
        // The chart has words now: focusable, self-describing, and the arrow
        // keys walk a narrated keyboard crosshair (WCAG 2.1.1 — this surface
        // previously had zero keyboard reach and zero text alternative).
        tabIndex={0}
        role="application"
        aria-roledescription="price chart"
        aria-label={`${symbol} ${timeframe} chart, ${bars.length} bars, last close ${fmt(last.c, 2)}. Arrow keys step through bars, Escape clears.`}
        onKeyDown={onChartKeyDown}
        onMouseMove={onMouseMove}
        onMouseDown={onMouseDown}
        onMouseUp={onMouseUp}
        onMouseLeave={onMouseLeave}
        onContextMenu={(e) => {
          e.preventDefault();
          // Context menu only where trading callbacks exist (the primary pane).
          if (!onTradeAt && !onAlertAt) return;
          const pt = screenPt(e);
          if (pt.y > candlesBottom) return; // volume / sub-panes: nothing to do
          setCtxMenu({ x: pt.x, y: pt.y, price: priceOfY(pt.y, vp, geom) });
        }}
      >
        {/* gridlines */}
        {yTicks.map((y, i) => {
          const yp = yOfPrice(y, vp, geom);
          return <line key={`gy-${i}`} x1={geom.padL} x2={size.w - geom.padR} y1={yp} y2={yp} stroke="rgba(245,245,240,0.04)" />;
        })}
        {xTicks.map((i) => {
          const x = xOfBar(i, vp, geom);
          return <line key={`gx-${i}`} x1={x} x2={x} y1={geom.padT} y2={candlesBottom} stroke="rgba(245,245,240,0.04)" />;
        })}

        {/* Indicator overlays — Bollinger Bands fill */}
        {indicators.includes("bb") && (
          <BBOverlay bb={ind.bb!} bars={bars} vp={vp} geom={geom} />
        )}

        {/* Ichimoku cloud */}
        {indicators.includes("ichimoku") && (
          <IchimokuOverlay ichi={ind.ichi!} bars={bars} vp={vp} geom={geom} />
        )}

        {/* price series — style selected in the TopBar switcher */}
        {(chart === "line" || chart === "area") && visibleBars.length > 1 && (() => {
          const pts = visibleBars.map((b) => `${xOfBar(b.i, vp, geom).toFixed(1)},${yOfPrice(b.c, vp, geom).toFixed(1)}`);
          const up = visibleBars[visibleBars.length - 1].c >= visibleBars[0].c;
          const c = up ? "var(--bull)" : "var(--bear)";
          const x0 = xOfBar(visibleBars[0].i, vp, geom).toFixed(1);
          const xN = xOfBar(visibleBars[visibleBars.length - 1].i, vp, geom).toFixed(1);
          const floor = (geom.height - geom.padB).toFixed(1);
          return (
            <g key={`series-${introToken}`}>
              {chart === "area" && (
                <>
                  <defs>
                    <linearGradient id="chart-area-fill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={c} stopOpacity="0.28" />
                      <stop offset="100%" stopColor={c} stopOpacity="0" />
                    </linearGradient>
                  </defs>
                  <path d={`M${x0},${floor} L${pts.join(" L")} L${xN},${floor} Z`} fill="url(#chart-area-fill)" />
                </>
              )}
              <polyline points={pts.join(" ")} fill="none" stroke={c} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
            </g>
          );
        })()}

        {/* candles / OHLC bars — fade in left-to-right on initial mount + on bar change */}
        {(chart === "candles" || chart === "bars") && visibleBars.map((b, idx) => {
          const x = xOfBar(b.i, vp, geom);
          const isUp = b.c >= b.o;
          const c = isUp ? "var(--bull)" : "var(--bear)";
          const yO = yOfPrice(b.o, vp, geom);
          const yC = yOfPrice(b.c, vp, geom);
          const yH = yOfPrice(b.h, vp, geom);
          const yL = yOfPrice(b.l, vp, geom);
          const top = Math.min(yO, yC);
          const bh = Math.max(1, Math.abs(yC - yO));
          const delayMs = introPlaying ? idx * introStep : 0;
          const tick = Math.max(1.5, candleW / 2);
          return (
            <g
              key={`b-${b.i}-${introToken}`}
              className={introPlaying ? "chart-candle-in" : undefined}
              style={introPlaying ? { animationDelay: `${delayMs}ms` } : undefined}
            >
              <line x1={x} x2={x} y1={yH} y2={yL} stroke={c} strokeWidth={1} />
              {chart === "bars" ? (
                <>
                  {/* OHLC: open tick left, close tick right */}
                  <line x1={x - tick} x2={x} y1={yO} y2={yO} stroke={c} strokeWidth={1.2} />
                  <line x1={x} x2={x + tick} y1={yC} y2={yC} stroke={c} strokeWidth={1.2} />
                </>
              ) : (
                <rect x={x - candleW / 2} y={top} width={candleW} height={bh} fill={c} />
              )}
            </g>
          );
        })}

        {/* Indicator overlay lines (drawn on top of candles) */}
        {indicators.includes("ema20") && (
          <SeriesLine values={ind.ema20!} bars={bars} vp={vp} geom={geom} color="var(--cyan)" />
        )}
        {indicators.includes("ema50") && (
          <SeriesLine values={ind.ema50!} bars={bars} vp={vp} geom={geom} color="var(--fg-dim)" />
        )}
        {indicators.includes("vwap") && (
          <SeriesLine values={ind.vwap!} bars={bars} vp={vp} geom={geom} color="var(--amber)" />
        )}
        {indicators.includes("supertrend") && (
          <SeriesLine values={ind.st!.trend} bars={bars} vp={vp} geom={geom} color="var(--bear)" dashed />
        )}

        {/* volume — same fast-forward stagger as the candles above */}
        {showVolume &&
          visibleBars.map((b, idx) => {
            const x = xOfBar(b.i, vp, geom);
            const isUp = b.c >= b.o;
            const c = isUp ? "var(--bull)" : "var(--bear)";
            const h = (b.v / maxVol) * (volBottom - volTop - 6);
            const delayMs = introPlaying ? idx * introStep : 0;
            return (
              <rect
                key={`v-${b.i}-${introToken}`}
                className={introPlaying ? "chart-candle-in" : undefined}
                style={introPlaying ? { animationDelay: `${delayMs}ms` } : undefined}
                x={x - candleW / 2}
                y={volBottom - h}
                width={candleW}
                height={h}
                fill={c}
                opacity={0.32}
              />
            );
          })}

        {/* y-axis labels */}
        {yTicks.map((y, i) => {
          const yp = yOfPrice(y, vp, geom);
          // A label half under the session's hollow tag reads as a smudge.
          if (markAt && Math.abs(yp - markAt.tagY) < 14) return null;
          return (
            <text key={`yt-${i}`} x={size.w - geom.padR + 6} y={yp + 3} fontFamily="var(--font-jetbrains)" fontSize="10" fill="var(--fg-faint)">
              {fmt(y, 2)}
            </text>
          );
        })}

        {/* x-axis labels: the clock on an intraday frame, with the day named
            where one begins (fmtAxisTime). `shown` is the last label actually
            drawn, so the first one on screen always says which day it is. */}
        {(() => {
          let shown: number | undefined;
          return xTicks.map((i) => {
            const x = xOfBar(i, vp, geom);
            const label = fmtAxisTime(bars[i].t, timeframe, shown);
            // Centred on its tick, a label near either edge was cut in half
            // ("un 02, 26"). Mono at 10px advances about 6px a character, so a
            // label that can't sit whole inside the plot is left out.
            const half = label.length * 3.1 + 2;
            if (x - half < 0 || x + half > geom.width - geom.padR) return null;
            shown = bars[i].t;
            return (
              <text key={`xt-${i}`} data-axis="x" x={x} y={geom.height - 8} textAnchor="middle" fontFamily="var(--font-jetbrains)" fontSize="10" fill="var(--fg-faint)">
                {label}
              </text>
            );
          });
        })()}

        {/* last price marker */}
        {bars.length > 0 && (
          (() => {
            const y = yOfPrice(last.c, vp, geom);
            const c = last.c >= last.o ? "var(--bull)" : "var(--bear)";
            return (
              <g>
                <line x1={geom.padL} x2={size.w - geom.padR} y1={y} y2={y} stroke={c} strokeOpacity="0.4" strokeDasharray="3 4" />
                <rect x={size.w - geom.padR + 2} y={y - 9} width={geom.padR - 4} height={18} fill={c} />
                <text x={size.w - geom.padR / 2} y={y + 3.5} textAnchor="middle" fontFamily="var(--font-jetbrains)" fontSize="11" fontWeight="600" fill="var(--bg)">
                  {fmt(last.c, 2)}
                </text>
              </g>
            );
          })()
        )}

        {/* The price of the stretch that is on while the regular session is
            shut. Hollow and unsigned on purpose: it is a quote's midpoint or a
            late trade, not a candle's close, so it takes neither the filled
            tag nor the up and down colours. Out of view it has no line (the
            price is not at that height): the tag sits at the edge of the price
            area with an arrow (markAt, above). */}
        {sessionMark && markAt && (
          (() => {
            const { y, tagY, above, below } = markAt;
            const right = size.w - geom.padR;
            const out = above || below;
            return (
              <g data-session-mark pointerEvents="none">
                {!out && <line x1={geom.padL} x2={right} y1={y} y2={y} stroke="var(--fg-dim)" strokeOpacity="0.55" strokeDasharray="1 5" strokeLinecap="round" />}
                <text x={right - 6} y={out ? tagY + 3.5 : y - 5} textAnchor="end" fontFamily="var(--font-jetbrains)" fontSize="9.5" letterSpacing="0.06em" fill="var(--fg-dim)">
                  {above ? "▲ " : below ? "▼ " : ""}{sessionMark.label.toUpperCase()}
                </text>
                <rect x={right + 2.5} y={tagY - 8.5} width={geom.padR - 5} height={17} fill="var(--bg)" stroke="var(--fg-dim)" strokeOpacity="0.7" />
                <text x={size.w - geom.padR / 2} y={tagY + 3.5} textAnchor="middle" fontFamily="var(--font-jetbrains)" fontSize="11" fontWeight="600" fill="var(--fg)">
                  {fmt(sessionMark.price, 2)}
                </text>
              </g>
            );
          })()
        )}

        {/* Alerts */}
        {alerts.map((a) => {
          const y = yOfPrice(a.price, vp, geom);
          const c = a.triggered ? "var(--amber)" : "var(--cyan)";
          return (
            <g key={a.id}>
              <line x1={geom.padL} x2={size.w - geom.padR - 56} y1={y} y2={y} stroke={c} strokeDasharray="6 4" strokeWidth={1.2} />
              <rect x={geom.padL + 4} y={y - 9} width={70} height={18} fill={c} fillOpacity={0.15} stroke={c} />
              <text x={geom.padL + 8} y={y + 3.5} fontFamily="var(--font-jetbrains)" fontSize="10" fill={c}>
                ▲ {a.cond} {fmt(a.price, 2)}
              </text>
            </g>
          );
        })}

        {/* Resting orders. A working limit/stop is a real commitment sitting in
            the book, so it belongs on the chart where the price will meet it —
            not only in a table. Each carries its own ✕ to cancel. */}
        {workingOrders.map((o) => {
          // While dragging, draw at the pointer's price so the line tracks the
          // cursor; the store is only written on release.
          const shownPrice = orderDrag?.id === o.id ? orderDrag.preview : o.price;
          const rawY = yOfPrice(shownPrice, vp, geom);
          if (!Number.isFinite(rawY)) return null;
          const dragging = orderDrag?.id === o.id;
          // An order priced outside the visible range used to render off-canvas
          // and simply disappear — you set a take profit at 400 on a chart
          // showing 282-386 and saw nothing. Pin it to the edge with an arrow
          // instead, so the order is always accounted for even when its price
          // is not in view.
          const top = geom.padT;
          const bottom = geom.height - PAD.B;
          const offAbove = rawY < top;
          const offBelow = rawY > bottom;
          const offscreen = offAbove || offBelow;
          // The OHLC header is an HTML overlay above the plot, so a badge
          // pinned to the literal top edge lands on top of it. Drop pinned
          // rows below that band; in-range rows keep the tight padding.
          const HEADER = 26;
          const y = Math.max(top + (offAbove ? HEADER : 9), Math.min(bottom - 9, rawY));
          const c = o.reduceOnly
            ? o.type === "limit"
              ? "var(--cyan)" // take profit
              : "var(--amber)" // stop loss
            : o.side === "buy"
              ? "var(--bull)"
              : "var(--bear)";
          const tag = o.reduceOnly
            ? o.type === "limit" ? "TP" : "SL"
            : `${o.side.toUpperCase()} ${o.type.toUpperCase()}`;
          const text = `${offAbove ? "▲ " : offBelow ? "▼ " : ""}${tag}${o.pending ? "?" : ""} ${fmt(o.qty, 2)} @ ${fmt(shownPrice, 2)}`;
          const w = 12 + text.length * 6.2 + 20;
          const canDrag = !!onMoveOrder && !offscreen && !o.pending;
          const startDrag = (e: React.PointerEvent) => {
            if (!canDrag) return;
            e.stopPropagation();
            (e.target as Element).setPointerCapture?.(e.pointerId);
            setOrderDrag({ id: o.id, preview: o.price });
          };
          const moveDrag = (e: React.PointerEvent) => {
            if (orderDrag?.id !== o.id) return;
            e.stopPropagation();
            const rect = (e.currentTarget as SVGGraphicsElement).ownerSVGElement?.getBoundingClientRect();
            if (!rect) return;
            // The svg is scaled to its box, so convert client y into svg units
            // before inverting the price mapping.
            const svgY = ((e.clientY - rect.top) / rect.height) * geom.height;
            setOrderDrag({ id: o.id, preview: priceOfY(svgY, vp, geom) });
          };
          const endDrag = (e: React.PointerEvent) => {
            if (orderDrag?.id !== o.id) return;
            e.stopPropagation();
            const price = orderDrag.preview;
            setOrderDrag(null);
            if (Math.abs(price - o.price) > 1e-9) onMoveOrder?.(o.id, price);
          };

          return (
            <g
              key={o.id}
              className={canDrag ? (dragging ? "cursor-grabbing" : "cursor-ns-resize") : undefined}
              onPointerDown={startDrag}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
            >
              {/* A wide invisible band gives the 1px line a real grab target. */}
              <rect
                x={geom.padL}
                y={y - 7}
                width={Math.max(0, size.w - geom.padR - 56 - geom.padL)}
                height={14}
                fill="transparent"
              />
              <line
                x1={geom.padL}
                x2={size.w - geom.padR - 56}
                y1={y}
                y2={y}
                stroke={c}
                strokeWidth={dragging ? 1.8 : 1}
                // Pending brackets are intent, not resting orders: finer dashes
                // and lower opacity so the two are never confused at a glance.
                strokeDasharray={o.pending ? "2 5" : "5 4"}
                strokeOpacity={dragging ? 1 : o.pending ? 0.45 : 0.85}
              />
              <rect
                x={geom.padL + 4}
                y={y - 9}
                width={w}
                height={18}
                fill="var(--bg)"
                fillOpacity={0.9}
                stroke={c}
                strokeOpacity={o.pending ? 0.5 : 1}
                strokeDasharray={o.pending ? "3 3" : undefined}
              />
              <text x={geom.padL + 9} y={y + 3.5} fontFamily="var(--font-jetbrains)" fontSize="9.5" fill={c} fillOpacity={o.pending ? 0.75 : 1}>
                {text}
              </text>
              {onCancelOrder && !o.pending && (
                <g
                  role="button"
                  aria-label={`Cancel ${tag} order at ${fmt(o.price, 2)}`}
                  // aria that promises a button must deliver one: reachable
                  // by Tab, fired by Enter/Space (WCAG 2.1.1 / 4.1.2).
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      e.stopPropagation();
                      onCancelOrder(o.id);
                    }
                  }}
                  className="cursor-pointer"
                  // The chart pans/draws on mousedown — cancelling must not
                  // also start a drawing underneath.
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onCancelOrder(o.id);
                  }}
                >
                  <rect x={geom.padL + 4 + w - 18} y={y - 9} width={18} height={18} fill="transparent" />
                  <text
                    x={geom.padL + 4 + w - 9}
                    y={y + 3.5}
                    textAnchor="middle"
                    fontFamily="var(--font-jetbrains)"
                    fontSize="9.5"
                    fill={c}
                  >
                    ✕
                  </text>
                </g>
              )}
            </g>
          );
        })}

        {/* Open position: average entry + live unrealized P&L.
            Drawn from the shared paper account, so it is the same money the
            /trade book and the kill switch see — not a /pro-local number. */}
        {/* THE FILL RITUAL — beat 1: the row flashes side-color; beat 2: a
            ring bleeds outward from the fill price. Ephemeral (parent prunes
            after ~900ms); reduced-motion collapses it to a brief color tick. */}
        {fills?.map((f) => {
          const y = yOfPrice(f.price, vp, geom);
          if (y < geom.padT - 10 || y > size.h - geom.padB + 10) return null;
          const c = f.side === "buy" ? "var(--bull)" : "var(--bear)";
          return (
            <g key={f.id} pointerEvents="none">
              <line
                className="fill-flash"
                x1={geom.padL}
                x2={size.w - geom.padR}
                y1={y}
                y2={y}
                stroke={c}
                strokeWidth={2}
              />
              <circle className="fill-ring-pulse" cx={size.w - geom.padR - 14} cy={y} r={9} fill="none" stroke={c} strokeWidth={1.6} />
              <circle className="fill-ring-pulse" style={{ animationDelay: "120ms" }} cx={size.w - geom.padR - 14} cy={y} r={9} fill="none" stroke={c} strokeWidth={0.8} />
            </g>
          );
        })}

        {position && position.qty !== 0 && (() => {
          const y = yOfPrice(position.avgPrice, vp, geom);
          // `bars` is the REPLAY-TRUNCATED array during replay, so marking to
          // its last close showed P&L against a historical price while the
          // account held the position at the live one — a plausible-looking but
          // fabricated number. Mark to the real last only; during replay show
          // the position without a P&L rather than a wrong one.
          const last = replayBar != null ? null : allBars[allBars.length - 1]?.c;
          const pnl = last != null && Number.isFinite(last) ? (last - position.avgPrice) * position.qty : null;
          const up = (pnl ?? 0) >= 0;
          const c = pnl == null ? "var(--fg-dim)" : up ? "var(--bull)" : "var(--bear)";
          const isLong = position.qty > 0;
          const label = `${isLong ? "LONG" : "SHORT"} ${Math.abs(position.qty)} @ ${fmt(position.avgPrice, 2)}`;
          const pnlLabel = pnl == null ? "replay" : `${up ? "+" : "−"}$${fmt(Math.abs(pnl), 2)}`;
          // Width must account for BOTH strings plus the gap between them —
          // sizing off the left label alone made the P&L overlap it.
          const CH = 6.2; // jetbrains mono advance at 10px
          const CLOSE_W = onClosePosition ? 20 : 0;
          const w = Math.max(160, 9 + label.length * CH + 14 + pnlLabel.length * CH + 9) + CLOSE_W;
          return (
            <g>
              <line
                x1={geom.padL}
                x2={size.w - geom.padR - 56}
                y1={y}
                y2={y}
                stroke={c}
                strokeWidth={1.4}
                strokeDasharray="2 5"
              />
              <rect x={geom.padL + 4} y={y - 10} width={w} height={20} fill="var(--bg)" fillOpacity={0.85} stroke={c} />
              <text x={geom.padL + 9} y={y + 4} fontFamily="var(--font-jetbrains)" fontSize="10" fill={c}>
                {label}
              </text>
              <text
                x={geom.padL + w - 5 - CLOSE_W}
                y={y + 4}
                textAnchor="end"
                fontFamily="var(--font-jetbrains)"
                fontSize="10"
                fontWeight="600"
                fill={c}
              >
                {pnlLabel}
              </text>
              {onClosePosition && (
                <g
                  role="button"
                  aria-label="Close position at market"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      e.stopPropagation();
                      onClosePosition();
                    }
                  }}
                  className="cursor-pointer"
                  // The chart svg pans/draws on mousedown — the ✕ must not
                  // start a drawing while closing a position.
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onClosePosition();
                  }}
                >
                  <line x1={geom.padL + 4 + w - CLOSE_W} x2={geom.padL + 4 + w - CLOSE_W} y1={y - 10} y2={y + 10} stroke={c} strokeOpacity={0.5} />
                  <rect x={geom.padL + 4 + w - CLOSE_W} y={y - 10} width={CLOSE_W} height={20} fill="transparent" />
                  <text
                    x={geom.padL + 4 + w - CLOSE_W / 2}
                    y={y + 3.5}
                    textAnchor="middle"
                    fontFamily="var(--font-jetbrains)"
                    fontSize="10"
                    fill={c}
                  >
                    ✕
                  </text>
                </g>
              )}
            </g>
          );
        })()}

        {/* drawings */}
        {allDrawings.map((d) => (
          <DrawingShape key={d.id} d={d} vp={vp} geom={geom} selected={selectedId === d.id} chartW={size.w} />
        ))}
        {/* The names of the marked levels, on top of everything drawn. The stronger one
            speaks where two are too close, and they step aside for the legend. */}
        {allDrawings.map((d) => {
          if (d.tool !== "zone" || size.w < 560) return null; // on a phone the price tags and colours say it
          const y = yOfPrice(d.p, vp, geom);
          if (y < geom.padT + 8 || y > size.h - 24 || allDrawings.some((o) => o.tool === "zone" && o.id !== d.id && Math.abs(yOfPrice(o.p, vp, geom) - y) < 16 && (o.strength > d.strength || (o.strength === d.strength && o.id > d.id)))) return null;
          const c = selectedId === d.id ? "var(--cyan)" : d.side === "support" ? "var(--bull)" : d.side === "resistance" ? "var(--bear)" : "var(--amber)";
          const x = geom.padL + 8 + (y < 50 + 18 * indicators.length ? 210 : 0);
          return (
            <g key={`n-${d.id}`} pointerEvents="none">
              <rect x={x} y={y - 8.5} width={d.text.length * 6.02 + 14} height={17} rx={8.5} fill="var(--bg)" stroke={c} strokeOpacity={0.45} />
              <text x={x + 7} y={y + 3.5} fontFamily="var(--font-jetbrains)" fontSize="10" fill={c}>{d.text}</text>
            </g>
          );
        })}

        {/* Bottom panes: RSI / MACD */}
        {bottomPanes.map((paneId, idx) => {
          const top = subPaneTops[idx];
          if (paneId === "rsi") {
            const rsiVals = ind.rsi!;
            return (
              <RsiPane key="rsi" values={rsiVals} bars={bars} vp={vp} top={top} height={paneH} chartW={size.w} padL={geom.padL} padR={geom.padR} />
            );
          }
          if (paneId === "macd") {
            const m = ind.macd!;
            return <MacdPane key="macd" m={m} bars={bars} vp={vp} top={top} height={paneH} chartW={size.w} padL={geom.padL} padR={geom.padR} />;
          }
          return null;
        })}

        {/* Y-axis (price) drag zone — stretched over the right gutter where
            the price labels live. Drag vertically to scale, double-click to
            reset to auto-fit. */}
        <rect
          x={size.w - geom.padR}
          y={geom.padT}
          width={geom.padR}
          height={size.h - geom.padT - geom.padB}
          fill="transparent"
          style={{ cursor: "ns-resize" }}
          onMouseDown={onYAxisDown}
          onDoubleClick={onYAxisDoubleClick}
        />

        {/* X-axis (time) drag zone — stretched along the bottom gutter where
            the date labels live. Drag horizontally to compress/expand the
            bar window, double-click to fit last 120 bars. */}
        <rect
          x={geom.padL}
          y={geom.height - PAD.B}
          width={size.w - geom.padL - geom.padR}
          height={PAD.B}
          fill="transparent"
          style={{ cursor: "ew-resize" }}
          onMouseDown={onXAxisDown}
          onDoubleClick={onXAxisDoubleClick}
        />

        {/* crosshair — a hover SUBSCRIBER; pointer motion re-renders only this */}
        <CrosshairOverlay hover={hoverApi} vp={vp} geom={geom} sizeW={size.w} padB={PAD.B} bars={bars} timeframe={timeframe} />
      </svg>

      {/* OHLC legend top-left — the width cap + wrap hold at EVERY breakpoint:
          the old lg:max-w-none line ran 86px under the price axis whenever the
          docked OrderPanel or a multi-pane layout narrowed the pane. */}
      <div className="pointer-events-none absolute left-3 top-3 flex max-w-[calc(100%-70px)] flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[0.6875rem]">
        <span className="text-fg">{symbol}</span>
        <span className="text-fg-faint">·</span>
        <span className="text-fg-dim">{exchange}</span>
        <span className="text-fg-faint">·</span>
        <span className="text-fg-dim">{timeframe}</span>
        <span className="text-fg-faint">·</span>
        <OhlcHoverLegend hover={hoverApi} bars={bars} vp={vp} geom={geom} />
        {replayBar != null && (
          <>
            <span className="text-fg-faint">·</span>
            <span className="border border-amber/60 bg-amber/10 px-1 text-amber">REPLAY · bar {replayBar + 1}/{allBars.length}</span>
          </>
        )}
      </div>

      {/* indicator legend — one row per active indicator, value follows the
          crosshair, per-row ✕ removes it without opening the dropdown. */}
      {indicators.length > 0 && (
        <div className={`pointer-events-none absolute left-3 space-y-0.5 font-mono text-[0.625rem] ${legendOffset ? "top-[5.5rem]" : "top-8"}`}>
          {indicators.map((id) => {
            const meta = IND_META[id];
            if (!meta) return null;
            return (
              <div key={id} className="flex items-center gap-1.5">
                <span className="size-1.5 rounded-full" style={{ background: meta.color }} />
                <span className="text-fg-dim">{meta.label}</span>
                <IndicatorHoverValue hover={hoverApi} id={id} ind={ind} bars={bars} vp={vp} geom={geom} />
                {VERIFIED_MATH[id] && (
                  <span
                    className="pointer-events-auto cursor-help text-bull/80"
                    title={VERIFIED_MATH[id]}
                    aria-label={`${meta.label} formula, verified: ${VERIFIED_MATH[id]}`}
                  >
                    ✓
                  </span>
                )}
                {onRemoveIndicator && (
                  <button
                    onClick={() => onRemoveIndicator(id)}
                    aria-label={`Remove ${meta.label}`}
                    className="pointer-events-auto ml-0.5 text-fg-faint transition-colors hover:text-bear"
                  >
                    ✕
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* right-click menu — trade and alert AT the price under the cursor,
          which is the whole reason a chart context menu exists. */}
      {ctxMenu && (
        <div
          className="absolute z-30 w-52 surface-instrument border border-border bg-surface py-1 font-mono text-[0.6875rem] shadow-2xl"
          style={{
            left: Math.min(ctxMenu.x, size.w - 220),
            top: Math.min(ctxMenu.y, size.h - 190),
          }}
          onMouseDown={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
        >
          <div className="px-3 py-1.5 t-chrome text-fg-faint">
            @ {fmt(ctxMenu.price, 2)}
          </div>
          {onTradeAt && (
            <>
              <button
                onClick={() => {
                  onTradeAt("buy", ctxMenu.price);
                  setCtxMenu(null);
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-bull transition-colors hover:bg-surface-2"
              >
                Buy limit @ {fmt(ctxMenu.price, 2)}
              </button>
              <button
                onClick={() => {
                  onTradeAt("sell", ctxMenu.price);
                  setCtxMenu(null);
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-bear transition-colors hover:bg-surface-2"
              >
                Sell limit @ {fmt(ctxMenu.price, 2)}
              </button>
            </>
          )}
          {onAlertAt && (
            <button
              onClick={() => {
                onAlertAt(ctxMenu.price);
                setCtxMenu(null);
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-fg-dim transition-colors hover:bg-surface-2 hover:text-fg"
            >
              Add alert @ {fmt(ctxMenu.price, 2)}
            </button>
          )}
          <button
            onClick={() => {
              try {
                void navigator.clipboard.writeText(ctxMenu.price.toFixed(2));
              } catch {
                /* clipboard unavailable */
              }
              setCtxMenu(null);
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-fg-dim transition-colors hover:bg-surface-2 hover:text-fg"
          >
            Copy price
          </button>
          <div className="mx-3 my-1 border-t border-border-soft" />
          <button
            onClick={() => {
              const span = Math.min(250, allBars.length || 250);
              const start = Math.max(0, allBars.length - span);
              const yr = autoY(allBars, start, span);
              setVp((v) => ({ ...v, start, span, yMin: yr.yMin, yMax: yr.yMax }));
              setYLocked(false);
              setCtxMenu(null);
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-fg-dim transition-colors hover:bg-surface-2 hover:text-fg"
          >
            Reset chart view
          </button>
        </div>
      )}

      {/* watermark */}
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
        <div className="font-display text-[6.25rem] tracking-tightest text-fg/[0.025] leading-none">
          lazybull<span className="italic">pro</span>
        </div>
      </div>
    </div>
  );
});

/** Legend metadata per indicator id — label + swatch colour. */
const IND_META: Record<string, { label: string; color: string }> = {
  ema20: { label: "EMA 20", color: "var(--cyan)" },
  ema50: { label: "EMA 50", color: "var(--fg-dim)" },
  rsi: { label: "RSI 14", color: "var(--cyan)" },
  macd: { label: "MACD", color: "var(--amber)" },
  bb: { label: "BB 20·2σ", color: "var(--bull)" },
  vwap: { label: "VWAP", color: "var(--amber)" },
  ichimoku: { label: "Ichimoku", color: "var(--plasma)" },
  supertrend: { label: "Supertrend", color: "var(--bear)" },
};

/**
 * VERIFIED MATH — every line on this chart carries its own proof. The text is
 * the formula plus the literal test that pins it; the tests import
 * components/pro/indicators.ts, the module that is actually on screen.
 * An education product's math should never be taken on faith — including ours:
 * VWAP shipped broken once (see the history note in indicators.ts).
 */
const VERIFIED_MATH: Record<string, string> = {
  ema20: "EMA(20): αP + (1−α)·EMA₋₁, α = 2/21 — pinned by __tests__/pro-indicators.test.ts",
  ema50: "EMA(50): αP + (1−α)·EMA₋₁, α = 2/51 — pinned by __tests__/pro-indicators.test.ts",
  vwap: "VWAP: Σ(typical·vol) / Σvol, session-anchored intraday, year-anchored on daily and above — pinned by __tests__/pro-indicators.test.ts (incl. the regression for the bug we shipped)",
  rsi: "RSI(14): 100 − 100/(1+RS), Wilder smoothing — pinned by __tests__/pro-indicators.test.ts",
  macd: "MACD(12,26,9): hist = (EMA12−EMA26) − signal — pinned by __tests__/pro-indicators.test.ts",
  bb: "Bollinger(20,2): SMA ± 2σ — pinned by __tests__/pro-indicators.test.ts",
};

// ── hover subscribers (the fidelity ladder) ────────────────────────────────
// Pointer motion notifies these three tiny components through HoverApi; the
// 1,700-line chart tree never re-renders for a crosshair move.
type HoverApi = {
  subscribe: (fn: () => void) => () => void;
  get: () => { x: number; y: number } | null;
};

function useHoverPt(hover: HoverApi) {
  return useSyncExternalStore(hover.subscribe, hover.get, () => null);
}

function CrosshairOverlay({
  hover, vp, geom, sizeW, padB, bars, timeframe,
}: {
  hover: HoverApi; vp: Viewport; geom: ChartGeom; sizeW: number; padB: number; bars: Bar[]; timeframe: string;
}) {
  const pt = useHoverPt(hover);
  if (!pt) return null;
  const i = Math.round(barOfX(pt.x, vp, geom));
  return (
    <g pointerEvents="none">
      <line x1={pt.x} x2={pt.x} y1={geom.padT} y2={geom.height - padB} stroke="rgba(245,245,240,0.2)" strokeDasharray="3 3" />
      <line x1={geom.padL} x2={sizeW - geom.padR} y1={pt.y} y2={pt.y} stroke="rgba(245,245,240,0.2)" strokeDasharray="3 3" />
      <rect x={sizeW - geom.padR + 2} y={pt.y - 9} width={geom.padR - 4} height={18} fill="var(--surface-2)" stroke="var(--border)" />
      <text x={sizeW - geom.padR / 2} y={pt.y + 3.5} textAnchor="middle" fontFamily="var(--font-jetbrains)" fontSize="11" fill="var(--fg)">
        {fmt(priceOfY(pt.y, vp, geom), 2)}
      </text>
      {i >= 0 && i < bars.length && (
        <g>
          <rect x={pt.x - 40} y={geom.height - padB + 2} width={80} height={16} fill="var(--surface-2)" stroke="var(--border)" />
          <text x={pt.x} y={geom.height - padB + 13} textAnchor="middle" fontFamily="var(--font-jetbrains)" fontSize="10" fill="var(--fg)">
            {fmtBarTime(bars[i].t, timeframe)}
          </text>
        </g>
      )}
    </g>
  );
}

function OhlcHoverLegend({
  hover, bars, vp, geom,
}: {
  hover: HoverApi; bars: Bar[]; vp: Viewport; geom: ChartGeom;
}) {
  const pt = useHoverPt(hover);
  const last = bars[bars.length - 1];
  const prev = bars[bars.length - 2] || last;
  if (!last) return null;
  const hoverIdx = pt ? Math.round(barOfX(pt.x, vp, geom)) : -1;
  const hovered = hoverIdx >= 0 && hoverIdx < bars.length ? bars[hoverIdx] : null;
  const bar = hovered ?? last;
  const prevBar = hovered ? bars[Math.max(0, hoverIdx - 1)] : prev;
  const change = bar.c - prevBar.c;
  const pct = (change / (prevBar.c || 1)) * 100;
  const tone = change >= 0 ? "text-bull" : "text-bear";
  return (
    <>
      <span className="text-fg-dim">O</span>
      <span className="text-fg">{fmt(bar.o, 2)}</span>
      <span className="text-fg-dim">H</span>
      <span className="text-fg">{fmt(bar.h, 2)}</span>
      <span className="text-fg-dim">L</span>
      <span className="text-fg">{fmt(bar.l, 2)}</span>
      <span className="text-fg-dim">C</span>
      <span className={tone}>{fmt(bar.c, 2)}</span>
      <span className={tone}>
        {change >= 0 ? "+" : ""}
        {fmt(change, 2)} ({change >= 0 ? "+" : ""}
        {fmt(pct, 2)}%)
      </span>
      <span className="text-fg-dim">Vol</span>
      <span className="text-fg">{(bar.v / 1e6).toFixed(2)}M</span>
    </>
  );
}

function IndicatorHoverValue({
  hover, id, ind, bars, vp, geom,
}: {
  hover: HoverApi; id: string; ind: IndicatorData; bars: Bar[]; vp: Viewport; geom: ChartGeom;
}) {
  const pt = useHoverPt(hover);
  const hoverIdx = pt ? Math.round(barOfX(pt.x, vp, geom)) : -1;
  const li = hoverIdx >= 0 && hoverIdx < bars.length ? hoverIdx : bars.length - 1;
  const v = indicatorValueAt(id, ind, li);
  if (v == null) return null;
  return <span className="tabular-nums text-fg">{fmt(v, 2)}</span>;
}

/** The value a legend row shows at bar `i` — null when the shape has no single number. */
function indicatorValueAt(id: string, ind: IndicatorData, i: number): number | null {
  const arr = (v: Series | undefined): number | null => {
    const x = v?.[i];
    return typeof x === "number" && Number.isFinite(x) ? x : null;
  };
  if (id === "ema20") return arr(ind.ema20);
  if (id === "ema50") return arr(ind.ema50);
  if (id === "vwap") return arr(ind.vwap);
  if (id === "rsi") return arr(ind.rsi);
  if (id === "macd") return arr(ind.macd?.hist);
  if (id === "bb") return arr(ind.bb?.mid);
  // ichimoku / supertrend are multi-line shapes; a single number would lie.
  return null;
}

// ── series helpers
function SeriesLine({ values, bars, vp, geom, color, dashed }: { values: (number | null)[]; bars: Bar[]; vp: Viewport; geom: ChartGeom; color: string; dashed?: boolean }) {
  const path = useMemo(() => {
    let d = "";
    let started = false;
    for (let i = 0; i < bars.length; i++) {
      const v = values[i];
      if (v == null) {
        started = false;
        continue;
      }
      const x = xOfBar(bars[i].i, vp, geom);
      const y = yOfPrice(v, vp, geom);
      d += `${started ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)} `;
      started = true;
    }
    return d;
  }, [values, bars, vp, geom]);
  return (
    <path
      d={path}
      fill="none"
      stroke={color}
      strokeWidth={1.4}
      strokeDasharray={dashed ? "4 4" : undefined}
      pathLength={dashed ? undefined : 1}
      className={dashed ? "svg-fade-in" : "svg-draw-in"}
    />
  );
}

function BBOverlay({ bb, bars, vp, geom }: { bb: { mid: (number | null)[]; upper: (number | null)[]; lower: (number | null)[] }; bars: Bar[]; vp: Viewport; geom: ChartGeom }) {
  const upPath = useMemo(() => {
    let d = "";
    let started = false;
    for (let i = 0; i < bars.length; i++) {
      const v = bb.upper[i];
      if (v == null) { started = false; continue; }
      const x = xOfBar(bars[i].i, vp, geom);
      const y = yOfPrice(v, vp, geom);
      d += `${started ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)} `;
      started = true;
    }
    return d;
  }, [bb.upper, bars, vp, geom]);
  const loPath = useMemo(() => {
    let d = "";
    let started = false;
    for (let i = 0; i < bars.length; i++) {
      const v = bb.lower[i];
      if (v == null) { started = false; continue; }
      const x = xOfBar(bars[i].i, vp, geom);
      const y = yOfPrice(v, vp, geom);
      d += `${started ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)} `;
      started = true;
    }
    return d;
  }, [bb.lower, bars, vp, geom]);
  return (
    <g>
      <SeriesLine values={bb.mid} bars={bars} vp={vp} geom={geom} color="rgba(245,245,240,0.4)" dashed />
      <path d={upPath} stroke="var(--bull)" strokeOpacity={0.5} strokeWidth={1} fill="none" pathLength={1} className="svg-draw-in" />
      <path d={loPath} stroke="var(--bull)" strokeOpacity={0.5} strokeWidth={1} fill="none" pathLength={1} className="svg-draw-in" />
    </g>
  );
}

function IchimokuOverlay({ ichi, bars, vp, geom }: { ichi: { conv: (number | null)[]; base: (number | null)[]; spanA: (number | null)[]; spanB: (number | null)[] }; bars: Bar[]; vp: Viewport; geom: ChartGeom }) {
  // cloud fill
  const cloud = useMemo(() => {
    const segs: { x: number; aY: number; bY: number; bullish: boolean }[] = [];
    for (let i = 0; i < bars.length; i++) {
      const a = ichi.spanA[i];
      const b = ichi.spanB[i];
      if (a == null || b == null) continue;
      segs.push({ x: xOfBar(bars[i].i, vp, geom), aY: yOfPrice(a, vp, geom), bY: yOfPrice(b, vp, geom), bullish: a > b });
    }
    return segs;
  }, [ichi, bars, vp, geom]);
  return (
    <g>
      {cloud.map((s, i) => (
        <line key={i} x1={s.x} x2={s.x} y1={s.aY} y2={s.bY} stroke={s.bullish ? "var(--bull)" : "var(--bear)"} strokeOpacity={0.18} strokeWidth={4} />
      ))}
      <SeriesLine values={ichi.conv} bars={bars} vp={vp} geom={geom} color="var(--cyan)" />
      <SeriesLine values={ichi.base} bars={bars} vp={vp} geom={geom} color="rgba(255,46,99,0.7)" />
    </g>
  );
}

function RsiPane({ values, bars, vp, top, height, chartW, padL, padR }: { values: (number | null)[]; bars: Bar[]; vp: Viewport; top: number; height: number; chartW: number; padL: number; padR: number }) {
  const path = useMemo(() => {
    let d = "";
    let started = false;
    const slot = (chartW - padL - padR) / vp.span;
    for (let i = 0; i < bars.length; i++) {
      const v = values[i];
      if (v == null) { started = false; continue; }
      const x = padL + (i - vp.start) * slot + slot / 2;
      const y = top + 8 + ((100 - v) / 100) * (height - 16);
      d += `${started ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)} `;
      started = true;
    }
    return d;
  }, [values, bars, vp, top, height, chartW, padL, padR]);
  const yLine = (level: number) => top + 8 + ((100 - level) / 100) * (height - 16);
  return (
    <g>
      <line x1={padL} x2={chartW - padR} y1={top} y2={top} stroke="var(--border)" />
      <text x={padL + 4} y={top + 12} fontFamily="var(--font-jetbrains)" fontSize="9" fill="var(--fg-faint)">RSI 14</text>
      <line x1={padL} x2={chartW - padR} y1={yLine(70)} y2={yLine(70)} stroke="var(--bear)" strokeOpacity="0.4" strokeDasharray="3 3" />
      <line x1={padL} x2={chartW - padR} y1={yLine(50)} y2={yLine(50)} stroke="rgba(245,245,240,0.15)" />
      <line x1={padL} x2={chartW - padR} y1={yLine(30)} y2={yLine(30)} stroke="var(--bull)" strokeOpacity="0.4" strokeDasharray="3 3" />
      <path d={path} fill="none" stroke="var(--cyan)" strokeWidth={1.4} pathLength={1} className="svg-draw-in" />
    </g>
  );
}

function MacdPane({ m, bars, vp, top, height, chartW, padL, padR }: { m: { line: (number | null)[]; signal: (number | null)[]; hist: (number | null)[] }; bars: Bar[]; vp: Viewport; top: number; height: number; chartW: number; padL: number; padR: number }) {
  const visible = useMemo(() => {
    const lo = Math.max(0, Math.floor(vp.start));
    const hi = Math.min(bars.length - 1, Math.ceil(vp.start + vp.span));
    return { lo, hi };
  }, [bars.length, vp.start, vp.span]);
  const yMax = useMemo(() => {
    let mx = 0;
    for (let i = visible.lo; i <= visible.hi; i++) {
      mx = Math.max(mx, Math.abs(m.line[i] ?? 0), Math.abs(m.signal[i] ?? 0), Math.abs(m.hist[i] ?? 0));
    }
    return mx || 1;
  }, [m, visible]);
  const slot = (chartW - padL - padR) / vp.span;
  const yOf = (v: number) => top + height / 2 - (v / yMax) * (height / 2 - 8);
  return (
    <g>
      <line x1={padL} x2={chartW - padR} y1={top} y2={top} stroke="var(--border)" />
      <text x={padL + 4} y={top + 12} fontFamily="var(--font-jetbrains)" fontSize="9" fill="var(--fg-faint)">MACD 12·26·9</text>
      <line x1={padL} x2={chartW - padR} y1={top + height / 2} y2={top + height / 2} stroke="rgba(245,245,240,0.1)" />
      {/* histogram */}
      {Array.from({ length: visible.hi - visible.lo + 1 }, (_, k) => {
        const i = visible.lo + k;
        const v = m.hist[i];
        if (v == null) return null;
        const x = padL + (i - vp.start) * slot + slot / 2;
        const y = yOf(v);
        const baseY = top + height / 2;
        return <rect key={i} x={x - slot * 0.3} width={slot * 0.6} y={Math.min(y, baseY)} height={Math.abs(y - baseY)} fill={v >= 0 ? "var(--bull)" : "var(--bear)"} opacity="0.7" />;
      })}
      {/* MACD line */}
      <SeriesLineGeneric values={m.line} top={top} height={height} yMax={yMax} bars={bars} vp={vp} chartW={chartW} padL={padL} padR={padR} color="var(--cyan)" />
      {/* Signal line */}
      <SeriesLineGeneric values={m.signal} top={top} height={height} yMax={yMax} bars={bars} vp={vp} chartW={chartW} padL={padL} padR={padR} color="var(--amber)" />
    </g>
  );
}

function SeriesLineGeneric({ values, top, height, yMax, bars, vp, chartW, padL, padR, color }: { values: (number | null)[]; top: number; height: number; yMax: number; bars: Bar[]; vp: Viewport; chartW: number; padL: number; padR: number; color: string }) {
  const path = useMemo(() => {
    let d = "";
    let started = false;
    const slot = (chartW - padL - padR) / vp.span;
    for (let i = 0; i < bars.length; i++) {
      const v = values[i];
      if (v == null) { started = false; continue; }
      const x = padL + (i - vp.start) * slot + slot / 2;
      const y = top + height / 2 - (v / yMax) * (height / 2 - 8);
      d += `${started ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)} `;
      started = true;
    }
    return d;
  }, [values, bars, vp, top, height, yMax, chartW, padL, padR]);
  return <path d={path} fill="none" stroke={color} strokeWidth={1.2} pathLength={1} className="svg-draw-in" />;
}

// ── individual drawing shapes ──
function DrawingShape({
  d,
  vp,
  geom,
  selected,
  chartW,
}: {
  d: Drawing;
  vp: Viewport;
  geom: ChartGeom;
  selected: boolean;
  chartW: number;
}) {
  const stroke = selected ? "var(--cyan)" : (d as { color?: string }).color ?? "var(--fg)";
  const sw = selected ? 1.8 : 1.4;

  if (d.tool === "horizontal") {
    const y = yOfPrice(d.p, vp, geom);
    return (
      <g>
        <line x1={geom.padL} x2={chartW - geom.padR} y1={y} y2={y} stroke={stroke} strokeWidth={sw} />
        <rect x={chartW - geom.padR + 2} y={y - 8} width={geom.padR - 4} height={16} fill={stroke} />
        <text x={chartW - geom.padR / 2} y={y + 4} textAnchor="middle" fontFamily="var(--font-jetbrains)" fontSize="10" fontWeight="600" fill="var(--bg)">
          {fmt(d.p, 2)}
        </text>
      </g>
    );
  }

  if (d.tool === "zone") {
    const y = yOfPrice(d.p, vp, geom), top = yOfPrice(d.hi, vp, geom), h = Math.max(3, yOfPrice(d.lo, vp, geom) - top);
    const c = selected ? "var(--cyan)" : d.side === "support" ? "var(--bull)" : d.side === "resistance" ? "var(--bear)" : "var(--amber)";
    return (
      <g data-zone={d.side}>
        <rect x={geom.padL} y={top} width={chartW - geom.padR - geom.padL} height={h} fill={c} fillOpacity={0.05 + d.strength * 0.0009} />
        <line x1={geom.padL} x2={chartW - geom.padR} y1={y} y2={y} stroke={c} strokeOpacity={0.35 + d.strength * 0.004} strokeWidth={d.strength > 66 ? 1.4 : 1} strokeDasharray={d.strength > 33 ? undefined : "5 4"} />
        {/* Where price stands inside a level, the axis keeps the price's own tag. */}
        {d.side !== "here" && <rect x={chartW - geom.padR + 2} y={y - 8} width={geom.padR - 4} height={16} rx={3} fill={c} />}
        {d.side !== "here" && <text x={chartW - geom.padR / 2} y={y + 4} textAnchor="middle" fontFamily="var(--font-jetbrains)" fontSize="10" fontWeight="600" fill="var(--bg)">{fmt(d.p, 2)}</text>}
      </g>
    );
  }

  if (d.tool === "trendline" || d.tool === "ray" || d.tool === "measure") {
    const ax = xOfBar(d.a.i, vp, geom);
    const ay = yOfPrice(d.a.p, vp, geom);
    let bx = xOfBar(d.b.i, vp, geom);
    let by = yOfPrice(d.b.p, vp, geom);
    if (d.tool === "ray") {
      const dx = bx - ax;
      const dy = by - ay;
      if (Math.abs(dx) > 0.001) {
        const t = (chartW - geom.padR - ax) / dx;
        bx = ax + dx * t;
        by = ay + dy * t;
      }
    }
    return (
      <g>
        <line x1={ax} y1={ay} x2={bx} y2={by} stroke={stroke} strokeWidth={sw} />
        {d.tool === "measure" && (
          <g>
            <rect x={(ax + bx) / 2 - 60} y={(ay + by) / 2 - 22} width="120" height="36" fill="var(--surface-2)" stroke="var(--cyan)" />
            <text x={(ax + bx) / 2} y={(ay + by) / 2 - 8} textAnchor="middle" fontFamily="var(--font-jetbrains)" fontSize="10" fill="var(--fg)">
              ΔP {fmt(d.b.p - d.a.p, 2)} ({fmt(((d.b.p - d.a.p) / d.a.p) * 100, 2)}%)
            </text>
            <text x={(ax + bx) / 2} y={(ay + by) / 2 + 6} textAnchor="middle" fontFamily="var(--font-jetbrains)" fontSize="10" fill="var(--fg-dim)">
              Δbars {Math.abs(Math.round(d.b.i - d.a.i))}
            </text>
          </g>
        )}
        {(selected || d.tool !== "measure") && (
          <>
            <circle cx={ax} cy={ay} r={selected ? 4 : 3} fill={stroke} />
            <circle cx={bx} cy={by} r={selected ? 4 : 3} fill={stroke} />
          </>
        )}
      </g>
    );
  }

  if (d.tool === "rect") {
    const ax = xOfBar(d.a.i, vp, geom);
    const ay = yOfPrice(d.a.p, vp, geom);
    const bx = xOfBar(d.b.i, vp, geom);
    const by = yOfPrice(d.b.p, vp, geom);
    return (
      <rect
        x={Math.min(ax, bx)}
        y={Math.min(ay, by)}
        width={Math.abs(bx - ax)}
        height={Math.abs(by - ay)}
        fill={stroke}
        fillOpacity={0.1}
        stroke={stroke}
        strokeWidth={sw}
      />
    );
  }

  if (d.tool === "fib") {
    const ax = xOfBar(d.a.i, vp, geom);
    const bx = xOfBar(d.b.i, vp, geom);
    const lo = Math.min(d.a.p, d.b.p);
    const hi = Math.max(d.a.p, d.b.p);
    const range = hi - lo;
    return (
      <g>
        {FIB_LEVELS.map((lv, i) => {
          const price = hi - range * lv;
          const y = yOfPrice(price, vp, geom);
          const c = FIB_COLORS[i];
          const x1 = Math.min(ax, bx);
          return (
            <g key={lv}>
              <line x1={x1} x2={chartW - geom.padR} y1={y} y2={y} stroke={c} strokeOpacity={0.6} strokeWidth={1} />
              <rect x={x1 - 60} y={y - 8} width={56} height={16} fill={c} fillOpacity={0.15} />
              <text x={x1 - 32} y={y + 4} textAnchor="middle" fontFamily="var(--font-jetbrains)" fontSize="10" fill={c}>
                {lv} · {fmt(price, 2)}
              </text>
            </g>
          );
        })}
        <line x1={ax} x2={bx} y1={yOfPrice(d.a.p, vp, geom)} y2={yOfPrice(d.b.p, vp, geom)} stroke="var(--fg-faint)" strokeDasharray="3 3" />
      </g>
    );
  }

  if (d.tool === "channel") {
    const ax = xOfBar(d.a.i, vp, geom);
    const ay = yOfPrice(d.a.p, vp, geom);
    const bx = xOfBar(d.b.i, vp, geom);
    const by = yOfPrice(d.b.p, vp, geom);
    const offset = 36;
    return (
      <g>
        <line x1={ax} y1={ay} x2={bx} y2={by} stroke={stroke} strokeWidth={sw} />
        <line x1={ax} y1={ay - offset} x2={bx} y2={by - offset} stroke={stroke} strokeWidth={sw} />
        <polygon points={`${ax},${ay} ${bx},${by} ${bx},${by - offset} ${ax},${ay - offset}`} fill={stroke} fillOpacity={0.06} />
      </g>
    );
  }

  if (d.tool === "text") {
    const ax = xOfBar(d.a.i, vp, geom);
    const ay = yOfPrice(d.a.p, vp, geom);
    return (
      <g>
        <text x={ax} y={ay} fontFamily="var(--font-jetbrains)" fontSize="11" fill={stroke}>
          {d.text}
        </text>
        <circle cx={ax} cy={ay + 4} r={2} fill={stroke} />
      </g>
    );
  }

  if (d.tool === "callout") {
    const ax = xOfBar(d.a.i, vp, geom);
    const ay = yOfPrice(d.a.p, vp, geom);
    const w = Math.max(80, d.text.length * 6.4);
    return (
      <g>
        <rect x={ax - w / 2} y={ay - 28} width={w} height={20} fill={stroke} fillOpacity={0.18} stroke={stroke} />
        <text x={ax} y={ay - 14} textAnchor="middle" fontFamily="var(--font-jetbrains)" fontSize="10" fill={stroke}>
          {d.text}
        </text>
        <line x1={ax} y1={ay - 8} x2={ax} y2={ay} stroke={stroke} />
        <circle cx={ax} cy={ay} r="3" fill={stroke} />
      </g>
    );
  }

  if (d.tool === "brush") {
    const path = d.pts
      .map((pt, i) => {
        const x = xOfBar(pt.i, vp, geom);
        const y = yOfPrice(pt.p, vp, geom);
        return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");
    return <path d={path} stroke={stroke} strokeWidth={sw + 0.6} fill="none" strokeLinecap="round" strokeLinejoin="round" />;
  }

  return null;
}
