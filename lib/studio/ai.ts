// Which AI answers LazyBull Studio. The app never holds a key: it talks to
// /api/studio/ai with its device token, and the server decides who answers.
// Switching is an env change, not an app release.
//
//   ANTHROPIC_API_KEY    Claude, for invited people (lib/ai/access.ts, lib/ai/claude.ts)
//   OPENAI_API_KEY       + optional OPENAI_BASE_URL, only where there is no Anthropic key
//   STUDIO_AI_PROVIDER   anthropic | openai | mock   to choose by hand
//
// The OpenAI adapter below uses plain fetch + server-sent events.

import { claudeModel, claudeReady } from "@/lib/ai/claude";
import type { Prompt } from "./ai-policy";

export type Provider = "anthropic" | "openai" | "mock";

export function activeProvider(env: NodeJS.ProcessEnv = process.env): Provider {
  const pick = env.STUDIO_AI_PROVIDER;
  if (pick === "mock") return "mock";
  if (pick === "anthropic") return claudeReady(env) ? "anthropic" : "mock";
  if (pick === "openai") return env.OPENAI_API_KEY ? "openai" : "mock";
  if (claudeReady(env)) return "anthropic";
  if (env.OPENAI_API_KEY) return "openai";
  return "mock";
}

export function modelFor(provider: Exclude<Provider, "mock">, size: Prompt["size"], env: NodeJS.ProcessEnv = process.env) {
  if (provider === "anthropic") return claudeModel(size, env);
  // What /api/explain already runs on, so an OpenAI-only deploy needs nothing new.
  return (size === "large" ? env.STUDIO_AI_MODEL_LARGE : env.STUDIO_AI_MODEL_SMALL) || "gpt-4o-mini";
}

export class UpstreamError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

/** Split a server-sent-events body into { event, data } records. */
export async function* parseSse(body: ReadableStream<Uint8Array>): AsyncGenerator<{ event: string | null; data: string }> {
  const reader = body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  const flush = function* (block: string) {
    let event: string | null = null;
    const data: string[] = [];
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
    }
    if (data.length) yield { event, data: data.join("\n") };
  };
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let m: RegExpExecArray | null;
      while ((m = /\r?\n\r?\n/.exec(buf))) {
        const block = buf.slice(0, m.index);
        buf = buf.slice(m.index + m[0].length);
        yield* flush(block);
      }
    }
    buf += dec.decode();
    if (buf.trim()) yield* flush(buf);
  } finally {
    reader.releaseLock();
  }
}

/** Text deltas from an OpenAI Chat Completions stream. */
export async function* openaiText(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  for await (const { data } of parseSse(body)) {
    if (data === "[DONE]") return;
    let msg: { choices?: { delta?: { content?: string | null } }[]; error?: { message?: string } };
    try {
      msg = JSON.parse(data);
    } catch {
      continue;
    }
    if (msg.error) throw new UpstreamError(msg.error.message ?? "upstream error");
    const t = msg.choices?.[0]?.delta?.content;
    if (t) yield t;
  }
}

/** The OpenAI way. Claude is asked through askClaude(), with a pass. */
export async function* streamModel(
  p: Prompt,
  signal: AbortSignal,
  env: NodeJS.ProcessEnv = process.env,
): AsyncGenerator<string> {
  const provider = activeProvider(env);
  if (provider !== "openai") throw new UpstreamError("no provider configured");
  const model = modelFor(provider, p.size, env);

  const base = env.OPENAI_BASE_URL || "https://api.openai.com";
  const r = await fetch(`${base}/v1/chat/completions`, {
    method: "POST",
    signal,
    headers: { "content-type": "application/json", authorization: `Bearer ${env.OPENAI_API_KEY!}` },
    body: JSON.stringify({
      model,
      stream: true,
      max_tokens: Math.min(p.maxTokens, 8_000),
      messages: [{ role: "system", content: p.system }, ...p.messages],
    }),
  });
  if (!r.ok || !r.body) throw new UpstreamError(`openai ${r.status}`, r.status);
  yield* openaiText(r.body);
}
