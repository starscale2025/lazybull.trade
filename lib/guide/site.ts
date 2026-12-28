// What the guide on every page knows about the site: one list, read by the
// ready-made answers in the browser and by Claude on the server (./ask.ts), so
// the two can't tell a visitor different things. Everything here has to be true
// of the page it names. __tests__/guide.test.ts holds that every page exists.
// Plain data and plain functions, no directive: both sides import it.

export type Place = {
  href: string;
  name: string;
  /** One sentence: what the page is for. */
  what: string;
  /** What to do first there, in order. */
  first: readonly string[];
  /** Questions to offer there. Each is answered by an ANSWERS entry. */
  asks: readonly string[];
  /** Other words people use for it. */
  also?: string;
};

export const PLACES: readonly Place[] = [
  { href: "/", name: "Home", also: "homepage landing film front page main page",
    what: "The short story of lazybull: options you can see, on paper money only.",
    first: ["Scroll to see how a trade is drawn.", "Pick Learn if options are new to you, or the Strategy builder if they aren’t."],
    asks: ["How does lazybull work?", "I’m new. Where do I start?", "Is any of this real money?"] },
  { href: "/start", name: "Start", also: "index map directory all pages",
    what: "Every page of the site in one place, over a map of today’s biggest US stocks.",
    first: ["Pick a page from the full index below the map."],
    asks: ["How does lazybull work?", "I’m new. Where do I start?", "What do I need an account for?"] },
  { href: "/learn", name: "Learn", also: "lessons chapters course primer tutorial education study",
    what: "14 chapters that start from zero, with charts you can touch as you read.",
    first: ["Read “The three pieces”.", "Then Greeks 101. Move the sliders: every chart answers.", "When one makes sense, prove it on a problem in Practice."],
    asks: ["I’m new. Where do I start?", "What are the Greeks?", "What are the teaching bots?"] },
  { href: "/learn/bots", name: "All bots", also: "bot library list models",
    what: "Every teaching bot explained: its math, where it worked and where it broke.",
    first: ["Pick a family, such as Trend & Momentum.", "Open one bot and try its live demo."],
    asks: ["What are the teaching bots?", "Can I bring my own bot?"] },
  { href: "/learn/broken-vwap", name: "Anatomy of a Broken VWAP", also: "vwap bug autopsy",
    what: "A mistake we shipped ourselves, taken apart: the code, the wrong line it drew, and the test that catches it.",
    first: ["Switch between the two lines on the same tape.", "Read how a test on the math finds it."],
    asks: ["What are the teaching bots?", "Where can I practise?"] },
  { href: "/practice", name: "Practice", also: "problems exercises coding python tasks challenges questions",
    what: "48 problems in five tracks: finance, quant, ML, maths and trading. You write the code and it is graded.",
    first: ["Pick a track, or any problem from the list.", "Write your answer and press run.", "Submit it: it is graded on cases you haven’t seen."],
    asks: ["How are problems graded?", "What is the weekly set?", "How do I get a certificate?"] },
  { href: "/practice/contest", name: "The weekly set", also: "contest competition sunday timed",
    what: "Four problems in ninety minutes, every Sunday, ranked on solves and time, never on money.",
    first: ["Look when the next set opens.", "Warm up on a problem in Practice."],
    asks: ["What is the weekly set?", "How are problems graded?"] },
  { href: "/practice/profile", name: "Your practice ledger", also: "streak badges progress solved heatmap",
    what: "What you have solved, your streak and your certificates.",
    first: ["Solve one problem to start the streak."],
    asks: ["How do I get a certificate?", "What do I need an account for?"] },
  { href: "/practice/tracks/finance", name: "Finance track", what: "The finance problems, in order.", first: ["Start with the first problem."], asks: ["How are problems graded?", "How do I get a certificate?"] },
  { href: "/practice/tracks/quant", name: "Quant track", what: "The quant problems, in order.", first: ["Start with the first problem."], asks: ["How are problems graded?", "How do I get a certificate?"] },
  { href: "/practice/tracks/ml", name: "ML track", also: "machine learning", what: "The machine learning problems, in order.", first: ["Start with the first problem."], asks: ["How are problems graded?", "How do I get a certificate?"] },
  { href: "/practice/tracks/maths", name: "Maths track", also: "math", what: "The maths problems, in order.", first: ["Start with the first problem."], asks: ["How are problems graded?", "How do I get a certificate?"] },
  { href: "/practice/tracks/trading", name: "Trading track", what: "The trading problems, in order.", first: ["Start with the first problem."], asks: ["How are problems graded?", "How do I get a certificate?"] },
  { href: "/trade", name: "Strategy builder", also: "trade builder options strategies spread",
    what: "Show where you think a stock ends up, and compare three ways to trade that view on paper.",
    first: ["Pick a stock.", "Drag the green band to where you think it ends up.", "Pick one of the three ways. The most you could lose is always shown first.", "Review it and place it on paper."],
    asks: ["How do I place a paper trade?", "What does “max loss” mean?", "Are these prices real?"] },
  { href: "/trade/chain", name: "Visual options chain", also: "chain heatmap strikes calls puts",
    what: "All the options of a stock as a heatmap. Drag across strikes to build a spread.",
    first: ["Pick the stock at the top.", "Drag across two or more cells.", "Read the payoff on the card beside it before you commit."],
    asks: ["What is an options chain?", "What are the Greeks?", "Are these prices real?"] },
  { href: "/pro", name: "Pro charts", also: "chart terminal candles indicators drawing replay alerts tradingview",
    what: "The chart terminal: drawing tools, indicators, alerts, bar replay and paper trades.",
    first: ["Change the stock at the top left.", "Add an indicator, or press Replay to walk through old days bar by bar.", "Open the guide and ask it to read the chart, or to mark support and resistance."],
    asks: ["What can the guide do on a chart?", "What is bar replay?", "How do I place a paper trade?"] },
  { href: "/pro/mic-check", name: "Mic check", also: "microphone test",
    what: "Finds out why the guide can’t hear you.",
    first: ["Allow the microphone when the browser asks.", "Say something and see if it is written down."],
    asks: ["What can the guide do on a chart?"] },
  { href: "/quant", name: "Quant workbench", also: "bots models backtest consensus lab",
    what: "Stack 27 teaching bots on one price history and see where they agreed and where they didn’t.",
    first: ["Pick a symbol and how many bars.", "Add bots from the library.", "Press Run all, then read what each one did."],
    asks: ["What are the teaching bots?", "Can I bring my own bot?", "What is a backtest?"] },
  { href: "/greeks", name: "Greeks lab", also: "delta gamma theta vega rho surface",
    what: "A live price surface. Drag the handle and all five Greeks work themselves out again.",
    first: ["Drag the handle on the surface.", "Watch which Greek moves most."],
    asks: ["What are the Greeks?", "What is an options chain?"] },
  { href: "/portfolio", name: "Portfolio", also: "account positions history balance equity cash profit loss",
    what: "Your paper account: its value, open positions, working orders and every trade you made.",
    first: ["Look at open positions first.", "Empty? Place a paper trade in the Strategy builder."],
    asks: ["How do I place a paper trade?", "Can I start my paper account again?", "What do I need an account for?"] },
  { href: "/studio", name: "LazyBull Studio", also: "mac app ide download desktop software dmg",
    what: "The free Mac app: say a trading idea in plain words, test it on past prices, and see how much of it was luck.",
    first: ["Download it. It needs a Mac with an Apple chip.", "The page shows how to open it the first time.", "Type an idea in plain words."],
    asks: ["What does the Mac app do?", "What is a sealed strategy?", "What is a backtest?"] },
  { href: "/seal", name: "Check a sealed strategy", also: "seal proof verify file",
    what: "Shows whether a strategy was written down before its days happened.",
    first: ["Drop in a seal file from LazyBull Studio.", "Your browser works it out again, step by step."],
    asks: ["What is a sealed strategy?", "What does the Mac app do?"] },
  { href: "/pricing", name: "Pricing", also: "price cost plan subscription pay plus premium money much",
    what: "What is free and what the paid plans add.",
    first: ["Start with Free: the whole primer, paper trades and the free practice set."],
    asks: ["What do I get for free?", "Is any of this real money?"] },
  { href: "/account", name: "Account & plan", also: "settings subscription billing profile",
    what: "Your sign-in and your plan.",
    first: ["Sign in with Google to see it."],
    asks: ["What do I need an account for?", "What do I get for free?"] },
  { href: "/auth/signin", name: "Sign in", also: "login log in signin sign up register google",
    what: "Sign in with your Google account.",
    first: ["Press Continue with Google.", "Pick the account you want to use here."],
    asks: ["What do I need an account for?", "What happens to my data?"] },
  { href: "/safety", name: "Safety", also: "risk kill switch training wheels protection",
    what: "Every guardrail in plain English: paper money, training wheels, the kill switch and more.",
    first: ["Read the first three. They matter most."],
    asks: ["Is any of this real money?", "What is the kill switch?", "Are these prices real?"] },
  { href: "/about", name: "About", also: "team founders who made manifesto",
    what: "Who builds lazybull, and why it stays on paper.",
    first: ["Read what we believe."],
    asks: ["How does lazybull work?", "Is any of this real money?"] },
  { href: "/graveyard", name: "The Graveyard", also: "deleted dead components",
    what: "The parts of the site that didn’t make it, buried honestly.",
    first: ["Have a look around."],
    asks: ["How does lazybull work?"] },
  { href: "/privacy", name: "Privacy", also: "data cookies consent gdpr delete",
    what: "What we keep, who sees it and how to have it deleted.",
    first: ["Each clause starts with what it means in one sentence."],
    asks: ["What happens to my data?"] },
  { href: "/terms", name: "Terms", also: "legal rules conditions",
    what: "The rules of using lazybull.",
    first: ["Read the short version at the start of each clause."],
    asks: ["Is any of this real money?", "What happens to my data?"] },
];

/** The chapters of /learn a link can land on. */
export const CHAPTERS: readonly { hash: string; name: string }[] = [
  { hash: "three-pieces", name: "The three pieces" },
  { hash: "backtest", name: "Backtest in motion" },
  { hash: "greeks", name: "Greeks 101" },
  { hash: "volsmile", name: "The vol smile" },
  { hash: "probability", name: "Probability, three ways" },
  { hash: "families", name: "The five families" },
  { hash: "teacher", name: "Teacher mode" },
  { hash: "byob", name: "Bring your own bot" },
  { hash: "ai-quants", name: "The AI quants" },
  { hash: "now-go", name: "Now go" },
];

/** How the site is meant to be walked. */
export const FLOW: readonly { name: string; href: string; say: string }[] = [
  { name: "Learn", href: "/learn", say: "read it" },
  { name: "Practice", href: "/practice", say: "prove it" },
  { name: "Trade", href: "/trade", say: "try it on paper" },
  { name: "Studio", href: "/studio", say: "test your own idea" },
];

/** Which of the four a page belongs to, or -1. */
export function flowAt(path: string): number {
  if (/^\/(learn|greeks)(\/|$)/.test(path)) return 0;
  if (/^\/practice(\/|$)/.test(path)) return 1;
  if (/^\/(trade|pro|quant|portfolio)(\/|$)/.test(path)) return 2;
  if (/^\/(studio|seal)(\/|$)/.test(path)) return 3;
  return -1;
}

export type Stop = { href: string; title: string; say: string; /** id of the part to point at */ at?: string };
export const TOUR: readonly Stop[] = [
  { href: "/learn", title: "It starts with reading", say: "14 chapters, from zero. The charts answer when you touch them, so play with every one." },
  { href: "/practice", title: "Then you prove it", at: "problems", say: "48 problems. Write the answer in code, run it, submit it. It is graded on cases you haven’t seen." },
  { href: "/trade", title: "Now a view of your own", at: "thesis", say: "Drag the green band to where you think the stock ends up. Below it are three ways to trade that view, with the most you could lose first." },
  { href: "/trade/chain", title: "The same thing, by hand", say: "Every option of the stock as a heatmap. Drag across strikes and a spread builds itself." },
  { href: "/pro", title: "A full chart", say: "Indicators, drawings, alerts and replay. I can read it on every time frame, mark support and resistance, and work it for you. Just ask me there." },
  { href: "/quant", title: "Bots that disagree", say: "Put a few teaching bots on one price history and press Run all. Where they disagree is the lesson." },
  { href: "/portfolio", title: "Where it all ends up", say: "Every paper trade from every page lands in this one account. No real dollar is ever in it." },
  { href: "/studio", title: "Then test your own idea", at: "get", say: "The Mac app turns a sentence into a strategy, tests it on past prices, and shows how much was luck. That’s the whole site." },
];

type Answer = { q: string; /** more words it should be found by */ words: string; a: string; go: readonly string[] };
export const ANSWERS: readonly Answer[] = [
  { q: "How does lazybull work?", words: "what is this website site explain flow overview about purpose use works",
    a: "It’s a place to learn options without risking money, in four steps. Learn explains the ideas. Practice checks that you got them. In the Strategy builder you try them with paper money. LazyBull Studio, our Mac app, tests your own ideas on past prices.", go: ["/learn", "/practice", "/trade", "/studio"] },
  { q: "I’m new. Where do I start?", words: "beginner begin start first new never traded noob basics zero",
    a: "Start with “The three pieces” in Learn. It needs no background. Then read Greeks 101, and after that build one paper trade in the Strategy builder.", go: ["/learn#three-pieces", "/learn#greeks", "/trade"] },
  { q: "Is any of this real money?", words: "real money broker deposit withdraw dollars paper safe scam risk lose",
    a: "No. Every trade is a paper trade in an account of imaginary dollars. We aren’t a broker, we hold no money, and no order goes to a market.", go: ["/safety"] },
  { q: "What do I need an account for?", words: "account sign in login register google need signup without",
    a: "You can look around and try most things without one. Signing in with Google keeps your paper account and your practice record with you on every device.", go: ["/auth/signin"] },
  { q: "What do I get for free?", words: "free price pricing cost plan pay plus pro power subscription much checkout",
    a: "Free covers the whole primer, unlimited paper trades and the free practice set. The pricing page shows what the paid plans add and whether you can buy them yet. The Mac app is free too.", go: ["/pricing"] },
  { q: "How do I place a paper trade?", words: "place trade buy sell order make open position option strategy build",
    a: "In the Strategy builder: pick a stock, drag the band to where you think it ends up, choose one of the three ways, then review and place it. It shows up in your Portfolio.", go: ["/trade", "/portfolio"] },
  { q: "Can I start my paper account again?", words: "reset funds restart account balance start over money back clear",
    a: "Yes, the paper-trading bar on Pro charts has Reset funds. A reset is permanent, so read what it says before you confirm.", go: ["/pro", "/portfolio"] },
  { q: "What does “max loss” mean?", words: "max loss maximum lose profit breakeven risk defined",
    a: "It’s the most a position can lose if it goes as badly as it can. The builder shows it before the possible profit. Some positions have no limit. Training wheels block those while they’re on.", go: ["/trade", "/safety"] },
  { q: "Are these prices real?", words: "prices real data live delayed synthetic simulated sim quotes seed accurate",
    a: "Stock quotes come from outside providers and are delayed. Option prices come from a Black-Scholes model, not from the market. Where a page runs on made-up prices, it is marked SIM, seed or synthetic.", go: ["/safety"] },
  { q: "What are the Greeks?", words: "greeks delta gamma theta vega rho sensitivity",
    a: "Five numbers that say how an option’s price moves. Delta: when the stock moves. Gamma: how fast delta itself changes. Theta: as time passes. Vega: when volatility changes. Rho: when interest rates change.", go: ["/greeks", "/learn#greeks"] },
  { q: "What is an options chain?", words: "options chain option call put strike expiry heatmap what",
    a: "The list of every option on one stock, by strike price and by type. A call gains when the stock rises, a put when it falls. Ours is a heatmap you can drag across.", go: ["/trade/chain", "/learn#three-pieces"] },
  { q: "What is bar replay?", words: "replay bar tape history candles past chart",
    a: "It rewinds the chart and plays old days again, one bar at a time, so you can practise reading a chart without knowing what came next. The Replay button is at the top of Pro charts.", go: ["/pro"] },
  { q: "What can the guide do on a chart?", words: "guide voice copilot co-pilot microphone talk speak mic ai assistant hear support resistance levels analyze read chart",
    a: "It reads a stock on eight time frames at once, from 1 minute to 1 month, and marks support, resistance and trend lines on the chart. That works for everyone. For accounts we have let in, AI answers your questions, compares stocks, adds indicators, sets alerts and prepares paper trades. You place those yourself. Type, or press Talk.", go: ["/pro", "/pro/mic-check"] },
  { q: "What are the teaching bots?", words: "bots bot models ai quants trend statistical teaching library",
    a: "27 small models that each read the same price history in their own way. The workbench shows where they agreed, where they didn’t and what happened next. They teach how rules behave. They don’t tell you what to trade.", go: ["/quant", "/learn/bots"] },
  { q: "Can I bring my own bot?", words: "own bot write javascript custom code upload byob",
    a: "Yes. If you can write a small JavaScript function, you can add it to the Quant workbench. The chapter in Learn shows how.", go: ["/learn#byob", "/quant"] },
  { q: "What is a backtest?", words: "backtest test past history strategy results performance",
    a: "It plays a rule on past prices to see what it would have done. A good one can still be luck, which is why Studio tries to break every result it shows you.", go: ["/learn#backtest", "/studio"] },
  { q: "What does the Mac app do?", words: "mac app studio download install windows ide lazybull studio desktop",
    a: "You say a trading idea in plain words. It becomes a strategy, your Mac tests it on past prices and then tries to break it, and you see how much of it was luck. It’s free and needs a Mac with an Apple chip.", go: ["/studio"] },
  { q: "What is a sealed strategy?", words: "seal sealed stamp proof before future honest verify",
    a: "A strategy that was fixed before its days happened. Nobody can change it afterwards, so only new days judge it. Studio makes the seal and our page checks it.", go: ["/seal", "/studio"] },
  { q: "Where can I practise?", words: "practise practice exercises problems train",
    a: "In Practice: 48 problems in five tracks. For trades rather than code, use the Strategy builder with paper money.", go: ["/practice", "/trade"] },
  { q: "How are problems graded?", words: "graded grading judge submit score solve correct tests python hidden",
    a: "Run tries your code on the examples you see. Submit grades it on cases you haven’t seen, so an answer that only fits the examples won’t pass.", go: ["/practice"] },
  { q: "What is the weekly set?", words: "weekly set contest sunday competition rank timed",
    a: "Four problems in ninety minutes, every Sunday. It’s ranked on how many you solve and how fast, never on money.", go: ["/practice/contest"] },
  { q: "How do I get a certificate?", words: "certificate diploma finish track complete prove",
    a: "Solve every problem of a track, then sign in to have the certificate made out in your name. Your practice ledger shows how far you are.", go: ["/practice/profile", "/practice"] },
  { q: "What is the kill switch?", words: "kill switch stop halt trading freeze training wheels limit",
    a: "One switch that stops all new paper trades on every page, for the moment you notice you’re chasing a loss. It stays on until you turn it off yourself.", go: ["/safety"] },
  { q: "What happens to my data?", words: "data privacy delete tracking cookies personal information store keep",
    a: "The privacy page lists everything we keep, who else sees it and how to have it deleted. Every clause starts with one plain sentence.", go: ["/privacy"] },
  { q: "Which stock should I buy?", words: "recommend advice tip pick invest which stock good best tomorrow predict profit rich",
    a: "I can’t tell you that, and nothing here will: lazybull teaches, it doesn’t give advice. What I can do is show you how to work out what a trade could lose before you place it on paper.", go: ["/trade", "/safety"] },
  { q: "How do I find something fast?", words: "search find shortcut keyboard command palette quick",
    a: "Press ⌘K (Ctrl K on Windows) on any page and type what you’re after. Every page and every lesson is in there.", go: ["/start"] },
];

const clean = (path: string) => (path.length > 1 ? path.replace(/\/+$/, "") : path) || "/";

/** The page somebody is on. A page inside another one, such as a single problem, counts as the one above it. */
export function placeAt(path: string): Place {
  for (let p = clean(path.split(/[?#]/)[0]); p; p = p.slice(0, p.lastIndexOf("/"))) {
    const hit = PLACES.find((x) => x.href === p);
    if (hit) return hit;
  }
  return PLACES[0];
}

/** A page or a chapter the guide may open, by its exact address. Anything else is null: no other site, no admin page, no made-up address. */
export function placeOf(href: string): { href: string; name: string; what: string } | null {
  const [path, hash, more] = href.trim().split("#");
  const place = PLACES.find((x) => x.href === clean(path));
  if (!place || more !== undefined) return null;
  if (hash === undefined) return { href: place.href, name: place.name, what: place.what };
  const chapter = place.href === "/learn" ? CHAPTERS.find((c) => c.hash === hash) : undefined;
  return chapter ? { href: `/learn#${chapter.hash}`, name: chapter.name, what: "A chapter in Learn." } : null;
}

// ── the ready-made answers ─────────────────────────────────────────────────

const FILLER = new Set("a am an and are at be can could do does for from get give go have how i im in into is it its me my of on or please see show so some tell that the their there this to us want was we what whats when where which who why will with would you your lazybull page website site".split(" "));
const words = (s: string) => s.toLowerCase().replace(/[’']/g, "").split(/[^a-z0-9]+/).filter(Boolean);
const stem = (w: string) => (w.length > 4 ? w.replace(/(ing|ed|es|s)$/, "") : w.replace(/s$/, ""));
const bare = (s: string) => words(s).join(" ");
const keys = (s: string) => new Set(words(s).filter((w) => !FILLER.has(w)).map(stem));
const shared = (a: Set<string>, b: Set<string>) => [...a].filter((w) => b.has(w)).length;

const SPOTS = [
  ...PLACES.map((p) => ({ href: p.href, name: bare(p.name), keys: keys(`${p.name} ${p.also ?? ""}`) })),
  ...CHAPTERS.map((c) => ({ href: `/learn#${c.hash}`, name: bare(c.name), keys: keys(c.name) })),
];
const READY = ANSWERS.map((x) => ({ ...x, bare: bare(x.q), keys: keys(`${x.q} ${x.words}`) }));

/** The page somebody named, if they plainly named one. */
export function pageNamed(text: string): string | null {
  const said = bare(text), k = keys(text);
  const by = SPOTS.map((s) => ({ s, n: (` ${said} `.includes(` ${s.name} `) ? 3 : 0) + shared(k, s.keys) }))
    .filter((x) => x.n > 0).sort((a, b) => b.n - a.n || b.s.name.length - a.s.name.length);
  return by[0]?.s.href ?? null;
}

export type Said = { text: string; places: string[]; go?: string };

/** An answer without any AI. `path` is the page the question was asked on. */
export function readyAnswer(question: string, path: string): Said {
  const said = bare(question);
  const exact = READY.find((x) => x.bare === said);
  if (exact) return { text: exact.a, places: [...exact.go] };

  const wanted = /^(?:please )?(?:can you |could you )?(?:take me|bring me|go|open|navigate|show me|jump)\b(?: to| the| me)*(.*)$/.exec(said);
  if (wanted) {
    const href = pageNamed(wanted[1]);
    if (href && href !== clean(path)) return { text: `Here’s ${placeOf(href)!.name}. ${placeOf(href)!.what}`, places: [], go: href };
  }
  if (/\b(this page|here|am i|do first|what now|next)\b/.test(said)) {
    const p = placeAt(path);
    return { text: `You’re on ${p.name}. ${p.what}\n\n${p.first.map((x, i) => `${i + 1}. ${x}`).join("\n")}`, places: [] };
  }
  const k = keys(question);
  const best = READY.map((x) => ({ x, n: shared(k, x.keys) })).sort((a, b) => b.n - a.n)[0];
  // One word of a long question isn't an answer to it.
  if (best && best.n > 0 && best.n >= Math.min(2, k.size) && best.n * 3 >= k.size) return { text: best.x.a, places: [...best.x.go] };
  const href = pageNamed(question);
  if (href) return { text: `${placeOf(href)!.name}: ${placeOf(href)!.what}`, places: [href] };
  return { text: "I don’t have a ready answer to that. Ask me about a page, or pick one of these.", places: ["/start", "/learn", "/trade"] };
}
