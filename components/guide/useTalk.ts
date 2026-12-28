"use client";

// The talk with the guide: one question at a time, typed or said. On a chart the
// question goes with the reading of all time frames (lib/pro/frames.ts); when the
// answer asks for a look at another stock, it is looked up and asked once more.
//
// A paper trade is only ever prepared here. It is placed by the button or by a
// plain "yes" of the person, checked in code: Claude has no way to place one.
import { useSession } from "next-auth/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { LOOKS, didSay, wishOf, type Act, type Wish } from "@/lib/guide/acts";
import { deskNow, readyDesk, until, type Desk } from "@/lib/guide/desk";
import { readReply } from "@/lib/guide/reply";
import { readyAnswer } from "@/lib/guide/site";
import { createMouth, isEcho, type Mouth } from "@/lib/guide/voice";
import { readDesk, readSymbol, scan, symbolOf } from "@/lib/pro/frames";
import { forModel, inWords, type Reading } from "@/lib/pro/reader";
import { dispatchSimpleAction } from "@/lib/pro/voice/actionDispatch";
import { STAGED_TTL_MS, isAffirmative } from "@/lib/pro/voice/confirm";
import type { StagedTrade } from "@/lib/pro/voice/types";
import { createRecognizer, sttSupported, type Recognizer } from "@/lib/pro/voice/webspeech";
import { DEFAULT_WATCHLIST } from "@/lib/pro/watchlist";

export type Did = { ok: boolean; say: string };
export type Line = {
  id: number; who: "you" | "guide"; text: string; places?: string[];
  did?: Did[]; reading?: Reading; marked?: boolean; rows?: Reading[];
};
type Part = Partial<Pick<Line, "text" | "places" | "did" | "reading" | "marked" | "rows">>;
const KEPT = "lb-guide-talk", ALOUD = "lb-guide-aloud";
const NO = /^(no|nope|nah|cancel|stop|don'?t|never ?mind|not now|forget it)\b/i;

const brief = (r: Reading) => ({
  symbol: r.sym, name: r.name, price: r.price, ordinary_day_range_pct: r.day,
  time_frames: r.frames.map((f) => ({ tf: f.tf, trend: f.way, rsi: f.rsi, place_in_last_100_bars_pct: f.place, ...(f.divergence ? { rsi_divergence: f.divergence } : {}), ...(f.squeeze ? { bands_very_tight: true } : {}) })),
  nearest_support: r.below[0] && { price: r.below[0].p, away_pct: r.below[0].away }, nearest_resistance: r.above[0] && { price: r.above[0].p, away_pct: r.above[0].away },
});
const compared = (rows: Reading[]) => {
  const all = (w: string) => rows.filter((r) => r.frames.every((f) => f.way === w)).map((r) => r.sym), up = all("up"), down = all("down");
  const out = [up.length ? `Up by day and by week: ${up.join(", ")}.` : "", down.length ? `Down on both: ${down.join(", ")}.` : ""].filter(Boolean);
  if (up.length + down.length < rows.length) out.push(out.length ? "The others point different ways by day and by week." : "None of them points the same way by day and by week.");
  return out.join(" ");
};

export function useTalk(path: string, go: (href: string) => void) {
  const { status } = useSession(), signedIn = status === "authenticated";
  const [talk, setTalk] = useState<Line[]>([]);
  const [work, setWork] = useState<string | null>(null); // what it is doing, null when it does nothing
  const [note, setNote] = useState<string | null>(null);
  const [has, setHas] = useState({ ai: false, voice: false }); // until the server says this account has it
  const [staged, setStaged] = useState<(StagedTrade & { at: number }) | null>(null);
  const [aloud, setAloud] = useState(false);
  const [talking, setTalking] = useState(false);
  const [hearing, setHearing] = useState<string | null>(null); // what the microphone has so far, null when it is off
  const next = useRef(1), running = useRef<AbortController | null>(null), mic = useRef<Recognizer | null>(null), mouth = useRef<Mouth | null>(null);
  const now = useRef({ path, talk, staged, has, aloud }); now.current = { path, talk, staged, has, aloud };
  const quiet = useRef(0), loaded = useRef(false), askRef = useRef<(q: string, spoken?: boolean) => Promise<void>>(async () => {});

  // ── what stays when the page is loaded again
  useEffect(() => {
    mouth.current = createMouth(setTalking);
    try {
      const kept = JSON.parse(sessionStorage.getItem(KEPT) ?? "null");
      if (Array.isArray(kept?.talk)) { setTalk(kept.talk); next.current = 1 + Math.max(0, ...kept.talk.map((l: Line) => l.id)); }
      setAloud(localStorage.getItem(ALOUD) === "1");
    } catch { /* a fresh start */ }
    loaded.current = true;
    return () => { running.current?.abort(); mic.current?.destroy(); mouth.current?.hush(); };
  }, []);
  useEffect(() => {
    if (!loaded.current || work) return;
    try { sessionStorage.setItem(KEPT, JSON.stringify({ talk: talk.slice(-24) })); } catch { /* not kept */ }
  }, [talk, work]);
  useEffect(() => {
    if (!signedIn) { setHas({ ai: false, voice: false }); return; }
    const c = new AbortController();
    fetch("/api/guide", { signal: c.signal }).then((r) => r.json()).then((o) => setHas({ ai: o.ai === true, voice: o.voice === true })).catch(() => { /* ready-made answers */ });
    return () => c.abort();
  }, [signedIn]);

  // ── the chart
  const openDesk = useCallback(async (): Promise<Desk | null> => {
    if (now.current.path !== "/pro") { setWork("Opening Pro charts"); go("/pro"); }
    return readyDesk();
  }, [go]);

  /** Does what an answer asked for, one after the other, and hands back what there is to read. */
  const perform = useCallback(async (acts: Act[], put: (p: Part) => void, signal: AbortSignal) => {
    const did: Did[] = [], found: unknown[] = [];
    const tell = (ok: boolean, say: string) => { did.push({ ok, say }); put({ did: [...did] }); };
    const openSymbol = async (desk: Desk, ticker: string): Promise<string | null> => {
      const r = await desk.actions.setSymbolByTicker(ticker);
      if (!r.ok || !r.symbol) return r.error ?? `there is no ${ticker}`;
      await until(() => { const v = desk.view(); return v.symbol === r.symbol && (v.ready || v.noFeed); }, 12_000);
      return null;
    };
    for (const act of acts) {
      if (signal.aborted) break;
      const { tool, args } = act, ticker = String(args.ticker ?? "").trim();
      try {
        if (tool === "read_market") {
          const desk = deskNow(), v = desk?.view(), here = v && (!ticker || ticker.toUpperCase() === v.symbol);
          if (here) {
            const r = await readDesk(v);
            if (r) put({ reading: r, marked: false }); else tell(false, `There are no prices for ${v.symbol} here`);
            continue;
          }
          if (!ticker) { tell(false, "No stock was named"); continue; }
          setWork(`Looking for ${ticker}`);
          const s = await symbolOf(ticker);
          if (s) setWork(`Reading ${s.name} on every time frame`);
          const r = s && await readSymbol(s.sym, s.name);
          if (r) { put({ reading: r, marked: false }); found.push(forModel(r)); }
          else { tell(false, `There are no prices for ${s?.sym ?? ticker} here`); found.push({ asked_for: ticker, error: "this site has no prices for it" }); }
        } else if (tool === "scan") {
          let list = Array.isArray(args.tickers) ? args.tickers.map(String) : [];
          if (!list.length) {
            list = deskNow()?.view().watchlist ?? [];
            if (!list.length) { try { list = JSON.parse(localStorage.getItem("lb-pro-watchlist") ?? "[]"); } catch { /* the usual ones, then */ } }
            if (!Array.isArray(list) || !list.length) list = [...DEFAULT_WATCHLIST];
          }
          setWork(`Comparing ${Math.min(12, list.length)} stocks by day and week`);
          const { rows, none } = await scan(list);
          if (rows.length) put({ rows });
          else tell(false, "No prices came for any of them");
          found.push({ compared: rows.map(brief), ...(none.length ? { no_prices_for: none } : {}), ...(list.length > 12 ? { only_the_first_12_of: list.length } : {}) });
        } else {
          const desk = await openDesk();
          if (!desk) { tell(false, "The chart didn’t open"); break; }
          if (tool === "mark_levels") {
            if (ticker && ticker.toUpperCase() !== desk.view().symbol) { setWork(`Opening ${ticker.toUpperCase()}`); const bad = await openSymbol(desk, ticker); if (bad) { tell(false, `Couldn’t open ${ticker}: ${bad}`); continue; } }
            setWork(`Marking ${desk.view().symbol} on every time frame`);
            const r = await readDesk(desk.view());
            if (!r) { tell(false, `There are no prices for ${desk.view().symbol} here`); continue; }
            const n = desk.mark(r);
            put({ reading: r, marked: true });
            tell(n.levels > 0, n.levels ? `Marked ${n.levels} level${n.levels > 1 ? "s" : ""}${n.lines ? ` and ${n.lines} trend line${n.lines > 1 ? "s" : ""}` : ""}` : "Found no level price has turned at");
          } else if (tool === "clear_levels") { desk.unmark(); tell(true, didSay(act)); }
          else if (tool === "set_symbol") {
            setWork(`Opening ${ticker.toUpperCase()}`);
            const bad = await openSymbol(desk, ticker);
            tell(!bad, bad ? `Couldn’t open ${ticker}: ${bad}` : `Opened ${desk.view().name}`);
          } else if (tool === "stage_paper_trade") {
            const v = desk.view(), qty = Number(args.quantity), limit = args.order_type === "limit" ? Number(args.limit_price) : null, last = v.bars.at(-1)?.c;
            const side = args.side === "buy" || args.side === "sell" ? args.side : null, price = limit ?? last;
            if (v.replay.active) { tell(false, "No orders during a replay"); continue; }
            if (!side || !(qty > 0) || !Number.isFinite(qty) || !(price! > 0)) { tell(false, "The order needs a side, a number of shares and a price"); continue; }
            setStaged({ side, qty, orderType: limit === null ? "market" : "limit", limitPrice: limit, sym: v.symbol, estPrice: price!, estValue: price! * qty, summary: `${side} ${qty} ${v.symbol}`, at: Date.now() });
          } else if (tool === "cancel_staged_trade") { setStaged(null); tell(true, didSay(act)); }
          else {
            const r = await dispatchSimpleAction(tool, args, desk.actions);
            tell(r.handled && !r.failed, r.failed ? `Couldn’t do that: ${r.note ?? "something was missing"}` : didSay(act));
            // The next one may need what this one changed.
            if (tool === "set_timeframe" || tool === "set_range") { await new Promise((ok) => setTimeout(ok, 80)); await until(() => { const v = desk.view(); return v.ready || v.noFeed; }, 12_000); }
            else await new Promise((ok) => setTimeout(ok, 30));
          }
        }
      } catch { tell(false, `Couldn’t do that: ${didSay(act).toLowerCase()}`); }
    }
    return { did, found };
  }, [openDesk]);

  // ── a trade waiting for its yes
  const place = useCallback((by: "button" | "word") => {
    const t = now.current.staged; if (!t) return;
    setStaged(null);
    const desk = deskNow(), r = Date.now() - t.at > STAGED_TTL_MS ? { ok: false, say: "That order had been waiting for more than three minutes, so I let it go. Ask for it again if you still want it." }
      : desk ? desk.place(t) : { ok: false, say: "Go back to Pro charts and ask for it again. Orders are placed from there." };
    setTalk((all) => [...all, { id: next.current++, who: "guide", text: r.ok ? r.say : `It was not placed. ${r.say}` }]);
    if (by === "word") { mouth.current?.begin(now.current.has.voice); mouth.current?.hear(r.ok ? r.say : `It was not placed. ${r.say}`, true); }
  }, []);
  const drop = useCallback(() => {
    setStaged(null);
    setTalk((all) => [...all, { id: next.current++, who: "guide", text: "Cancelled. Nothing was placed." }]);
  }, []);

  // ── one question
  const ask = useCallback(async (question: string, said = false) => {
    const q = question.trim().slice(0, 600), { path: from, talk: before, staged: waits, has: have, aloud: loud } = now.current;
    if (!q || running.current) return;
    const speaks = said || loud;
    mouth.current?.hush(); setNote(null);
    const id = next.current; next.current += 2;
    setTalk((t) => [...t, { id, who: "you", text: q }]);
    if (waits && isAffirmative(q)) return place(said ? "word" : "button");
    if (waits && NO.test(q)) return drop();

    const run = new AbortController(); running.current = run;
    const put = (p: Part) => { if (!run.signal.aborted) setTalk((t) => {
      const old = t.find((l) => l.id === id + 1);
      return old ? t.map((l) => (l === old ? { ...l, ...p } : l)) : [...t, { id: id + 1, who: "guide", text: "", ...p }];
    }); };
    const hear = (text: string, done: boolean) => { if (speaks && !run.signal.aborted) mouth.current?.hear(text, done); };
    let answered = false;
    try {
      if (have.ai) {
        const messages = [
          ...before.slice(-8).filter((l) => l.text).map((l) => ({ role: l.who === "you" ? "user" : "assistant", content: l.text + (l.did ?? []).filter((d) => !d.ok).map((d) => ` (This did not work: ${d.say}.)`).join("") })),
          { role: "user", content: q },
        ];
        let chart: unknown, reading: Reading | null = null;
        if (from === "/pro") {
          setWork("Reading every time frame");
          const v = (await readyDesk(8_000))?.view();
          if (v) {
            reading = await readDesk(v);
            chart = {
              on_screen: { time_frame: v.timeframe, chart_type: v.chartType, range: v.rangePreset || undefined, indicators: v.indicators, drawings: v.drawingCount, alerts: v.alerts, watchlist: v.watchlist, paper_orders: v.orders, ...(v.replay.active ? { replay: { playing: v.replay.playing, bar: v.replay.cursor + 1, of: v.replay.total } } : {}) },
              ...(waits ? { waiting_for_their_yes: waits.summary } : {}),
              ...(reading ? forModel(reading) : { symbol: v.symbol, name: v.name, no_prices: "this site has none for it" }),
            };
          }
        }
        const found: unknown[] = [], seen = new Set<string>();
        for (let round = 0; round < 3; round++) {
          setWork("Thinking");
          if (speaks) mouth.current?.begin(have.voice);
          const r = await fetch("/api/guide", { method: "POST", headers: { "content-type": "application/json" }, signal: run.signal, body: JSON.stringify({ path: now.current.path, messages, chart, ...(found.length ? { found } : {}) }) });
          if (!r.ok || !r.body) {
            const { error, why } = await r.json().catch(() => ({}));
            if (why === "not_invited" || why === "signed_out" || why === "off") setHas({ ai: false, voice: false });
            else if (error) setNote(error);
            break;
          }
          let raw = "", rest = "", failed: string | null = null;
          const stream = r.body.pipeThrough(new TextDecoderStream()).getReader();
          for (;;) {
            const { value, done } = await stream.read();
            if (done) break;
            const parts = (rest + value).split("\n\n"); rest = parts.pop()!;
            for (const p of parts) {
              const o = JSON.parse(p.slice(6));
              if (o.t) { raw += o.t; const { text } = readReply(raw); if (text) { setWork(""); put({ text }); hear(text, false); } }
              if (o.error) failed = o.error;
            }
          }
          if (failed) { setNote(failed); if (raw.trim()) answered = true; break; }
          if (!raw.trim()) break;
          const reply = readReply(raw), acts = reply.acts.filter((a) => { const k = JSON.stringify(a); return !seen.has(k) && !!seen.add(k); });
          answered = true;
          if (reply.text) put({ text: reply.text, places: reply.places });
          hear(reply.text, true);
          if (reply.go) go(reply.go);
          const res = await perform(acts, put, run.signal);
          if (!reply.text && !res.found.length) { const text = res.did.length ? (res.did.every((d) => d.ok) ? "Done." : "That didn’t work.") : reading && acts.some((a) => LOOKS.has(a.tool)) ? inWords(reading) : "Here you go."; put({ text, places: reply.places }); hear(text, true); }
          if (!res.found.length || run.signal.aborted) break;
          found.push(...res.found);
        }
      }
      if (!answered && !run.signal.aborted) {
        if (speaks) mouth.current?.begin(have.voice);
        const wish = from === "/pro" || wishOf(q)?.ticker ? wishOf(q) : null;
        const text = wish ? await grant(wish, put, run.signal) : readyAnswer(q, now.current.path);
        const a = typeof text === "string" ? { text, places: [] as readonly string[], go: undefined } : text;
        put({ text: a.text, places: [...(a.places ?? [])] }); hear(a.text, true);
        if (a.go) go(a.go);
      }
    } catch {
      if (!run.signal.aborted) { setNote("The connection broke off. Ask that again."); if (!answered) put({ text: "I couldn’t finish that." }); }
    }
    if (running.current === run) { running.current = null; setWork(null); }

    /** What the chart can say without an AI. */
    async function grant(w: Wish, show: typeof put, signal: AbortSignal): Promise<string> {
      let got: Part = {};
      const res = await perform([{ tool: { read: "read_market", mark: "mark_levels", clear: "clear_levels", scan: "scan" }[w.kind], args: w.ticker ? { ticker: w.ticker } : {} }], (p) => { got = { ...got, ...p }; show(p); }, signal);
      if (got.rows) return compared(got.rows);
      if (got.reading) return inWords(got.reading);
      return res.did[0] ? `${res.did[0].say}.` : "There is nothing to read here yet.";
    }
  }, [drop, go, perform, place]);
  askRef.current = ask;

  // ── the microphone: it listens again after every answer, until it is switched off or nobody speaks
  const listenOff = useCallback(() => { mic.current?.destroy(); mic.current = null; setHearing(null); }, []);
  const listen = useCallback(() => {
    if (mic.current) { listenOff(); return; }
    mouth.current?.wake(); mouth.current?.hush(); setNote(null);
    mic.current = createRecognizer({
      onInterim: (t) => { quiet.current = Date.now(); setHearing(t); },
      onFinal: (t) => {
        quiet.current = Date.now(); setHearing("");
        const said = now.current.talk.findLast((l) => l.who === "guide")?.text ?? "";
        if (!running.current && !isEcho(t, said)) void askRef.current(t, true);
      },
      onError: (e) => {
        listenOff();
        setNote(e === "not-allowed" || e === "service-not-allowed" ? "The microphone is blocked. Allow it in the address bar, or type instead."
          : e === "network" ? "The browser’s hearing needs the internet, and it isn’t answering. Type it instead." : "I couldn’t hear anything. Type it instead.");
      },
    });
    if (!mic.current) { setNote("This browser can’t listen. Chrome can."); return; }
    quiet.current = Date.now(); setHearing(""); mic.current.start();
  }, [listenOff]);
  const listening = hearing !== null, busy = work !== null || talking;
  useEffect(() => {
    if (!listening) return;
    if (busy) { mic.current?.setEnabled(false); return; }
    const on = setTimeout(() => { quiet.current = Date.now(); mic.current?.setEnabled(true); }, 500); // its own last word fades first
    const off = setInterval(() => { if (Date.now() - quiet.current > 60_000) listenOff(); }, 5_000);
    return () => { clearTimeout(on); clearInterval(off); };
  }, [busy, listening, listenOff]);

  const halt = useCallback(() => { running.current?.abort(); running.current = null; setWork(null); mouth.current?.hush(); }, []);
  const again = useCallback(() => { halt(); setTalk([]); setStaged(null); setNote(null); }, [halt]);
  const readAloud = useCallback((on: boolean) => { setAloud(on); mouth.current?.wake(); if (!on) mouth.current?.hush(); try { localStorage.setItem(ALOUD, on ? "1" : ""); } catch { /* for now only */ } }, []);
  const sayNow = useCallback((text: string) => { mouth.current?.wake(); mouth.current?.hush(); mouth.current?.begin(now.current.has.voice); mouth.current?.hear(text, true); }, []);
  const mark = useCallback(async (r: Reading, on: boolean, id: number) => {
    if (running.current) return;
    const run = new AbortController(); running.current = run;
    const put = (p: Part) => setTalk((t) => t.map((l) => (l.id === id ? { ...l, ...p } : l)));
    await perform([on ? { tool: "mark_levels", args: { ticker: r.sym } } : { tool: "clear_levels", args: {} }], (p) => put(p.reading ? p : { did: p.did }), run.signal);
    if (!on) put({ marked: false });
    running.current = null; setWork(null);
  }, [perform]);

  return {
    signedIn, talk, work, note, ai: has.ai && signedIn, voice: has.voice, staged, aloud, talking, hearing, canHear: sttSupported,
    ask, halt, again, listen, readAloud, sayNow, hush: () => mouth.current?.hush(), place: () => place("button"), drop, mark, setNote,
  };
}
