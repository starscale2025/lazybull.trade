// The names the chart understands (actionDispatch.ts), and that the guide is told of (lib/guide/ask.ts).

export const INDICATOR_IDS = ["ema20", "ema50", "rsi", "macd", "bb", "vwap", "ichimoku", "supertrend"] as const;
export const TIMEFRAMES = ["1m", "5m", "15m", "1h", "4h", "D", "W", "M"] as const;
export const CHART_TYPES = ["candles", "line", "area", "bars"] as const;
export const RANGE_PRESETS = ["1D", "5D", "1M", "3M", "6M", "YTD", "1Y", "5Y", "All"] as const;
export const DRAW_TOOLS = [
  "cursor", "trendline", "horizontal", "ray", "rect", "fib",
  "channel", "text", "brush", "measure", "callout", "eraser",
] as const;
