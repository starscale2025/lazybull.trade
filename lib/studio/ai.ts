// The Studio model gateway. The app never holds a model key: it talks to
// /api/studio/ai with its device token, and this file talks to whichever
// provider the server is configured for. Switching providers is an env change,
// not an app release (the deck's "our own gateway" promise).
//
//   STUDIO_AI_PROVIDER   anthropic | openai | mock   (default: the first one with a key, else mock)
//   ANTHROPIC_API_KEY    + optional ANTHROPIC_BASE_URL
//   OPENAI_API_KEY       + optional OPENAI_BASE_URL  (the key /api/explain already uses)
//   STUDIO_AI_MODEL_LARGE / STUDIO_AI_MODEL_SMALL     override the defaults below
//
// Both adapters use plain fetch + server-sent events, so no SDK joins the
// bundle, and both yield the same thing: text deltas, in order.

import type { Prompt } from "./ai-policy";

export type Provider = "anthropic" | "openai" | "mock";

export function activeProvider(env: NodeJS.ProcessEnv = process.env): Provider {
  const pick = env.STUDIO_AI_PROVIDER;
  if (pick === "mock") return "mock";
  if (pick === "anthropic") return env.ANTHROPIC_API_KEY ? "anthropic" : "mock";
  if (pick === "openai") return env.OPENAI_API_KEY ? "openai" : "mock";
  if (env.ANTHROPIC_API_KEY) return "anthropic";
  if (env.OPENAI_API_KEY) return "openai";
  return "mock";
}

const DEFAULT_MODELS: Record<Exclude<Provider, "mock">, Record<Prompt["size"], string>> = {
  // Sonnet for answers and edits; Haiku for ghost text, where latency is the product.
  anthropic: { large: "claude-sonnet-5-5", small: "claude-haiku-5-5" },
  // What /api/explain already runs on, so an OpenAI-only deploy needs nothing new.
  openai: { large: "gpt-4o-mini", small: "gpt-4o-mini" },
};

export function modelFor(provider: Exclude<Provider, "mock">, size: Prompt["size"], env: NodeJS.ProcessEnv = process.env) {
  const override = size === "large" ? env.STUDIO_AI_MODEL_LARGE : env.STUDIO_AI_MODEL_SMALL;
  return override || DEFAULT_MODELS[provider][size];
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

/** Text deltas from an Anthropic Messages stream. Thinking and other block types are skipped. */
export async function* anthropicText(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  for await (const { data } of parseSse(body)) {
    let msg: { type?: string; delta?: { type?: string; text?: string }; error?: { message?: string } };
    try {
      msg = JSON.parse(data);
    } catch {
      continue;
    }
    if (msg.type === "content_block_delta" && msg.delta?.type === "text_delta" && msg.delta.text) yield msg.delta.text;
    else if (msg.type === "error") throw new UpstreamError(msg.error?.message ?? "upstream error");
    else if (msg.type === "message_stop") return;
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

export async function* streamModel(
  p: Prompt,
  signal: AbortSignal,
  env: NodeJS.ProcessEnv = process.env,
): AsyncGenerator<string> {
  const provider = activeProvider(env);
  if (provider === "mock") throw new UpstreamError("no provider configured");
  const model = modelFor(provider, p.size, env);

  if (provider === "anthropic") {
    const base = env.ANTHROPIC_BASE_URL || "https://api.anthropic.com";
    const r = await fetch(`${base}/v1/messages`, {
      method: "POST",
      signal,
      headers: {
        "content-type": "application/json",
        "x-api-key": env.ANTHROPIC_API_KEY!,
        "anthropic-version": "2026-10-21",
      },
      body: JSON.stringify({ model, max_tokens: p.maxTokens, system: p.system, messages: p.messages, stream: true }),
    });
    if (!r.ok || !r.body) throw new UpstreamError(`anthropic ${r.status}`, r.status);
    yield* anthropicText(r.body);
    return;
  }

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
