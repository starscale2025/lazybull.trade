// The one canonical, numbered directory of the site. The numbers are for the
// landing front door's INDEX (components/GetStarted.tsx), which is a listing
// you read in order — there, a number tells you where you are in a set. The
// nav rail (components/Nav.tsx) and the mobile sheet consume the same list
// but NOT the numbers: a nav is a set of destinations you jump between, so
// the numerals encoded nothing there and only crowded the busiest element on
// every page. Keep `n` — it is load-bearing for the index.
// Numbering it here means a destination has the SAME number everywhere: the nav
// used to number its 7 items by index (Pricing = 06) while the landing numbered
// 8 incl. Portfolio (Pricing = 07), so the same link showed two different
// numbers on one page. The first 8 entries are the numbered content pages the
// nav rail shows (in its order); Portfolio (the account page) is entry 09 and
// appears only in the landing index, so it adds no conflicting number.
export const SITE_DIRECTORY = [
  { n: "01", l: "Learn", href: "/learn", d: "zero to your first spread, in plain English" },
  // Practice sits right after Learn because that is the story: read the
  // chapter, then prove it on a problem. It is the free tier's daily return
  // loop — real Python judged in the browser and on the server, a weekly
  // timed set, streaks — so it stays top-level in the rail while Pricing
  // folds (see components/Nav.tsx).
  { n: "02", l: "Practice", href: "/practice", d: "48 problems across 5 tracks — write it, run it, submit it. $0 at risk" },
  // Named "Visual chain" until a review pointed out that this entry opens
  // /trade, whose own <title> is "Strategy Builder" — while the actual visual
  // chain lives at /trade/chain and is not in this list at all. The nav was
  // lying about its own front door. A destination is called what its page is
  // called; /trade/chain stays reachable from inside /trade rather than adding
  // a ninth rail link to a bar whose overflow was hard-won.
  { n: "03", l: "Strategy builder", href: "/trade", d: "draw your forecast — the strategies that fit it draw themselves" },
  { n: "04", l: "Pro charts", href: "/pro", d: "the terminal: drawing tools, replay, paper trading" },
  { n: "05", l: "Quant", href: "/quant", d: "27 teaching bots on real or seed tape — watch models agree and disagree" },
  { n: "06", l: "Studio", href: "/studio", d: "the Mac app: say an idea in plain words, see how much of it is luck" },
  { n: "07", l: "Greeks", href: "/greeks", d: "every Greek as a picture, an AI teacher on top" },
  { n: "08", l: "Pricing", href: "/pricing", d: "free while we build. what pro will include" },
  { n: "09", l: "About", href: "/about", d: "why paper-only, and who's behind it" },
  { n: "10", l: "Portfolio", href: "/portfolio", d: "your paper account — positions, wagered, history" },
] as const;

// The nav rail shows the numbered content pages; Portfolio lives in the account
// cluster, not the numbered rail (width — see components/Nav.tsx).
export const NAV_DIRECTORY = SITE_DIRECTORY.filter((e) => e.href !== "/portfolio");

// Destinations that open in a tab of their own. Pro charts did (owner,
// 2026-11-17: a full-screen terminal, the page you came from stays behind it),
// until the owner found it would not open from /trade's navbar (2026-11-20):
// browsers, in-app panes and home-screen apps that refuse target=_blank drop
// the click silently. It opens in place now; its app bar's wordmark leads
// home. Read by the navbar's rail, phone sheet and account panel, and by the
// footer. Plain data, no directive, so server components (the footer) can call
// it as well as client ones.
export const NEW_TAB = new Set<string>();
export const newTabProps = (href: string) =>
  NEW_TAB.has(href) ? ({ target: "_blank", rel: "noopener noreferrer" } as const) : {};
