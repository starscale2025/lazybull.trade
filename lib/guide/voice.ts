// The guide's mouth. It speaks sentence by sentence while the answer is still
// coming in, so it begins about when the first line is there and pauses where a
// person would. With the natural voice (lib/ai/voice.ts) the next sentence is
// fetched while this one plays; otherwise the best voice of this browser reads.
import { cancelSpeech, isSpeaking, loadVoices, speak, ttsSupported } from "@/lib/pro/voice/webspeech";

export const NATURAL = "natural";
const KEPT = "lb-guide-voice";

/** How good a browser's voice sounds, told from its name. Below 0: not offered. */
export function rank(v: { name: string; lang: string; localService: boolean }): number {
  if (!/^en(-|_|$)/i.test(v.lang)) return -1;
  // the joke voices and the oldest robots of macOS
  if (/\b(albert|bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox|fred|junior|kathy|ralph|eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley|espeak)\b/i.test(v.name)) return -1;
  const us = /en[-_]us/i.test(v.lang) ? 2 : 0;
  if (/natural|neural/i.test(v.name)) return 90 + us + (/ava|andrew|emma|brian|jenny|aria/i.test(v.name) ? 3 : 0);
  if (/premium/i.test(v.name)) return 80 + us;
  if (/enhanced/i.test(v.name)) return 70 + us;
  if (/google/i.test(v.name)) return 60 + us + (/female/i.test(v.name) ? 1 : 0);
  if (/siri/i.test(v.name)) return 55 + us;
  return (/samantha|ava|allison|zoe|karen|daniel|moira|serena/i.test(v.name) ? 30 : 10) + us;
}
export const voicesNow = (): SpeechSynthesisVoice[] => (ttsSupported() ? window.speechSynthesis.getVoices() : [])
  .filter((v, k, all) => rank(v) >= 0 && all.findIndex((x) => x.name === v.name) === k).sort((a, b) => rank(b) - rank(a));
/** "Microsoft Ava Online (Natural) - English (United States)" is a mouthful. */
export const shortName = (n: string) => n.replace(/^Microsoft /, "").replace(/ Online| - English.*$|\(English.*$/g, "").trim();
export const keptVoice = () => { try { return localStorage.getItem(KEPT) ?? ""; } catch { return ""; } };
export const keepVoice = (name: string) => { try { localStorage.setItem(KEPT, name); } catch { /* for now only */ } };

/** What can be said already, and how far that reaches. Sentences come in pairs when they are short. */
export function ready(text: string, from: number, done: boolean): { say: string[]; to: number } {
  const say: string[] = [];
  let to = from;
  const ends = /[.!?…]["”’)]*(?=\s)|\n+/g;
  ends.lastIndex = from;
  for (let m = ends.exec(text); m; m = ends.exec(text)) {
    const end = m.index + m[0].length;
    if (/(^|\s)\d{1,2}\.$/.test(text.slice(to, end))) continue; // "1." of a list
    if (end - to < 45 && say.length) { say[say.length - 1] += ` ${text.slice(to, end).trim()}`; to = end; continue; }
    if (text.slice(to, end).trim()) say.push(text.slice(to, end).trim());
    to = end;
  }
  if (done && text.slice(to).trim()) { say.push(text.slice(to).trim()); to = text.length; }
  return { say: say.map(spoken).filter(Boolean), to };
}
/** As a person would say it. */
export const spoken = (t: string) => t.replace(/^\s*(\d{1,2})\.\s+/gm, "$1: ").replace(/[•·]/g, ",").replace(/\b(\d+)m\b/g, "$1 minute").replace(/\b(\d+)h\b/g, "$1 hour").replace(/\bRSI\b/g, "R S I").replace(/\bMACD\b/g, "mack dee").replace(/\bVWAP\b/g, "V wap").replace(/\s+/g, " ").trim();

export type Mouth = {
  /** From a click: browsers let no page make a sound before one. */
  wake: () => void;
  begin: (natural: boolean) => void;
  /** All of the answer so far. Said twice, it is spoken once. */
  hear: (text: string, done: boolean) => void;
  hush: () => void;
};

export function createMouth(onTalk: (talking: boolean) => void): Mouth {
  let turn = 0, at = 0, over = true, natural = false, busy = false;
  let line: { text: string; sound?: Promise<AudioBuffer | null> }[] = [];
  let ctx: AudioContext | null = null, playing: AudioBufferSourceNode | null = null, fetching = new AbortController();

  const soundOf = async (text: string): Promise<AudioBuffer | null> => {
    try {
      const r = await fetch("/api/guide/voice", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }), signal: fetching.signal });
      return r.ok && ctx ? await ctx.decodeAudioData(await r.arrayBuffer()) : null;
    } catch { return null; }
  };
  const play = (b: AudioBuffer) => new Promise<void>((done) => {
    const s = ctx!.createBufferSource();
    s.buffer = b; s.connect(ctx!.destination); s.onended = () => done(); playing = s; s.start();
  });
  const browser = (text: string) => new Promise<void>((done) => {
    const all = voicesNow(), voice = all.find((v) => v.name === keptVoice()) ?? all[0] ?? null, began = Date.now();
    let started = false, silent = 0, ended = false;
    const end = () => { if (ended) return; ended = true; clearInterval(look); done(); };
    // Chrome often forgets to say that it has finished: look for ourselves.
    const look = setInterval(() => {
      silent = isSpeaking() ? 0 : silent + 1;
      if ((started && silent > 1) || (!started && Date.now() - began > 7_000) || Date.now() - began > 6_000 + text.length * 130) end();
    }, 150);
    speak(text, { voice, spare: all.find((v) => v.localService) ?? null, rate: 1, onStart: () => { started = true; }, onEnd: end });
  });

  const run = async () => {
    if (busy) return;
    busy = true;
    const mine = turn;
    while (mine === turn && line.length) {
      const next = line.shift()!;
      onTalk(true);
      if (natural && line[0]) line[0].sound ??= soundOf(line[0].text);
      const b = natural ? await (next.sound ?? soundOf(next.text)) : null;
      if (mine !== turn) return;
      if (b) await play(b);
      else { natural = false; await browser(next.text); } // it doesn't answer: the browser reads the rest
    }
    if (mine !== turn) return;
    busy = false;
    if (over) onTalk(false);
  };
  return {
    wake() {
      if (typeof AudioContext !== "undefined") { ctx ??= new AudioContext(); void ctx.resume().catch(() => {}); }
      void loadVoices();
    },
    begin(wants) { at = 0; over = false; natural = wants && !!ctx; },
    hear(text, done) {
      const got = ready(text, at, done);
      at = got.to; over = done;
      line.push(...got.say.map((t) => ({ text: t })));
      if (natural && line[0]) line[0].sound ??= soundOf(line[0].text);
      if (line.length) void run(); else if (done && !busy) onTalk(false);
    },
    hush() {
      turn++; line = []; busy = false; over = true;
      fetching.abort(); fetching = new AbortController();
      try { playing?.stop(); } catch { /* it had ended */ }
      playing = null; cancelSpeech(); onTalk(false);
    },
  };
}

/** The microphone hears the loudspeaker: is this just what the guide said? */
export function isEcho(heard: string, said: string): boolean {
  const n = (x: string) => x.toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim(), u = n(heard), a = n(said);
  if (!u || !a) return false;
  if (u.length >= 15 && a.includes(u)) return true;
  const words = u.split(" "), all = new Set(a.split(" "));
  return words.length >= 6 && words.filter((w) => all.has(w)).length / words.length >= 0.85;
}
