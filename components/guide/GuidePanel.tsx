"use client";

import Link from "next/link";
import { useSession } from "next-auth/react";
import { ArrowRight, ArrowUp, Mic, RotateCcw, Volume2, VolumeX, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { BullMark } from "@/components/BullMark";
import { readReply } from "@/lib/guide/reply";
import { FLOW, TOUR, flowAt, placeAt, placeOf, readyAnswer, type Said } from "@/lib/guide/site";
import { glideTo } from "@/lib/motion/scroll";
import { PERSONAS } from "@/lib/pro/voice/personality";
import { cancelSpeech, createRecognizer, loadVoices, pickVoice, speak, sttSupported, ttsSupported, type Recognizer } from "@/lib/pro/voice/webspeech";
import css from "./Guide.module.css";

type Line = { id: number; who: "you" | "guide"; text: string; places?: string[]; by?: "ai" | "ready" };
const KEPT = "lb-guide-talk", ALOUD = "lb-guide-aloud";
const VOICE = PERSONAS["calm-mentor"];
const wide = () => window.matchMedia("(min-width: 640px) and (pointer: fine)").matches;

export default function GuidePanel({ path, go, close }: { path: string; go: (href: string) => void; close: () => void }) {
  const { status } = useSession();
  const [talk, setTalk] = useState<Line[]>([]);
  const [stop, setStop] = useState(-1); // where the tour stands, -1 when nobody is on it
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [ai, setAi] = useState(false); // until the server says this account has it
  const [aloud, setAloud] = useState(false);
  const [hearing, setHearing] = useState<string | null>(null); // what the microphone has so far, null when it is off
  const [canHear, setCanHear] = useState(false);
  const next = useRef(1), running = useRef<AbortController | null>(null), mic = useRef<Recognizer | null>(null);
  const list = useRef<HTMLDivElement>(null), field = useRef<HTMLTextAreaElement>(null);
  const place = placeAt(path), signedIn = status === "authenticated";

  // ── what stays when the page is loaded again
  const loaded = useRef(false);
  useEffect(() => {
    try {
      const kept = JSON.parse(sessionStorage.getItem(KEPT) ?? "null");
      if (Array.isArray(kept?.talk)) { setTalk(kept.talk); next.current = 1 + Math.max(0, ...kept.talk.map((l: Line) => l.id)); }
      if (TOUR[kept?.stop]) setStop(kept.stop);
      setAloud(localStorage.getItem(ALOUD) === "1");
    } catch { /* a fresh start */ }
    setCanHear(sttSupported());
    if (ttsSupported()) void loadVoices();
    if (wide()) field.current?.focus({ preventScroll: true });
    loaded.current = true;
    return () => { running.current?.abort(); mic.current?.destroy(); cancelSpeech(); };
  }, []);
  useEffect(() => {
    if (!loaded.current || busy) return;
    try { sessionStorage.setItem(KEPT, JSON.stringify({ talk: talk.slice(-30), stop })); } catch { /* not kept */ }
  }, [talk, stop, busy]);
  useEffect(() => { list.current?.scrollTo({ top: talk.length ? list.current.scrollHeight : 0 }); }, [talk, stop]);

  useEffect(() => {
    if (!signedIn) { setAi(false); return; }
    const c = new AbortController();
    fetch("/api/guide", { signal: c.signal }).then((r) => r.json()).then((o) => setAi(o.ai === true)).catch(() => { /* ready-made answers */ });
    return () => c.abort();
  }, [signedIn]);

  const say = useCallback((text: string) => {
    speak(text, { voice: pickVoice(VOICE.ttsHints), spare: pickVoice(VOICE.ttsHints, true), rate: VOICE.ttsRate });
  }, []);

  // ── one question
  const ask = useCallback(async (question: string, spoken = false) => {
    const q = question.trim().slice(0, 600);
    if (!q || running.current) return;
    cancelSpeech(); setNote(null); setDraft(""); setStop(-1);
    const id = next.current; next.current += 2;
    const before = talk.slice(-8);
    const put = (said: Said, by: Line["by"]) =>
      setTalk((t) => [...t.filter((l) => l.id !== id + 1), { id: id + 1, who: "guide", text: said.text, places: said.places, by }]);
    setTalk((t) => [...t, { id, who: "you", text: q }]);

    let said: Said | null = null;
    if (ai && signedIn) {
      const run = new AbortController(); running.current = run; setBusy(true);
      try {
        const r = await fetch("/api/guide", {
          method: "POST", headers: { "content-type": "application/json" }, signal: run.signal,
          body: JSON.stringify({ path, messages: [...before.map((l) => ({ role: l.who === "you" ? "user" : "assistant", content: l.text })), { role: "user", content: q }] }),
        });
        if (!r.ok || !r.body) {
          const { error, why } = await r.json().catch(() => ({}));
          if (why === "not_invited" || why === "signed_out" || why === "off") setAi(false);
          else if (error) setNote(error);
        } else {
          let raw = "", rest = "", failed: string | null = null;
          const from = r.body.pipeThrough(new TextDecoderStream()).getReader();
          for (;;) {
            const { value, done } = await from.read();
            if (done) break;
            const parts = (rest + value).split("\n\n"); rest = parts.pop()!;
            for (const p of parts) {
              const o = JSON.parse(p.slice(6));
              if (o.t) { raw += o.t; put({ ...readReply(raw), places: [] }, "ai"); }
              if (o.error) failed = o.error;
            }
          }
          if (failed) setNote(failed);
          else if (raw.trim()) { said = readReply(raw); if (!said.text) said.text = "Here you go."; put(said, "ai"); }
        }
      } catch { if (run.signal.aborted) { running.current = null; return; } setNote("I couldn’t reach the AI. This is a ready-made answer."); }
      running.current = null; setBusy(false);
    }
    if (!said) { said = readyAnswer(q, path); put(said, "ready"); }
    if (said.go) go(said.go);
    if (aloud || spoken) say(said.text);
  }, [ai, aloud, go, path, say, signedIn, talk]);

  // ── the microphone: one question at a time
  const listen = () => {
    if (hearing !== null) { mic.current?.destroy(); mic.current = null; setHearing(null); return; }
    cancelSpeech(); setNote(null);
    const off = () => { mic.current?.destroy(); mic.current = null; setHearing(null); };
    mic.current = createRecognizer({
      onInterim: setHearing,
      onFinal: (t) => { off(); void ask(t, true); },
      onError: (e) => {
        if (e === "no-speech" || e === "aborted") return;
        off();
        setNote(e === "not-allowed" || e === "service-not-allowed" ? "The microphone is blocked. Allow it in the address bar, or type instead." : "I couldn’t hear anything. Type it instead.");
      },
    });
    setHearing(""); mic.current?.start();
  };

  // ── the tour
  const visit = useCallback((n: number) => {
    const s = TOUR[n];
    setStop(s ? n : -1); cancelSpeech(); setNote(null);
    if (!s) return;
    if (path !== s.href) go(s.href);
    if (aloud) say(`${s.title}. ${s.say}`);
  }, [aloud, go, path, say]);
  const at = TOUR[stop], arrived = at && path === at.href;
  // "Go back" is for somebody who wandered off a stop, not for one whose page is still on its way.
  const [reached, setReached] = useState(-1);
  useEffect(() => { if (arrived) setReached(stop); }, [arrived, stop]);
  useEffect(() => {
    if (!arrived || !at.at) return;
    let el: HTMLElement | null = null;
    const t = setTimeout(() => {
      el = document.getElementById(at.at!);
      if (el) { glideTo(el, { duration: 0.9 }); el.setAttribute("data-guide-lit", ""); }
    }, 700); // the page settles first
    return () => { clearTimeout(t); el?.removeAttribute("data-guide-lit"); };
  }, [arrived, at]);

  const again = () => { running.current?.abort(); running.current = null; setBusy(false); cancelSpeech(); setTalk([]); setStop(-1); setNote(null); if (wide()) field.current?.focus(); };
  const hush = () => { const v = !aloud; setAloud(v); if (!v) cancelSpeech(); try { localStorage.setItem(ALOUD, v ? "1" : ""); } catch { /* for now only */ } };

  const last = talk.at(-1), asks = place.asks;
  return (
    <section role="dialog" aria-label="Guide" className={`deck deck-opaque ${css.panel}`} data-lenis-prevent
      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } }}>
      <header className={css.head}>
        <BullMark className={`${css.mark} ${busy ? css.thinking : ""}`} strokeWidth={2.4} />
        <h2 className={css.title}>Guide</h2>
        <span className={css.where}>on {place.name}</span>
        <span className={css.tools}>
          {(talk.length > 0 || at) && <button type="button" onClick={again} aria-label="Start again" title="Start again"><RotateCcw size={15} /></button>}
          {ttsSupported() && <button type="button" onClick={hush} aria-pressed={aloud} aria-label="Read answers aloud" title="Read answers aloud">{aloud ? <Volume2 size={16} /> : <VolumeX size={16} />}</button>}
          <button type="button" onClick={close} aria-label="Close the guide" title="Close"><X size={17} /></button>
        </span>
      </header>

      <Route path={path} />

      <div ref={list} className={css.body} role="log" aria-live="polite" aria-busy={busy}>
        {at ? (
          <div>
            <p className={css.count}>Stop {stop + 1} of {TOUR.length} · {placeAt(at.href).name}</p>
            <h3 className={css.big}>{at.title}</h3>
            <p className={css.lead}>{at.say}</p>
            {!arrived && reached === stop && <button type="button" className={css.quiet} onClick={() => go(at.href)}>Go back to {placeAt(at.href).name}</button>}
          </div>
        ) : talk.length === 0 ? (
          <div>
            <h3 className={css.big}>{place.name}</h3>
            <p className={css.lead}>{place.what}</p>
            <h4 className={css.small}>Do this first</h4>
            <ol className={css.steps}>{place.first.map((s) => <li key={s}>{s}</li>)}</ol>
            <h4 className={css.small}>Or ask</h4>
            <ul className={css.places}>{asks.map((q) => <li key={q}><button type="button" onClick={() => void ask(q)}><span>{q}</span><ArrowRight size={15} aria-hidden /></button></li>)}</ul>
          </div>
        ) : talk.map((l) => l.who === "you" ? <p key={l.id} className={css.you}>{l.text}</p> : (
          <div key={l.id} className={css.guide}>
            <p>{l.text}{busy && l === last && <span className={css.caret} aria-hidden />}</p>
            {!!l.places?.length && (
              <ul className={css.places}>{l.places.map((h) => { const p = placeOf(h); return p && (
                <li key={h}><Link href={p.href}><span>{p.name}</span><ArrowRight size={15} aria-hidden /></Link></li>); })}</ul>
            )}
          </div>
        ))}
        {busy && last?.who === "you" && <p className={css.wait}>Thinking…</p>}
        {note && <p className={css.note} role="status">{note}</p>}
      </div>

      {at ? (
        <div className={css.nav}>
          <button type="button" className="deck-btn deck-btn-sm" disabled={stop === 0} onClick={() => visit(stop - 1)}>Back</button>
          <span className={css.dots} aria-hidden>{TOUR.map((_, i) => <i key={i} data-on={i <= stop || undefined} />)}</span>
          <button type="button" className={`deck-btn deck-btn-primary deck-btn-sm ${css.next}`} onClick={() => visit(stop + 1)}>{stop === TOUR.length - 1 ? "Finish" : "Next"}</button>
        </div>
      ) : (
        <div className={css.chips}>
          {talk.length === 0 && <button type="button" className={css.tour} onClick={() => visit(0)}>Show me around</button>}
          {!busy && talk.length > 0 && asks.filter((q) => !talk.some((l) => l.text === q)).slice(0, 2).map((q) => <button key={q} type="button" onClick={() => void ask(q)}>{q}</button>)}
        </div>
      )}

      <form className={css.form} onSubmit={(e) => { e.preventDefault(); void ask(draft); }}>
        <textarea ref={field} rows={1} value={hearing !== null ? hearing : draft} readOnly={hearing !== null} maxLength={600}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void ask(draft); } }}
          placeholder={hearing !== null ? "Listening…" : "Ask, or say where you want to go"} aria-label="Ask the guide" />
        {canHear && <button type="button" onClick={listen} aria-pressed={hearing !== null} aria-label={hearing !== null ? "Stop listening" : "Ask by voice"} title="Ask by voice" className={css.mic}><Mic size={17} /></button>}
        <button type="submit" disabled={!draft.trim() || busy} aria-label="Send" className={css.send}><ArrowUp size={17} /></button>
      </form>
      <p className={css.fine}>
        {signedIn && ai ? "An AI answers and can be wrong." : "Ready-made answers, no AI."} Education, not advice.
      </p>
    </section>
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
