// How the co-pilot on /pro picks its voice, and what happens when an online
// voice doesn't come: the computer's own voice says it instead.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ONLINE_VOICE_MS, cancelSpeech, pickVoice, speak } from "@/lib/pro/voice/webspeech";
import { PERSONAS } from "@/lib/pro/voice/personality";

type V = { name: string; lang: string; localService: boolean };
type U = { text: string; voice?: V; onstart?: () => void; onend?: () => void; onerror?: (e: { error: string }) => void };
const mac: V[] = [{ name: "Daniel", lang: "en-GB", localService: true }, { name: "Samantha", lang: "en-US", localService: true }];
const google: V[] = ["Google US English", "Google UK English Female", "Google UK English Male"].map((name) => ({ name, lang: "en-GB", localService: false }));
let voices: V[], said: U[];

beforeEach(() => {
  vi.useFakeTimers();
  voices = [...mac, ...google]; said = [];
  const synth = { getVoices: () => voices, speak: (u: U) => said.push(u), cancel: () => said.at(-1)?.onerror?.({ error: "canceled" }) };
  vi.stubGlobal("window", { speechSynthesis: synth });
  vi.stubGlobal("SpeechSynthesisUtterance", class { constructor(public text: string) {} });
});
afterEach(() => { cancelSpeech(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const asVoice = (v: V) => v as unknown as SpeechSynthesisVoice;

describe("which voice", () => {
  it("every persona gets its own Google voice in Chrome", () => {
    const got = Object.values(PERSONAS).map((p) => pickVoice(p.ttsHints)?.name);
    expect(got).toEqual(["Google UK English Male", "Google UK English Female", "Google US English"]);
  });
  it("and one of the computer's where there are none, or when only those are wanted", () => {
    expect(pickVoice(PERSONAS["desk-veteran"].ttsHints, true)?.name).toBe("Daniel");
    voices = mac;
    expect(pickVoice(PERSONAS["desk-veteran"].ttsHints)?.name).toBe("Daniel");
  });
});

describe("an online voice that doesn't come", () => {
  const start = () => {
    const onStart = vi.fn(), onEnd = vi.fn();
    speak("Apple is up.", { voice: asVoice(google[2]), spare: asVoice(mac[0]), onStart, onEnd });
    return { onStart, onEnd };
  };
  it("too slow: the spare says it, once, and the end is told once", () => {
    const { onStart, onEnd } = start();
    vi.advanceTimersByTime(ONLINE_VOICE_MS);
    expect(said.map((u) => u.voice?.name)).toEqual(["Google UK English Male", "Daniel"]);
    said[0].onstart?.(); // it comes after all: ignored
    expect(onStart).not.toHaveBeenCalled();
    said[1].onstart?.(); said[1].onend?.();
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });
  it("no connection: the spare at once", () => {
    start();
    said[0].onerror?.({ error: "network" });
    expect(said.map((u) => u.voice?.name)).toEqual(["Google UK English Male", "Daniel"]);
  });
  it("in time: nothing is said twice", () => {
    const { onEnd } = start();
    said[0].onstart?.();
    vi.advanceTimersByTime(ONLINE_VOICE_MS * 3);
    expect(said).toHaveLength(1);
    said[0].onend?.();
    expect(onEnd).toHaveBeenCalledTimes(1);
  });
  it("ended by the person: nobody speaks afterwards", () => {
    start(); cancelSpeech();
    vi.advanceTimersByTime(ONLINE_VOICE_MS * 3);
    expect(said).toHaveLength(1);
  });
});
