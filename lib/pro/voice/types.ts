// What the guide can do to the chart on /pro, and what it can see there.
// The page implements it (app/pro/page.tsx) and hands it over in lib/guide/desk.ts.

export type PlacedOrder = { id: string; side: "buy" | "sell"; type: "market" | "limit"; qty: number; price: number; sym: string; ts: number };

export type StagedTrade = {
  side: "buy" | "sell";
  qty: number;
  orderType: "market" | "limit";
  limitPrice: number | null;
  sym: string;
  estPrice: number;
  estValue: number;
  summary: string;
};

// A compact read-back of everything the workspace currently shows. Injected into
// the model's context each turn so it can answer "what alerts do I have?" /
// "what's on my chart?" without a data round-trip.
export type WorkspaceState = {
  symbol: string;
  timeframe: string;
  chartType: string;
  layout: number;
  rangePreset: string;
  tool: string;
  color: string;
  indicators: string[];
  drawingCount: number;
  alerts: { price: number; cond: string; note?: string; triggered?: boolean }[];
  orders: { side: string; qty: number; sym: string; price: number; type: string }[];
  watchlist: string[];
  replay: { active: boolean; playing: boolean; speed: number; cursor: number; total: number };
};

export type VoiceActions = {
  // ── chart ──
  setSymbolByTicker: (ticker: string) => Promise<{ ok: boolean; symbol?: string; name?: string; error?: string }>;
  setTimeframe: (tf: string) => void;
  setChartType: (c: string) => void;
  setLayout: (n: number) => void;
  setRangePreset: (preset: string) => void;
  zoomTo: (bars: number) => void;
  toggleFullscreen: () => void;
  snapshot: () => void;
  saveWorkspace: () => void;
  // ── indicators ──
  addIndicator: (id: string) => void;
  removeIndicator: (id: string) => void;
  clearIndicators: () => void;
  // ── drawing ──
  selectTool: (tool: string) => void;
  setColor: (color: string) => void;
  drawHorizontal: (price: number) => void;
  drawTrendline: (fromPrice: number, toPrice: number, fromBarsAgo?: number, toBarsAgo?: number) => void;
  drawFib: (fromPrice: number, toPrice: number) => void;
  drawRect: (fromPrice: number, toPrice: number, fromBarsAgo?: number, toBarsAgo?: number) => void;
  drawText: (price: number, text: string, barsAgo?: number) => void;
  clearDrawings: () => void;
  undo: () => void;
  redo: () => void;
  // ── alerts ──
  createAlert: (price: number, cond: "above" | "below", note?: string) => void;
  deleteAlert: (price: number) => boolean;
  clearAlerts: () => void;
  openAlerts: (open: boolean) => void;
  // ── replay ──
  startReplay: () => void;
  stopReplay: () => void;
  setReplayPlaying: (playing: boolean) => void;
  setReplaySpeed: (speed: number) => void;
  replaySeek: (opts: { to?: number; step?: number }) => void;
  // ── trading ──
  openTradePanel: (open: boolean) => void;
  // ── watchlist ──
  addToWatchlist: (ticker: string) => void;
  removeFromWatchlist: (ticker: string) => void;
  // ── state read-back ──
  getWorkspaceState: () => WorkspaceState;
  // ── plumbing ──
  onOrderPlaced?: (order: PlacedOrder) => void;
  showToast?: (text: string, tone?: "ok" | "warn") => void;
};
