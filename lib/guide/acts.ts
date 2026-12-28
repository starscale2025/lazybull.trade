// What the guide can do on a chart, and how it says that it did.
export type Act = { tool: string; args: Record<string, unknown> };

const s = (v: unknown) => String(v ?? "").trim();
const price = (a: Act["args"]) => s(a.price ?? a.level);
const NAMES: Record<string, string> = { ema20: "EMA 20", ema50: "EMA 50", rsi: "RSI", macd: "MACD", bb: "Bollinger bands", vwap: "VWAP", ichimoku: "Ichimoku", supertrend: "Supertrend" };
const TF: Record<string, string> = { "1m": "1-minute", "5m": "5-minute", "15m": "15-minute", "1h": "1-hour", "4h": "4-hour", D: "daily", W: "weekly", M: "monthly" };

/** The line under an answer once it is done. */
const DONE: Record<string, (a: Act["args"]) => string> = {
  // these four read; the guide's window does them itself
  read_market: (a) => `Read ${s(a.ticker).toUpperCase() || "the chart"}`,
  scan: () => "Compared them",
  mark_levels: () => "Marked the levels",
  clear_levels: () => "Took the marked levels off",
  // these wait for a yes
  stage_paper_trade: () => "Prepared a paper trade",
  cancel_staged_trade: () => "Cancelled the paper trade",
  // the rest is done by lib/pro/voice/actionDispatch.ts
  set_symbol: (a) => `Opened ${s(a.ticker).toUpperCase()}`,
  set_timeframe: (a) => `Switched to ${TF[s(a.timeframe)] ?? s(a.timeframe)} bars`,
  set_chart_type: (a) => `Drew it as ${s(a.chart)}`,
  set_range: (a) => `Showed ${s(a.preset)}`,
  zoom_to: (a) => `Showed the last ${s(a.bars)} bars`,
  set_layout: (a) => `Showed ${s(a.panes)} charts`,
  snapshot: () => "Saved a picture",
  save_workspace: () => "Saved the workspace",
  add_indicator: (a) => `Added ${NAMES[s(a.indicator).toLowerCase()] ?? s(a.indicator)}`,
  remove_indicator: (a) => `Removed ${NAMES[s(a.indicator).toLowerCase()] ?? s(a.indicator)}`,
  clear_indicators: () => "Removed all indicators",
  draw_horizontal: (a) => `Drew a line at ${price(a)}`,
  draw_trendline: () => "Drew a trend line",
  draw_fib: () => "Drew a Fibonacci retracement",
  draw_rect: () => "Drew a box",
  draw_text: () => "Wrote a note on the chart",
  clear_drawings: () => "Cleared the drawings",
  undo: () => "Undid the last drawing",
  redo: () => "Put the drawing back",
  create_alert: (a) => `Set an alert at ${price(a)}`,
  delete_alert: (a) => `Removed the alert at ${price(a)}`,
  clear_alerts: () => "Removed all alerts",
  open_alerts: () => "Opened the alerts",
  start_replay: () => "Started the replay",
  stop_replay: () => "Stopped the replay",
  set_replay_playing: (a) => (s(a.playing) === "false" ? "Paused the replay" : "The replay is running"),
  set_replay_speed: () => "Changed the replay speed",
  replay_seek: () => "Moved the replay",
  add_to_watchlist: (a) => `Added ${s(a.ticker).toUpperCase()} to your watchlist`,
  remove_from_watchlist: (a) => `Took ${s(a.ticker).toUpperCase()} off your watchlist`,
  open_trade_panel: () => "Opened the trade panel",
};
export const ACTS = Object.keys(DONE);
export const isAct = (tool: string) => Object.hasOwn(DONE, tool);
export const didSay = ({ tool, args }: Act) => DONE[tool]?.(args) ?? tool;
/** After these there is something to read before the question can be answered. */
export const LOOKS = new Set(["read_market", "scan"]);

// ── without an AI: the few chart wishes the page can grant by itself ─────────
export type Wish = { kind: "read" | "mark" | "clear" | "scan"; ticker?: string };
export function wishOf(q: string): Wish | null {
  const t = q.toLowerCase();
  if (/\b(clear|remove|delete|hide|take off)\b.*\b(levels?|zones?|support|resistance|lines?|marks?)\b/.test(t)) return { kind: "clear" };
  if (/\bwatch ?list\b|\bscan\b|\bscreen\b.*\bstocks?\b/.test(t)) return { kind: "scan" };
  const ticker = q.match(/\$([A-Za-z.]{1,6})\b/)?.[1]?.toUpperCase() ?? q.match(/\b(?:of|on|for|read|analy[sz]e|about|in)\s+([A-Z]{2,5}(?:\.[A-Z])?)\b/)?.[1];
  if (/\b(support|resistance|levels?|zones?|trend ?lines?)\b/.test(t) && !/^(what|how)\b.*\b(is|are|does|do|mean)\b/.test(t)) return { kind: "mark", ticker };
  if (/\b(read|analy[sz]e|analysis)\b/.test(t) && (ticker || /\b(chart|stock|this|it|market)\b/.test(t))) return { kind: "read", ticker };
  return null;
}
