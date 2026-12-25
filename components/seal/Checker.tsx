"use client";

// Drop a seal file here and it is checked where you are: lib/studio/proof.ts
// runs in this browser, and the file goes nowhere. Three questions do go to this
// site: whether the register has its stamp, how that field stands today, and the
// prices of the markets it is about. Without an answer from the register there
// is no verdict, because a file can only say what it says.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { PillButton } from "@/components/calm/kit";
import { NoProof, barsOf, check, costsOf, follow, isCrypto, judge, type Bar, type Checked, type Day, type Register, type SealChecked, type Verdict as Judged } from "@/lib/studio/proof";
import { Road } from "./Road";
import { Rosette } from "./Rosette";
import styles from "./seal.module.css";

/** The prices of a market, or why there are none: this site never has them, or they didn't come just now. */
export type Prices = { bars: Bar[] } | { none: "never" | "now" };
type Answers = { register: Register | null; prices: Map<string, Prices> };
type State = { at: "idle" } | { at: "checking"; name: string } | { at: "failed"; name: string; why: string } | ({ at: "done"; name: string; got: Checked; asking: boolean } & Answers);
/** So many markets are asked for at first. The others come when somebody looks at them. */
const TOO_BIG = 40_000_000, MARKETS = 12, AT_ONCE = 6;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** An answer of this site, or null if it has none to give just now. */
async function ask(url: string): Promise<{ status: number; body: Record<string, unknown> } | null> {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    return r.ok || r.status === 404 || r.status === 502 ? { status: r.status, body: (await r.json()) as Record<string, unknown> } : null;
  } catch {
    return null;
  }
}

/** What the register has about this file. A signature alone would not be enough: whoever stole the key could sign any time
 *  they like, but not put it into the register, which everybody can read. */
async function registerOf({ stamp, text }: Checked): Promise<Register | null> {
  const [entry, field] = await Promise.all([ask(`/api/studio/stamp?no=${stamp.no}`), ask(`/api/studio/stamp?field=${stamp.field}`)]);
  const listed = entry?.status === 200 && entry.body.text === text, now = field?.status === 200 ? field.body : null;
  if (!entry || entry.status === 502 || (listed && !(now && Array.isArray(now.days)))) return null;
  return { listed, seals: Number(now?.seals ?? 0), days: ((now?.days as unknown[]) ?? []).map(Number), last: Number(now?.last ?? 0), at: String(now?.at ?? "") };
}

async function pricesOf(symbols: readonly string[]): Promise<Map<string, Prices>> {
  const out = new Map<string, Prices>(), left = [...symbols];
  const lane = async () => {
    for (let symbol = left.shift(); symbol; symbol = left.shift()) {
      const r = await ask(`/api/quote?symbol=${encodeURIComponent(symbol)}&tf=D`), b = r?.body;
      // Only the exchange's own prices, and only days that were over when they were fetched.
      const bars = b?.ok && b.source === "alpaca" && Array.isArray(b.bars) ? barsOf(b.bars, isCrypto(symbol), Number((b.provenance as { updatedAt?: number } | undefined)?.updatedAt ?? 0)) : [];
      out.set(symbol, bars.length ? { bars } : { none: b && !b.ok && b.reason === "no_feed" ? "never" : "now" });
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, lane));
  return out;
}
/** The markets of a file, the one of seal number `first` in it before the others. */
const marketsOf = ({ seals }: Checked, first: number) => [...new Set([seals[first], ...seals].map((s) => s.card.symbol))].slice(0, MARKETS);
const answers = async (got: Checked, first = 0): Promise<Answers> => {
  const [register, prices] = await Promise.all([registerOf(got), pricesOf(marketsOf(got, first))]);
  return { register, prices };
};

export function Checker({ keys, face }: { keys: string[]; face: string }) {
  const [state, setState] = useState<State>({ at: "idle" });
  const [over, setOver] = useState(false);
  const [which, setWhich] = useState(0);
  /** The one that was clicked, until its prices are here. */
  const [next, setNext] = useState<number | null>(null);
  const wish = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const result = useRef<HTMLDivElement>(null);
  const turn = useRef(0);

  const take = useCallback(async (file: File | undefined | null) => {
    if (!file) return;
    const mine = ++turn.current;
    const say = (s: State) => { if (mine === turn.current) setState(s); };
    say({ at: "checking", name: file.name });
    setWhich((wish.current = 0));
    setNext(null);
    const wait = pause(500);
    try {
      if (file.size > TOO_BIG) throw new NoProof("This file is too big to be a seal file.");
      const got = await check(await file.text(), keys), said = await answers(got);
      await wait;
      say({ at: "done", name: file.name, got, asking: false, ...said });
    } catch (e) {
      await wait;
      say({
        at: "failed",
        name: file.name,
        why: e instanceof NoProof ? e.message : (e as Error)?.name === "NotSupportedError" ? "This browser can’t check signatures. A current Safari, Chrome, Edge or Firefox can." : "This file is damaged. Ask for it again.",
      });
    }
  }, [keys]);
  /** The same questions once more, for the same file. */
  const again = useCallback(async () => {
    if (state.at !== "done" || state.asking) return;
    const mine = ++turn.current;
    setState({ ...state, asking: true });
    const [said] = await Promise.all([answers(state.got, which), pause(500)]);
    if (mine === turn.current) setState({ ...state, asking: false, register: said.register, prices: new Map([...state.prices, ...said.prices]) });
  }, [state, which]);
  /** Another seal of the same file. */
  const show = useCallback(async (i: number) => {
    if (state.at !== "done") return;
    const mine = turn.current, { symbol } = state.got.seals[i].card;
    wish.current = i;
    if (!state.prices.has(symbol)) {
      setNext(i);
      const more = await pricesOf([symbol]);
      if (mine !== turn.current) return;
      setState((s) => (s.at === "done" ? { ...s, prices: new Map([...s.prices, ...more]) } : s));
    }
    if (wish.current !== i) return;
    setNext(null);
    setWhich(i);
  }, [state]);

  // A file may land anywhere on the page.
  useEffect(() => {
    const files = (e: DragEvent) => e.dataTransfer?.types.includes("Files");
    const drag = (e: DragEvent) => { if (files(e)) { e.preventDefault(); setOver(true); } };
    const leave = (e: DragEvent) => { if (!e.relatedTarget) setOver(false); };
    const drop = (e: DragEvent) => { if (files(e)) { e.preventDefault(); setOver(false); void take(e.dataTransfer?.files[0]); } };
    window.addEventListener("dragover", drag);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => { window.removeEventListener("dragover", drag); window.removeEventListener("dragleave", leave); window.removeEventListener("drop", drop); };
  }, [take]);
  useEffect(() => { if (state.at === "done" || state.at === "failed") result.current?.focus({ preventScroll: false }); }, [state.at]);

  const seal = state.at === "done" ? state.got.seals[Math.min(which, state.got.seals.length - 1)] : null;
  const pick = (
    <>
      <input ref={input} type="file" accept=".seal,application/json" className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => { void take(e.target.files?.[0]); e.target.value = ""; }} />
      <PillButton kind="primary" size="lg" onClick={() => input.current?.click()} disabled={!keys.length}>
        {state.at === "idle" || state.at === "checking" ? "Choose a seal file" : "Check another file"}
      </PillButton>
    </>
  );

  if (state.at === "done" && seal)
    return (
      <div className="shell pb-24 pt-[clamp(2rem,5vw,4rem)]" ref={result} tabIndex={-1} style={{ outline: "none" }}>
        <Verdict key={seal.hash} got={state.got} register={state.register} prices={state.prices.get(seal.card.symbol)} seal={seal} pick={pick} again={again} asking={state.asking}>
          {state.got.seals.length > 1 && (
            <div className={`mt-8 flex gap-3 ${styles.pick}`} role="group" aria-label="The seals in this file">
              {state.got.seals.map((s, i) => (
                <button key={s.hash} type="button" aria-pressed={i === which} aria-busy={i === next} onClick={() => void show(i)} title={`${s.card.strategy} on ${s.card.symbol}`}
                  className={`flex shrink-0 items-center gap-2 whitespace-nowrap rounded-full py-1 pl-1 pr-4 text-[0.8125rem] transition-colors ${i === which ? "bg-surface-2 text-fg" : "text-fg-dim hover:text-fg"} ${i === next ? "animate-pulse" : ""}`}>
                  <span className={`size-9 ${i === which ? "text-brand-ink" : ""}`}><Rosette hash={s.hash} heavy={2.4} fine={0.5} /></span>
                  <span className="max-w-56 truncate">{s.card.strategy}</span> · {s.card.symbol}
                </button>
              ))}
            </div>
          )}
        </Verdict>
      </div>
    );

  return (
    <div className="shell grid grid-cols-[minmax(0,1fr)] items-center gap-x-14 gap-y-12 pb-16 pt-[clamp(2.5rem,6vw,5rem)] lg:grid-cols-[minmax(0,1.02fr)_minmax(0,1fr)]">
      <div ref={result} tabIndex={-1} style={{ outline: "none" }}>
        {state.at === "failed" ? (
          <>
            <div className="t-eyebrow text-bear">{state.name}</div>
            <h1 className="mt-3 max-w-[16ch] font-display text-[clamp(2.5rem,5.6vw,4.75rem)] leading-[0.98] tracking-[-0.04em] text-fg text-balance">No.</h1>
            <p className="mt-5 max-w-[38ch] text-[1.1875rem] leading-[1.5] text-fg">{state.why}</p>
          </>
        ) : (
          <>
            <div className="t-eyebrow text-brand-ink">Seals from LazyBull Studio</div>
            <h1 className="mt-3 max-w-[15ch] font-display text-[clamp(2.5rem,5.6vw,4.75rem)] leading-[0.98] tracking-[-0.04em] text-fg text-balance">
              Was it written down <span className="t-accent">before it happened?</span>
            </h1>
            <p className="mt-6 max-w-[52ch] text-[1.0625rem] leading-[1.6] text-fg-dim">
              Studio seals a trading strategy together with what it promised, and this site stamps the seal with its own clock, and every order it gives from then on. Give this page a seal file and your browser works out
              what came of it. The file stays on your machine.
            </p>
          </>
        )}
        <div className="mt-9 flex flex-wrap items-center gap-x-7 gap-y-4">
          {pick}
          <LookUp />
        </div>
        {!keys.length && <p className="mt-5 max-w-[46ch] t-body-sm text-fg-dim">Stamps are not switched on yet, so there is nothing to check. Seals made in Studio wait for them.</p>}
      </div>
      <div className={`${styles.drop} ${state.at === "failed" ? styles.failed : ""} ${state.at === "idle" ? styles.still : ""} ${over ? styles.over : ""}`}>
        <Rosette key={state.at === "failed" ? "f" : "i"} hash={face} draws />
        {state.at !== "failed" && (
          <p className="relative max-w-[11rem] text-center font-display text-[1.375rem] leading-[1.25] text-fg" aria-live="polite">
            {state.at === "checking" ? "Working it out…" : over ? "Let go." : "Drop a seal file here"}
          </p>
        )}
      </div>
    </div>
  );
}

/** Somebody who only has the number from a picture. */
function LookUp() {
  const router = useRouter();
  const [no, setNo] = useState("");
  return (
    <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (/^\d{1,12}$/.test(no)) router.push(`/seal/${Number(no)}`); }}>
      <label htmlFor="seal-no" className="t-body-sm text-fg-dim">or look up number</label>
      <input id="seal-no" inputMode="numeric" autoComplete="off" value={no} onChange={(e) => setNo(e.target.value.replace(/\D/g, "").slice(0, 12))}
        className="t-data h-10 w-24 rounded-full bg-surface-2 px-4 text-[0.9375rem] text-fg outline-none focus-visible:ring-2 focus-visible:ring-ring" />
      <button type="submit" disabled={!no} className="calm-link disabled:opacity-40">Show it</button>
    </form>
  );
}

/** "17 December 2024", from a day or a moment. */
const day = (iso: string, month: "long" | "short" = "long") => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month, year: "numeric", timeZone: "UTC" });
const when = (iso: string) => `${day(iso)}, ${new Date(iso).toISOString().slice(11, 19)} UTC`;
const many = (n: number, one: string) => `${n.toLocaleString("en-US")} ${one === "try" && n !== 1 ? "trie" : one}${n === 1 ? "" : "s"}`;
const long = (s: number) => {
  const a = Math.abs(s);
  return a < 120 ? many(Math.round(a), "second") : a < 7200 ? many(Math.round(a / 60), "minute") : a < 172_800 ? many(Math.round(a / 3600), "hour") : many(Math.round(a / 86_400), "day");
};
const pct = (v: number) => { const x = 100 * Math.expm1(v / 1000); return `${x < 0 ? "−" : "+"}${Math.abs(x).toFixed(1)}%`; };

/** The answer to the question at the top of the page, and what it means. */
export function answer(v: Judged, seal: SealChecked, days: readonly Day[] | null, prices: Prices | undefined, register: Register | null): [string, string] {
  const { card } = seal, coin = isCrypto(card.symbol), last = days?.[days.length - 1]?.date ?? card.start, until = v.until ? `, until ${day(v.until)}` : "";
  // Whoever only reads the top of the page must know this too. (With late orders, and for a coin, this account isn't Studio's.)
  const near = v.broke !== null && v.broke < v.days && !seal.end && !coin && v.inTime === v.days;
  const over = seal.end?.why === "broke" ? ` It broke its promise on ${day(seal.end.date)}.` : near ? ` By this page’s account it fell to the line where its promise breaks on ${day(days![v.broke!].date)}, and went on.` : "";
  const each = v.days === 1 ? "its one day so far" : `each of its ${many(v.days, "day")}`;
  const kept = coin ? `What it ordered after ${each} had been stamped before it counts here.` : `What it did on ${each} had been stamped before that day began.`;
  switch (v.is) {
    case "silent":
      return ["Wait for the register.", "The signature fits. Whether our register has this stamp, and what came after it, could not be asked just now. Until then this file shows nothing for sure."];
    case "unlisted":
      return ["Not in the register.", "The stamp in this file fits our key, and yet this site never entered it. Don’t rely on it."];
    case "cut":
      return ["It leaves days out.", `The file says it ended on ${day(seal.end!.date)}. The register has ${many(v.more, "more day")} of it after that.`];
    case "priceless":
      return ["There is nothing to hold it against.", `${prices && "bars" in prices ? `This site’s prices of ${card.symbol} don’t reach back to the day it counts from` : !prices || prices.none === "now" ? `The prices of ${card.symbol} didn’t arrive just now` : `This site has no prices of ${card.symbol}`}, so nobody can work out here what came of its orders.`];
    case "sealed":
      return [seal.early > 0 ? "It was sealed." : "It is sealed.", `${seal.end ? "It ended before any of its days could count." : seal.count ? "Its first day has come, and the next one is the first that counts." : "None of its days has counted yet."}${seal.early > 0 ? "" : " Its stamp came after its count had begun."}`];
    case "went on":
      return ["It should have ended.", `By its orders and the prices it broke its promise on ${day(days![v.broke!].date)}, and its days go on. Studio stops a strategy there.`];
    case "stops":
      return ["It stops early.", `Its field was stamped again on ${day(register!.at)}, and by then there was ${seal.count ? `nothing of this seal after ${day(last)}` : "not one day of this seal"}. Something may have gone wrong on its owner’s Mac, or somebody stopped it while it was losing. Ask its owner which.`];
    case "never":
      return ["Not that anyone can show.", "Its orders were stamped after the days they were for. As far as anyone can know, it never held anything."];
    case "was":
      return [`It was${until}.`, `${kept}${over}`];
    case "mostly":
      return [`Mostly, it was${until}.`, `${v.inTime === v.days
        ? `${kept} The seal itself came later than it says it began, so here its days count from then.`
        : `On ${v.inTime} of its ${many(v.days, "day")} what it did had been stamped in time. ${v.days - v.inTime === 1 ? "One order" : "The others"} came late, and here an order counts from when it came.`}${over}`];
    default:
      return ["Mostly, it came late.", `${v.inTime ? `Only ${v.inTime}` : "None"} of its ${many(v.days, "day")} had been stamped in time. Here an order counts from when it came, so this is not what its owner sees in Studio.${over}`];
  }
}

export function Verdict({ got, register, prices, seal, pick, again, asking = false, children }: { got: Checked; register: Register | null; prices: Prices | undefined; seal: SealChecked; pick?: ReactNode; again?: () => void; asking?: boolean; children?: ReactNode }) {
  const { card, end } = seal, coin = isCrypto(card.symbol), coinName = card.symbol.split("-")[0];
  const bars = useMemo(() => (prices && "bars" in prices ? prices.bars : []), [prices]);
  const days = useMemo(() => (bars.length ? follow(seal, bars) : null), [seal, bars]);
  const [now] = useState(() => Date.now());
  const v = useMemo(() => judge(seal, days, bars, register, now), [seal, days, bars, register, now]);
  const [title, said] = answer(v, seal, days, prices, register);
  const { slip, fee } = costsOf(card);
  const all = register?.listed ? register.seals : got.stamp.seals, lastDay = days?.[days.length - 1], late = v.days - v.inTime, shown = v.is !== "silent" && v.is !== "unlisted";
  // An end counts from when we were told of it, like everything else.
  const heard = end && lastDay && lastDay.date > end.date ? ` We were told on ${day(new Date(seal.lots[seal.lots.length - 1].at).toISOString())}, and until then it goes on here.` : "";
  const missing = v.is === "silent" || (v.is === "priceless" && !(prices && ("bars" in prices || prices.none === "never")));

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-x-16 gap-y-12 lg:grid-cols-[minmax(0,1fr)_21rem]">
      <div className={styles.rise}>
        <div>
          <div className="t-eyebrow text-brand-ink [overflow-wrap:anywhere]">“{card.strategy}” on {card.symbol}: was it written down before it happened?</div>
          <h1 className="mt-3 font-display text-[clamp(2.75rem,6vw,5rem)] leading-[0.96] tracking-[-0.04em] text-fg text-balance">{title}</h1>
          <p className="mt-4 max-w-[48ch] text-[1.1875rem] leading-[1.5] text-fg-dim">{said}</p>
          {missing && again && <div className="mt-6"><PillButton onClick={again} disabled={asking}>{asking ? "Asking…" : "Ask again"}</PillButton></div>}
          {children}
        </div>
        <div className="mt-10"><Road seal={seal} days={days ?? []} /></div>
        <ul className="mt-8 space-y-4">
          <Line ok={shown ? true : null}>
            <b>{shown ? "lazybull.us saw it first" : "The file says lazybull.us saw it first"} on {when(seal.first)}.</b>{" "}
            {seal.early > 0 ? `That is ${long(seal.early)} before the first close that counts, on ${day(card.start)}.` : `That is ${long(seal.early)} after its count had begun, so ${days?.length ? `here it begins on ${day(days[0].date)}` : "what it promised is younger than its first day"}.`}{" "}
            The newest stamp in this file is {shown ? <a className="calm-link" href={`/seal/${got.stamp.no}`}>entry {got.stamp.no.toLocaleString("en-US")} <span aria-hidden>›</span></a> : `entry ${got.stamp.no.toLocaleString("en-US")}`}, of {day(got.stamp.at)}.
          </Line>
          <Line ok><b>Nothing in it was changed since.</b> Its text still has the fingerprint that was stamped.</Line>
          {v.days > 0 && (
            <Line ok={late ? null : true}>
              <b>Its account is worked out here.</b> The file claims no results. This one begins in cash, and at every {coin ? "midnight UTC" : "opening"} it does what had been stamped by then, at the prices of {card.symbol}. Every trade costs it {(100 * (slip + fee)).toFixed(2)}%.
              {late > 0 && ` On ${many(late, "day")} the newest order had come too late, so it went by the ones before.`}
            </Line>
          )}
          {coin && v.days > 0 && <Line ok={null}><b>{coinName} never closes</b>, so nobody can stamp an order between one day and the next. Here it counts from the midnight after its stamp, a day later than in its owner’s Studio.</Line>}
          {end?.why === "broke" && <Line ok={null}><b>Its days end where it broke its promise.</b> Studio doesn’t let a strategy go on after that.{heard || (v.days > 0 && v.broke === null && !coin && (late
            ? " By the account on this page it had not fallen that far, because here its late orders count from when they came."
            : " By the account on this page it was still a little above that line."))}</Line>}
          {end?.why === "buried" && <Line ok={null}><b>Its owner ended it on {day(end.date)}.</b>{heard || (v.broke === null && " It had not broken its promise.")}</Line>}
          {end?.why === "back" && <Line ok={null}><b>Its owner took it back</b> before any of its days had counted.</Line>}
          {v.broke !== null && end?.why !== "broke" && (v.is === "went on"
            ? <Line ok={false}><b>It broke its promise, and its days go on.</b> Studio stops a strategy there. Ask its owner why this one went on.</Line>
            : <Line ok={null}><b>By the account on this page it fell to the line where a promise breaks</b>, on {day(days![v.broke].date)}. {late || coin ? "In its owner’s Studio it may not have: there no order is late." : "Studio stops a strategy there. The prices of that evening may have kept it just above."}</Line>)}
          {shown && (
            <Line ok={null}>
              <b>{all === 1 ? "It is the only seal in its field." : `It is one of ${many(all, "seal")} in its field.`}</b>{" "}
              {all === 1 ? "" : got.seals.length < all ? `This file shows ${got.seals.length === 1 ? "one of them" : got.seals.length}. The others can’t be hidden, only left unshown: ask for the whole field.` : "This file shows all of them."}{" "}
              {got.stamp.account ? `The account behind it has ${many(got.stamp.account.fields, "field")} with ${many(got.stamp.account.seals, "seal")} in all. What its owner sealed without an account, or with another one, nobody can see.`
                : "It was stamped without an account, so its owner may have other fields and show only this one."}
            </Line>
          )}
          {v.more > 0 && (end
            ? <Line ok={false}><b>The register has {many(v.more, "more day")} of it than this file.</b> A seal that has ended gets no more days. Ask its owner about them.</Line>
            : <Line ok={null}><b>The register has {many(v.more, "more day")} of it by now</b>, and its end may be among them. Ask for a fresh file.</Line>)}
          {shown && !end && !v.more && v.is !== "stops" && (v.until
            ? <Line ok={null}><b>Nothing of it was stamped after {day(v.until)}.</b> What it did since then, only its owner knows.</Line>
            : seal.hides && <Line ok={null}><b>What was stamped last isn’t in the file</b>, only its fingerprint. Its owner keeps what it holds next. That could also be its end.</Line>)}
        </ul>
        {seal.rules && (
          <details className="mt-8">
            <summary className="calm-link">Its owner chose to show the rules</summary>
            <p className="mt-3 t-body-sm text-fg-dim">This is the code that was sealed: its fingerprint is in the seal. Settings: {Object.entries(seal.rules.params).map(([k, x]) => `${k} ${x}`).join(", ") || "none"}.</p>
            <pre className="t-data mt-3 max-h-96 overflow-auto rounded-2xl bg-surface p-5 text-[0.8125rem] leading-[1.6] text-fg-dim">{seal.rules.code}</pre>
          </details>
        )}
        <div className="mt-10">{pick}</div>
      </div>
      <aside className="lg:pt-6">
        <div className={`${styles.drop} ${v.shines ? styles.glow : ""} max-w-[21rem]`} style={{ color: v.bad ? "var(--bear)" : v.shines ? "var(--brand-ink)" : "var(--fg-faint)" }}><Rosette hash={seal.hash} draws /></div>
        <p className="t-data mt-5 break-all text-center text-[0.6875rem] leading-[1.7] text-fg-faint" title="The seal’s fingerprint">{seal.hash}</p>
        <p className="mt-2 text-center text-[0.8125rem] text-fg-dim">The rosette is drawn from this fingerprint. Studio shows the same one.</p>
        {lastDay && v.days > 0 && (
          <Facts name="Worked out here">
            <Fact name="Its account, simulated">{pct(lastDay.account)}</Fact>
            <Fact name={`${coin ? coinName : card.symbol} itself`}>{pct(lastDay.market)}</Fact>
            <Fact name="Days since">{day(days![0].date, "short")}</Fact>
            <Fact name="In time">{late ? `${v.inTime} of ${v.days} days` : `all ${v.days}`}</Fact>
          </Facts>
        )}
        <Facts name="In its owner’s words">
          {card.by && <Fact name="Sealed by">“{card.by}”</Fact>}
          <Fact name="Promised">Sharpe ratio {card.claim.toFixed(2)}</Fact>
          {(card.luck.tries ?? 0) > 1 && <Fact name="Picked from">{many(card.luck.tries!, "try")}</Fact>}
          <Fact name="Costs">{((card.costs.fee_bps + card.costs.slippage_bps) / 100).toFixed(2)}% a side</Fact>
          {!v.days && <Fact name="Counts from">{day(card.start, "short")}</Fact>}
        </Facts>
        <p className="mt-6 t-body-sm text-fg-faint">Its name, its promise and these lines are what its owner’s Studio wrote. That they were written by then is all we know of them. Nothing was traded.</p>
      </aside>
    </div>
  );
}

function Facts({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="mt-9">
      <h2 className="text-[0.8125rem] font-semibold text-fg">{name}</h2>
      <dl className="mt-3 space-y-3 t-body-sm">{children}</dl>
    </div>
  );
}
function Fact({ name, children }: { name: string; children: ReactNode }) {
  return <div className="flex justify-between gap-4"><dt className="text-fg-dim">{name}</dt><dd className="t-data min-w-0 break-words text-right text-fg">{children}</dd></div>;
}

/** One finding. `ok`: it holds, it doesn't, or it is only something to know. */
function Line({ ok, children }: { ok?: boolean | null; children: ReactNode }) {
  return (
    <li className="grid max-w-[64ch] grid-cols-[1.75rem_1fr] text-[1rem] leading-[1.6] text-fg-dim [&_b]:font-semibold [&_b]:text-fg">
      <span aria-hidden className={`mt-[0.28em] ${ok ? "text-brand-ink" : ok === false ? "text-bear" : "text-fg-faint"}`}>
        <svg width="17" height="17" viewBox="0 0 17 17" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          {ok ? <path d="M3 9.2 6.8 13 14 4.6" /> : ok === false ? <path d="M4 4l9 9M13 4l-9 9" /> : <circle cx="8.5" cy="8.5" r="2.2" fill="currentColor" stroke="none" />}
        </svg>
      </span>
      <span>{ok === false && <span className="sr-only">This speaks against it: </span>}{children}</span>
    </li>
  );
}
