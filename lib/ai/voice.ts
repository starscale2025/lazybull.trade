// The guide's natural voice. Claude has none, so this one comes from OpenAI and
// has a key of its own, which does nothing else on the site. Without the key the
// browser reads aloud (lib/guide/voice.ts) and nothing here is ever called.
//
//   VOICE_API_KEY    an OpenAI key, only for reading aloud
//   VOICE_NAME       which voice (default marin)
import type { Pass } from "./access";

export const voiceReady = (env: NodeJS.ProcessEnv = process.env) => !!env.VOICE_API_KEY?.trim();
export const MOST_SPOKEN = 700;
/** Millionths of a dollar. A minute costs about 1.5 cents and holds about 900 letters; this is a little above it. */
export const spokenCost = (text: string) => Math.ceil(text.length * 20) + 100;
const HOW = "Speak like a calm, friendly person explaining a chart to a friend. Warm, clear and unhurried, with natural pauses. Read prices the way people say them.";

/** The sound of one or two sentences. Null when there is none; settles the pass however it ends. */
export async function sayAloud(text: string, pass: Pass, signal: AbortSignal): Promise<ReadableStream<Uint8Array> | null> {
  let took = false;
  try {
    const r = await fetch("https://api.openai.com/v1/audio/speech", {
      method: "POST", signal,
      headers: { authorization: `Bearer ${process.env.VOICE_API_KEY!.trim()}`, "content-type": "application/json" },
      body: JSON.stringify({ model: "gpt-4o-mini-tts", voice: process.env.VOICE_NAME || "marin", input: text, instructions: HOW, response_format: "mp3" }),
    });
    took = r.ok;
    // Only the number: what a refusal says could quote the key's account.
    if (!r.ok) console.error("voice:", r.status);
    return r.ok ? r.body : null;
  } catch { return null; }
  finally { await pass.settle(took ? spokenCost(text) : 0, !took); }
}
