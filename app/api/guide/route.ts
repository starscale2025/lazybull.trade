import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { clientIp, underLimit } from "@/lib/rate-limit";
import { SAY, STATUS, admit, standing } from "@/lib/ai/access";
import { ClaudeError, askClaude, claudeReady, mostFor } from "@/lib/ai/claude";
import { guideAsk } from "@/lib/guide/ask";
import { voiceReady } from "@/lib/ai/voice";

// The guide on every page, when it is Claude that answers: only for people an
// admin has let in (lib/ai/access.ts). For everybody else the browser answers
// from lib/guide/site.ts and never comes here with their words: it asks GET first.
//
// WHAT LEAVES THIS SERVER (clause 04 of app/privacy/page.tsx): the name of the
// page, the last few turns of the talk, and on a chart what is on it (the stock,
// its numbers, indicators, alerts, watchlist, the last paper orders). Nothing
// says who is asking.

export const runtime = "nodejs";
export const maxDuration = 60;

const no = (error: string, why: string, status: number) => NextResponse.json({ error, why }, { status });

/** Does Claude answer this person? Asked before anything they typed is sent. Nothing is counted. */
export async function GET() {
  const session = await auth().catch(() => null);
  const ai = !!session?.user?.email && claudeReady() && (await standing(session.user)).ok;
  return NextResponse.json({ ai, voice: ai && voiceReady() }, { headers: { "cache-control": "no-store" } });
}

export async function POST(req: Request) {
  const session = await auth().catch(() => null);
  if (!session?.user?.email) return no(SAY.signed_out, "signed_out", 401);
  if (!claudeReady()) return no(SAY.off, "off", 503);
  if (!(await underLimit("guide", clientIp(req.headers), 24, 180))) return no("One moment, that was a lot at once.", "slow", 429);

  const raw = await req.text().catch(() => "");
  let body: { path?: unknown; messages?: unknown; chart?: unknown; found?: unknown } | null = null;
  try { body = raw.length <= 60_000 ? JSON.parse(raw) : null; } catch { /* answered below */ }
  const ask = guideAsk(body?.path, body?.messages, { chart: body?.chart, found: body?.found });
  if (!ask) return no("Ask that again, a little shorter.", "bad", 400);

  const pass = await admit(session.user, "question", mostFor(ask));
  if (!pass.ok) return no(SAY[pass.why], pass.why, STATUS[pass.why]);

  const gone = new AbortController(), enc = new TextEncoder();
  const signal = AbortSignal.any([gone.signal, req.signal, AbortSignal.timeout(55_000)]);
  const stream = new ReadableStream<Uint8Array>({
    async start(out) {
      const send = (o: unknown) => out.enqueue(enc.encode(`data: ${JSON.stringify(o)}\n\n`));
      try {
        for await (const t of askClaude(ask, pass, signal)) send({ t });
        send({ done: true });
      } catch (e) {
        console.error("guide:", e instanceof Error ? e.message : "error");
        if (!gone.signal.aborted && !req.signal.aborted)
          send({ error: e instanceof ClaudeError && e.why === "refused" ? "I can’t answer that one. Ask it in another way." : "I couldn’t answer just now. Try again in a moment." });
      } finally {
        try { out.close(); } catch { /* they already left */ }
      }
    },
    cancel() { gone.abort(); },
  });
  return new Response(stream, { headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" } });
}
