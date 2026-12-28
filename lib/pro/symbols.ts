export type SymbolDef = { sym: string; name: string; exch: string };

/** The stocks the charts offer before anything is searched. */
export const SEED_SYMBOLS: SymbolDef[] = [
  { sym: "AAPL", name: "Apple Inc.", exch: "NASDAQ" },
  { sym: "NVDA", name: "Nvidia Corp.", exch: "NASDAQ" },
  { sym: "TSLA", name: "Tesla Inc.", exch: "NASDAQ" },
  { sym: "AMZN", name: "Amazon.com", exch: "NASDAQ" },
  { sym: "MSFT", name: "Microsoft Corp.", exch: "NASDAQ" },
  { sym: "META", name: "Meta Platforms", exch: "NASDAQ" },
  { sym: "GOOGL", name: "Alphabet Inc.", exch: "NASDAQ" },
  { sym: "SPY", name: "SPDR S&P 500 ETF", exch: "ARCA" },
  { sym: "QQQ", name: "Invesco QQQ", exch: "NASDAQ" },
  { sym: "BTC-USD", name: "Bitcoin", exch: "CRYPTO" },
  { sym: "ETH-USD", name: "Ethereum", exch: "CRYPTO" },
];
