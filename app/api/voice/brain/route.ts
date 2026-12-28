import { NextResponse } from "next/server";
import { clientIp, underLimit } from "@/lib/rate-limit";
import { requireVoiceAuth } from "@/lib/voice-auth";
import { auth } from "@/lib/auth";
import { SAY, STATUS, admit } from "@/lib/ai/access";
import { ClaudeError, askClaudeWhole, claudeModel, claudeReady, mostFor } from "@/lib/ai/claude";
import { brainAsk } from "@/lib/pro/voice/brainAsk";

// The co-pilot on /pro. Claude answers, on the site's own key, for people an
// admin has let in (lib/ai/access.ts); they paste nothing. Nobody else gets an
// answer: there is no second provider behind it.
//
// WHAT LEAVES THIS SERVER (R-10; the user-facing disclosure is clause 04 of
// app/privacy/page.tsx — keep the two in sync). Only what brainAsk makes of the
// sent `messages`: the persona's instructions, the live market snapshot, the
// workspace state (symbol, indicators, alerts including the user's own notes,
// paper blotter, watchlist) and the last <=12 conversation turns, which on the
// voice path are the user's transcribed utterances. Nothing identifies the
// account: the session is checked here and never forwarded.

export const runtime = "nodejs";

// ── rate limit (per-IP + global, per minute) — see lib/rate-limit.ts ───────
// KV-backed (fleet-wide) when configured, per-instance in-memory otherwise.
const MAX_PER_IP = 20;
const MAX_GLOBAL = 120;

export async function POST(req: Request) {
  if (!claudeReady()) {
    return NextResponse.json(
      { error: "The co-pilot isn’t switched on yet." },
      { status: 500 },
    );
  }

  // Signed-in people only (R-02), before anything is read or sent.
  const denied = await requireVoiceAuth();
  if (denied) return denied;

  const ip = clientIp(req.headers);
  if (!(await underLimit("brain", ip, MAX_PER_IP, MAX_GLOBAL))) {
    return NextResponse.json({ error: "slow down a moment — too many voice turns" }, { status: 429 });
  }

  let messages: unknown;
  try {
    ({ messages } = await req.json());
  } catch {
    return NextResponse.json({ error: "bad json" }, { status: 400 });
  }
  // Bound the payload — the client only ever sends system + snapshot + <=12 history.
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > 30) {
    return NextResponse.json({ error: "messages must be an array of 1-30 items" }, { status: 400 });
  }
  const roleOk = (r: unknown) => r === "system" || r === "user" || r === "assistant";
  const wellFormed = messages.every(
    (m): m is { role: string; content: string } =>
      !!m && typeof m === "object" && roleOk((m as { role?: unknown }).role) && typeof (m as { content?: unknown }).content === "string",
  );
  if (!wellFormed) return NextResponse.json({ error: "each message needs a valid role and string content" }, { status: 400 });
  if (JSON.stringify(messages).length > 24_000) {
    return NextResponse.json({ error: "payload too large" }, { status: 413 });
  }

  const session = await auth().catch(() => null);
  if (!session?.user?.email) return NextResponse.json({ error: SAY.signed_out }, { status: 401 });
  // ONLY role+content go on (R-10): any other field a tampered client bolts on is dropped here.
  const ask = brainAsk((messages as { role: string; content: string }[]).map(({ role, content }) => ({ role, content })));
  if (!ask) return NextResponse.json({ error: "This page is older than the site. Reload it." }, { status: 400 });

  const pass = await admit(session.user, "question", mostFor(ask));
  if (!pass.ok) return NextResponse.json({ error: SAY[pass.why] }, { status: STATUS[pass.why] });
  try {
    const content = await askClaudeWhole(ask, pass, AbortSignal.any([AbortSignal.timeout(40_000), req.signal]));
    if (content) return NextResponse.json({ ok: true, content, model: claudeModel("large") });
    return NextResponse.json({ error: "No answer came back. Try again in a moment." }, { status: 502 });
  } catch (e) {
    console.error("voice brain:", e instanceof Error ? e.message : "error");
    const refused = e instanceof ClaudeError && e.why === "refused";
    return NextResponse.json({ error: refused ? "It won’t answer that one. Ask it in another way." : "The co-pilot couldn’t answer just now. Try again in a moment." }, { status: 502 });
  }
}
