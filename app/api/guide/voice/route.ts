import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { clientIp, underLimit } from "@/lib/rate-limit";
import { SAY, STATUS, admit } from "@/lib/ai/access";
import { MOST_SPOKEN, sayAloud, spokenCost, voiceReady } from "@/lib/ai/voice";

// Reads one or two sentences of the guide's answer aloud, for people an admin
// has let in. What it costs counts toward the same daily limit as the answers.
// What leaves this server is the text to be read, and nothing about who listens.

export const runtime = "nodejs";
const no = (error: string, status: number) => NextResponse.json({ error }, { status });

export async function POST(req: Request) {
  const session = await auth().catch(() => null);
  if (!session?.user?.email) return no(SAY.signed_out, 401);
  if (!voiceReady()) return no("There is no voice here.", 503);
  if (!(await underLimit("guide-voice", clientIp(req.headers), 60, 400))) return no("One moment.", 429);
  const raw = await req.text().catch(() => "");
  let text: unknown = null;
  try { text = raw.length < 4_000 ? JSON.parse(raw)?.text : null; } catch { /* answered below */ }
  if (typeof text !== "string" || !text.trim() || text.length > MOST_SPOKEN) return no("Nothing to read.", 400);

  const pass = await admit(session.user, "suggestion", spokenCost(text));
  if (!pass.ok) return no(SAY[pass.why], STATUS[pass.why]);
  const sound = await sayAloud(text.trim(), pass, AbortSignal.any([req.signal, AbortSignal.timeout(20_000)]));
  return sound ? new Response(sound, { headers: { "content-type": "audio/mpeg", "cache-control": "no-store" } }) : no("The voice isn’t answering.", 502);
}
