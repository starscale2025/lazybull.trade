// POST /api/studio/ai: the only door from LazyBull Studio to a model.
//
// Order of checks, each before anything costs money:
//   device token → per-user/global minute limit → body size and shape → the model.
// With Claude: invited, under one's own number and under everybody's dollars for
// today (lib/ai/access.ts). With OpenAI: the plan's daily meter (lib/studio/limits.ts).
//
// The answer streams back as server-sent events in OUR format, whatever the
// provider: `data: {"t":"…"}` per text delta, then one
// `data: {"done":true,"source","disclosure","usage"}` (or `{"error":…}`).
// A keyless deploy answers through the same stream with source "mock", the
// fallback stance /api/explain takes: never a 500 for a missing key.

import { NextResponse } from "next/server";
import { logServerEvent } from "@/lib/db/events";
import { consumeDaily, refundDaily } from "@/lib/billing/usage";
import { PAYWALL_STATUS } from "@/lib/billing/gate";
import { underLimit } from "@/lib/rate-limit";
import { invalid, readJson, studioUser, unauth } from "@/lib/studio/account";
import { MAX_STUDIO_AI_BODY_BYTES, STUDIO_DISCLOSURE, StudioAiBody, buildPrompt, mockReply } from "@/lib/studio/ai-policy";
import { activeProvider, streamModel } from "@/lib/studio/ai";
import { SAY, STATUS, admit, type Pass } from "@/lib/ai/access";
import { ClaudeError, askClaude, mostFor, type Ask } from "@/lib/ai/claude";
import { meterKind, meterLimit, studioPaywall } from "@/lib/studio/limits";

export const dynamic = "force-dynamic";
// A full-file edit from the large model can take a while to stream.
export const maxDuration = 120;

export async function POST(req: Request) {
  const user = await studioUser(req);
  if (!user) return unauth();

  // Ghost text asks often, so the minute budget is generous per user and the
  // global cap is what bounds spend.
  if (!(await underLimit("studio-ai", user.id, 60, 1_500))) {
    return NextResponse.json({ ok: false, error: "too many requests" }, { status: 429 });
  }

  const read = await readJson(req, MAX_STUDIO_AI_BODY_BYTES);
  if (!read.ok) return read.res;
  const parsed = StudioAiBody.safeParse(read.body);
  if (!parsed.success) return invalid(parsed.error.issues);
  const body = parsed.data;

  const provider = activeProvider();
  const prompt = buildPrompt(body);
  const ask: Ask = { ...prompt, effort: body.mode === "complete" ? "low" : "medium" };
  const meter = body.mode === "complete" ? "complete" : "chat";
  let pass: Pass | null = null;
  let usage: { count: number; limit: number | null; resetsAt: number };
  if (provider === "anthropic") {
    const door = await admit(user, meter === "complete" ? "suggestion" : "question", mostFor(ask));
    if (!door.ok) {
      return NextResponse.json({ ok: false, error: `ai_${door.why}`, message: SAY[door.why], limit: door.limit, resetsAt: door.resetsAt }, { status: STATUS[door.why] });
    }
    pass = door;
    usage = door.usage;
  } else {
    const counted = await consumeDaily(meterKind(meter), `user:${user.id}`, meterLimit(user.plan, meter));
    if (!counted.allowed) return NextResponse.json(studioPaywall(user.plan, counted.limit), { status: PAYWALL_STATUS });
    usage = counted;
  }

  const upstream = new AbortController();
  const timeout = AbortSignal.timeout(body.mode === "complete" ? 15_000 : 110_000);
  const signal = AbortSignal.any([upstream.signal, timeout, req.signal]);
  const enc = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (o: unknown) => controller.enqueue(enc.encode(`data: ${JSON.stringify(o)}\n\n`));
      let source: string = provider;
      // A use counts only when the model actually answered. The keyless note,
      // an outage, an empty answer or a cancel before the first word is given back.
      let delivered = false;
      let refunded = false;
      const giveBack = async () => {
        // Claude's own count is kept by the pass. Whoever breaks a question off has still asked it.
        if (pass || delivered || refunded || req.signal.aborted) return;
        refunded = true;
        await refundDaily(meterKind(meter), `user:${user.id}`);
      };
      try {
        if (provider === "mock") {
          const text = mockReply(body.mode);
          if (text) send({ t: text });
        } else {
          for await (const t of pass ? askClaude(ask, pass, signal) : streamModel(prompt, signal)) {
            delivered = true;
            send({ t });
          }
        }
        await giveBack();
        const count = delivered || pass ? usage.count : Math.max(0, usage.count - 1);
        send({
          done: true,
          source,
          disclosure: STUDIO_DISCLOSURE,
          usage: { count, limit: usage.limit, resetsAt: usage.resetsAt },
        });
      } catch (e) {
        source = "error";
        await giveBack();
        if (!req.signal.aborted) {
          console.error("studio ai:", e instanceof Error ? e.message : "error");
          const refused = e instanceof ClaudeError && e.why === "refused";
          send({ error: refused ? "refused" : "server", message: refused ? "It won’t answer that one. Ask it in another way." : "The AI couldn’t answer just now. Try again in a moment." });
        }
      } finally {
        if (body.mode !== "complete") await logServerEvent("studio_ai", user.id, { mode: body.mode, source });
        try {
          controller.close();
        } catch {
          /* the client already went away */
        }
      }
    },
    cancel() {
      upstream.abort();
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store",
      "x-accel-buffering": "no",
    },
  });
}
