"use client";

import Link from "next/link";
import { AudioLines, ArrowRight, ArrowUp, Check, Mic, RotateCcw, Square, TriangleAlert, Volume2, VolumeX, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { bullMarkPoints } from "@/lib/bull-mark";
import { deskNow, useDesk } from "@/lib/guide/desk";
import { FLOW, TOUR, flowAt, placeAt, placeOf } from "@/lib/guide/site";
import { NATURAL, keepVoice, keptVoice, shortName, voicesNow } from "@/lib/guide/voice";
import { glideTo } from "@/lib/motion/scroll";
import { readDesk } from "@/lib/pro/frames";
import type { Reading } from "@/lib/pro/reader";
import { ttsSupported } from "@/lib/pro/voice/webspeech";
import { ReadingCard, ScanCard, TradeCard } from "./Cards";
import css from "./Guide.module.css";
import { useTalk } from "./useTalk";

const STOP = "lb-guide-stop";
const CHART_ASKS = ["Read this chart", "Mark support and resistance", "Compare my watchlist"];
const wide = () => window.matchMedia("(min-width: 640px) and (pointer: fine)").matches;

/** The mark. While something is being worked out, a light runs along its horns. */
function Bull({ busy = false }: { busy?: boolean }) {
  const points = bullMarkPoints(28, 20, 2);
  return <svg viewBox="0 0 28 20" aria-hidden className={`${css.bull} ${busy ? css.busy : ""}`}><polyline points={points} pathLength={100} />{busy && <polyline points={points} pathLength={100} className={css.run} />}</svg>;
}

export default function GuidePanel({ path, go, close }: { path: string; go: (href: string) => void; close: () => void }) {
  const t = useTalk(path, go), { talk, work, ask, sayNow, aloud } = t;
  const [stop, setStop] = useState(-1); // where the tour stands, -1 when nobody is on it
  const [draft, setDraft] = useState("");
  const [canHear, setCanHear] = useState(false);
  const list = useRef<HTMLDivElement>(null), field = useRef<HTMLTextAreaElement>(null);
  const place = placeAt(path), desk = useDesk(), onChart = path === "/pro", busy = work !== null;

  const loaded = useRef(false);
  useEffect(() => {
    try { const n = Number(sessionStorage.getItem(STOP) ?? -1); if (TOUR[n]) setStop(n); } catch { /* no tour */ }
    setCanHear(t.canHear());
    if (wide()) field.current?.focus({ preventScroll: true });
    loaded.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { if (loaded.current) try { sessionStorage.setItem(STOP, String(stop)); } catch { /* not kept */ } }, [stop]);

  // It follows the talk until the question stands at the top: then the answer stays where it is
  // read from. And it leaves alone whoever has scrolled.
  const follow = useRef(true), set = useRef(0);
  useEffect(() => { if (talk.at(-1)?.who === "you") follow.current = true; }, [talk]);
  useEffect(() => {
    const el = list.current;
    if (!el || !follow.current) return;
    const asked = [...el.querySelectorAll<HTMLElement>("[data-you]")].at(-1), end = el.scrollHeight - el.clientHeight;
    set.current = !talk.length ? 0 : Math.max(0, Math.min(end, asked && !t.staged ? asked.offsetTop - 14 : end));
    el.scrollTo({ top: set.current });
  }, [talk, stop, work, t.staged, t.note]);

  const send = useCallback((q: string) => { if (!q.trim() || busy) return; setDraft(""); setStop(-1); void ask(q); }, [ask, busy]);
  useEffect(() => { const el = field.current; if (el) { el.style.height = "auto"; el.style.height = `${Math.min(132, el.scrollHeight)}px`; } }, [draft, t.hearing]);

  // ── the chart, read as soon as the window opens beside it
  const [seen, setSeen] = useState<{ id: string; r: Reading | null } | null>(null);
  const first = talk.length === 0 && stop < 0;
  useEffect(() => {
    if (!onChart || !desk || !first) return;
    let last = "", gone = false;
    const look = async () => {
      const v = desk.view(), id = v.noFeed ? `${v.symbol}|none` : `${v.symbol}|${v.timeframe}|${v.synthetic}|${v.replay.active ? v.replay.cursor : ""}`;
      if ((!v.ready && !v.noFeed) || id === last) return;
      last = id;
      const r = v.noFeed ? null : await readDesk(v);
      if (!gone && last === id) setSeen({ id, r });
    };
    void look();
    const every = setInterval(() => void look(), 700);
    return () => { gone = true; clearInterval(every); };
  }, [desk, first, onChart]);
  const frameOf = (r: Reading) => { const v = onChart ? deskNow()?.view() : null; return v?.symbol === r.sym ? v.timeframe : undefined; };
  const setFrame = (r: Reading) => (frameOf(r) ? (tf: string) => deskNow()?.actions.setTimeframe(tf) : undefined);

  // ── the tour
  const visit = useCallback((n: number) => {
    const s = TOUR[n];
    setStop(s ? n : -1); t.hush(); t.setNote(null);
    if (!s) return;
    if (path !== s.href) go(s.href);
    if (aloud) sayNow(`${s.title}. ${s.say}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aloud, go, path, sayNow]);
  const at = TOUR[stop], arrived = at && path === at.href;
  // "Go back" is for somebody who wandered off a stop, not for one whose page is still on its way.
  const [reached, setReached] = useState(-1);
  useEffect(() => { if (arrived) setReached(stop); }, [arrived, stop]);
  useEffect(() => {
    if (!arrived || !at.at) return;
    let el: HTMLElement | null = null;
    const wait = setTimeout(() => {
      el = document.getElementById(at.at!);
      if (el) { glideTo(el, { duration: 0.9 }); el.setAttribute("data-guide-lit", ""); }
    }, 700); // the page settles first
    return () => { clearTimeout(wait); el?.removeAttribute("data-guide-lit"); };
  }, [arrived, at]);

  const again = () => { t.again(); setStop(-1); if (wide()) field.current?.focus(); };
  const asks = onChart ? CHART_ASKS : place.asks, last = talk.at(-1), hearing = t.hearing !== null;
  const chips = asks.filter((q) => !talk.some((l) => l.text === q)).slice(0, 2);
  const openStock = (sym: string) => send(`Open ${sym}`);
  return (
    <section role="dialog" aria-label="Guide" className={`deck deck-opaque ${css.panel}`} data-chart={onChart || undefined} data-lenis-prevent
      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } }}>
      <header className={css.head}>
        <Bull busy={busy} />
        <h2 className={css.title}>Guide</h2>
        <span className={css.where}>on {place.name}</span>
        <span className={css.tools}>
          {(talk.length > 0 || at) && <button type="button" onClick={again} aria-label="Start again" title="Start again"><RotateCcw size={15} /></button>}
          {ttsSupported() && <Voice on={aloud} set={t.readAloud} natural={t.voice} say={sayNow} />}
          <button type="button" onClick={close} aria-label="Close the guide" title="Close"><X size={17} /></button>
        </span>
      </header>

      {!onChart && (first || at) && <Route path={path} />}

      <div ref={list} className={css.body} role="log" aria-live="polite" aria-busy={busy}
        onScroll={(e) => { const el = e.currentTarget; follow.current = Math.abs(el.scrollTop - set.current) < 60 || el.scrollHeight - el.scrollTop - el.clientHeight < 60; }}>
        {at ? (
          <div className={css.item} key={`stop${stop}`}>
            <p className={css.count}>Stop {stop + 1} of {TOUR.length} · {placeAt(at.href).name}</p>
            <h3 className={css.big}>{at.title}</h3>
            <p className={css.lead}>{at.say}</p>
            {!arrived && reached === stop && <button type="button" className={css.quiet} onClick={() => go(at.href)}>Go back to {placeAt(at.href).name}</button>}
          </div>
        ) : first && onChart ? (
          <div className={css.item}>
            <h3 className={css.big}>Every time frame, at once</h3>
            <p className={css.lead}>Ask about this chart or any other stock. I can read it, mark it and work it for you.</p>
            {seen?.r ? <div className={css.gap}><ReadingCard r={seen.r} frame={frameOf(seen.r)} onFrame={setFrame(seen.r)} /></div>
              : seen ? <p className={css.wait}>There are no prices for this one here. Pick another stock.</p>
              : <p className={css.wait}><Bull busy />Reading the chart</p>}
          </div>
        ) : first ? (
          <div className={css.item}>
            <h3 className={css.big}>{place.name}</h3>
            <p className={css.lead}>{place.what}</p>
            <h4 className={css.small}>Do this first</h4>
            <ol className={css.steps}>{place.first.map((s) => <li key={s}>{s}</li>)}</ol>
          </div>
        ) : talk.map((l) => l.who === "you" ? <p key={l.id} data-you className={`${css.you} ${css.item}`}>{l.text}</p> : (
          <div key={l.id} className={`${css.guide} ${css.item}`}>
            {l.text && <p>{l.text}{work === "" && l === last && <span className={css.caret} aria-hidden />}</p>}
            {!!l.did?.length && <ul className={css.did}>{l.did.map((d, k) => <li key={k} data-bad={!d.ok || undefined}>{d.ok ? <Check size={13} aria-hidden /> : <TriangleAlert size={13} aria-hidden />}{d.say}</li>)}</ul>}
            {l.reading && <ReadingCard r={l.reading} marked={l.marked} busy={busy} frame={frameOf(l.reading)} onFrame={setFrame(l.reading)} onMark={(on) => void t.mark(l.reading!, on, l.id)} />}
            {!!l.rows?.length && <ScanCard rows={l.rows} onOpen={openStock} />}
            {!!l.places?.length && (
              <ul className={css.places}>{l.places.map((h) => { const p = placeOf(h); return p && (
                <li key={h}><Link href={p.href}><span>{p.name}</span><ArrowRight size={15} aria-hidden /></Link></li>); })}</ul>
            )}
          </div>
        ))}
        {work && <p className={css.wait}><Bull busy /><span key={work}>{work}</span></p>}
        {t.staged && <TradeCard t={t.staged} onPlace={t.place} onDrop={t.drop} />}
        {t.note && <p className={css.note} role="status">{t.note}</p>}
      </div>

      {at ? (
        <div className={css.nav}>
          <button type="button" className="deck-btn deck-btn-sm" disabled={stop === 0} onClick={() => visit(stop - 1)}>Back</button>
          <span className={css.dots} aria-hidden>{TOUR.map((_, i) => <i key={i} data-on={i <= stop || undefined} />)}</span>
          <button type="button" className={`deck-btn deck-btn-primary deck-btn-sm ${css.next}`} onClick={() => visit(stop + 1)}>{stop === TOUR.length - 1 ? "Finish" : "Next"}</button>
        </div>
      ) : !busy && !t.staged && (
        <div className={css.chips}>
          {first && !onChart && <button type="button" className={css.tour} onClick={() => visit(0)}>Show me around</button>}
          {(first ? asks : chips).map((q) => <button key={q} type="button" onClick={() => send(q)}>{q}</button>)}
        </div>
      )}

      <form className={css.form} data-hearing={hearing || undefined} onSubmit={(e) => { e.preventDefault(); send(draft); }}>
        <textarea ref={field} rows={1} value={hearing ? t.hearing! : draft} readOnly={hearing} maxLength={600}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(draft); } }}
          placeholder={hearing ? (t.talking ? "Speaking…" : busy ? "Thinking…" : "I’m listening") : onChart ? "Ask about this chart, or any stock" : "Ask, or say where you want to go"} aria-label="Ask the guide" />
        <div>
          {canHear && <button type="button" onClick={t.listen} aria-pressed={hearing} className={css.mic}>{hearing ? <><AudioLines size={16} aria-hidden />Stop talking</> : <><Mic size={16} aria-hidden />Talk</>}</button>}
          <p className={css.fine}>{t.ai ? "AI can be wrong. " : ""}Not advice.</p>
          {busy || t.talking
            ? <button type="button" onClick={t.halt} aria-label="Stop" title="Stop" className={`${css.send} ${css.halt}`}><Square size={12} fill="currentColor" /></button>
            : <button type="submit" disabled={!draft.trim()} aria-label="Send" className={css.send}><ArrowUp size={18} /></button>}
        </div>
      </form>
    </section>
  );
}

/** Reads aloud or not, and with which voice. The natural one is there when the site has it. */
function Voice({ on, set, natural, say }: { on: boolean; set: (on: boolean) => void; natural: boolean; say: (text: string) => void }) {
  const [open, setOpen] = useState(false), [names, setNames] = useState<string[]>([]), [mine, setMine] = useState("");
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const fill = () => { const all = voicesNow().slice(0, 5).map((v) => v.name); setNames(all); setMine(natural ? NATURAL : all.includes(keptVoice()) ? keptVoice() : all[0] ?? ""); };
    fill();
    window.speechSynthesis?.addEventListener?.("voiceschanged", fill);
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", away);
    return () => { document.removeEventListener("pointerdown", away); window.speechSynthesis?.removeEventListener?.("voiceschanged", fill); };
  }, [natural, open]);
  const pick = (name: string) => { if (name !== NATURAL) keepVoice(name); setMine(name); set(true); say("This is how I sound. Ask me about any chart."); };
  return (
    <span ref={box} className={css.voice} onKeyDown={(e) => { if (e.key === "Escape" && open) { e.stopPropagation(); setOpen(false); } }}>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} data-on={on || undefined} aria-label="Voice" title="Voice">{on ? <Volume2 size={16} /> : <VolumeX size={16} />}</button>
      {open && (
        <div className={css.menu}>
          <button type="button" role="switch" aria-checked={on} onClick={() => set(!on)}>Read answers aloud<i /></button>
          <div role="radiogroup" aria-label="Voice">
            {(natural ? [NATURAL] : names).map((n) => <button key={n} type="button" role="radio" aria-checked={n === mine} onClick={() => pick(n)}>{n === NATURAL ? "Natural voice" : shortName(n)}{n === mine && <Check size={14} aria-hidden />}</button>)}
          </div>
        </div>
      )}
    </span>
  );
}

/** How the site is walked, drawn as the payoff of a call: flat while you learn, then it bends. */
const DOTS = [[34, 44], [132, 44], [230, 35], [326, 9]] as const;
const DONE = ["H34", "H132", "H196 L230 35", "H196 L326 9"];
function Route({ path }: { path: string }) {
  const here = flowAt(path);
  return (
    <nav aria-label="The way through lazybull" className={css.route}>
      <svg viewBox="0 0 360 54" aria-hidden>
        <path d="M-9 44 H196 L372 -3" className={css.line} />
        {here >= 0 && <path key={here} d={`M-9 44 ${DONE[here]}`} className={css.done} />}
        {DOTS.map(([x, y], i) => <circle key={x} cx={x} cy={y} r={i === here ? 6 : 4} className={i === here ? css.here : i < here ? css.past : css.dot} />)}
      </svg>
      <ol>{FLOW.map((f, i) => (
        <li key={f.href} style={{ left: `${DOTS[i][0] / 3.6}%` }}>
          <Link href={f.href} aria-current={i === here ? "step" : undefined}><b>{f.name}</b><span>{f.say}</span></Link>
        </li>))}</ol>
    </nav>
  );
}
