// The one file that reads ANTHROPIC_API_KEY.
//
// The key is only ever in the server's environment. It isn't in the code, in the
// Mac app, in an answer or in a log, and no page can ask for it: this file is
// imported by routes under app/api and nothing else (__tests__/ai-access.test.ts
// holds that). Nobody calls Claude without a Pass from lib/ai/access.ts, and the
// Pass is settled here, so a request can't be made and forgotten.
//
//   ANTHROPIC_API_KEY    the key
//   AI_MODEL             what answers      (default claude-opus-5-6)
//   AI_MODEL_SMALL       what suggests while you type (default claude-haiku-5-5)

import Anthropic from "@anthropic-ai/sdk";
import type { Pass } from "./access";

export type Ask = {
  system: string;
  messages: { role: "user" | "assistant"; content: string }[];
  size: "large" | "small";
  /** Room for the answer, and for what the large model thinks before it. */
  maxTokens: number;
  effort?: "low" | "medium" | "high";
  /** The instructions are the same for everybody: Claude keeps them for a few minutes, and reading them again costs a small part. */
  keep?: boolean;
};

export class ClaudeError extends Error {
  constructor(readonly why: "refused" | "busy" | "failed", readonly status?: number) {
    super(status ? `claude ${why} (${status})` : `claude ${why}`);
  }
}

export const claudeReady = (env: NodeJS.ProcessEnv = process.env) => !!env.ANTHROPIC_API_KEY?.trim();

export const claudeModel = (size: Ask["size"], env: NodeJS.ProcessEnv = process.env) =>
  size === "small" ? env.AI_MODEL_SMALL || "claude-haiku-5-5" : env.AI_MODEL || "claude-opus-5-6";

/** Dollars for a million tokens, in and out, which is millionths of a dollar for one. */
const PRICES: [string, number, number][] = [
  ["claude-opus-5-", 5, 25], // 5.6 and 5.5 cost 4 and 20, 5 costs 5 and 25. The dearer one, so that it is never too little.
  ["claude-opus-4-", 5, 25],
  ["claude-sonnet-5", 2, 10],
  ["claude-sonnet-4-", 3, 15],
  ["claude-haiku-5-5", 0.5, 2.5], // what it costs with a long prompt
  ["claude-haiku-4-5", 1, 5],
];
const priceOf = (model: string): [number, number] => {
  if (model === "claude-opus-5-6" || model === "claude-opus-5-5") return [4, 20];
  const row = PRICES.find(([name]) => model.startsWith(name));
  return row ? [row[1], row[2]] : [10, 50];
};

/** The most one request can cost: two bytes a token is far more tokens than words or code make. */
export function mostFor(ask: Ask, model = claudeModel(ask.size)): number {
  const [into, out] = priceOf(model);
  const bytes = Buffer.byteLength(ask.system) + ask.messages.reduce((n, m) => n + Buffer.byteLength(m.content), 0);
  return Math.ceil((bytes / 2) * into + ask.maxTokens * out);
}

type Used = {
  input_tokens?: number | null; output_tokens?: number | null;
  cache_creation_input_tokens?: number | null; cache_read_input_tokens?: number | null;
};
const costOf = (model: string, u: Used) => {
  const [into, out] = priceOf(model);
  return ((u.input_tokens ?? 0) + 1.25 * (u.cache_creation_input_tokens ?? 0) + 0.1 * (u.cache_read_input_tokens ?? 0)) * into + (u.output_tokens ?? 0) * out;
};

let held: { key: string; client: Anthropic } | null = null;
function client(): Anthropic {
  const key = process.env.ANTHROPIC_API_KEY?.trim();
  if (!key) throw new ClaudeError("failed");
  if (held?.key !== key) held = { key, client: new Anthropic({ apiKey: key, authToken: null, maxRetries: 1, timeout: 110_000, logLevel: "off" }) };
  return held!.client;
}

/** The answer, piece by piece. Settles the pass however it ends. */
export async function* askClaude(ask: Ask, pass: Pass, signal: AbortSignal): AsyncGenerator<string> {
  const model = claudeModel(ask.size), [, out] = priceOf(model);
  let begun: number | null = null, final: number | null = null, letters = 0;
  try {
    const stream = client().beta.messages.stream({
      model,
      max_tokens: ask.maxTokens,
      system: ask.keep ? [{ type: "text" as const, text: ask.system, cache_control: { type: "ephemeral" as const } }] : ask.system,
      messages: ask.messages,
      output_config: { effort: ask.effort ?? "medium" },
      ...(model.startsWith("claude-haiku")
        // A few words of code, wanted at once.
        ? { thinking: { type: "disabled" as const } }
        // If a safety check declines a harmless question, another Claude model answers it in the same call.
        : { betas: ["server-side-fallback-2026-07-01" as const], fallbacks: "default" as const }),
    }, { signal });
    for await (const e of stream) {
      if (e.type === "message_start") begun = costOf(model, { ...e.message.usage, output_tokens: 0 });
      else if (e.type === "content_block_delta" && e.delta.type === "text_delta") {
        letters += e.delta.text.length;
        yield e.delta.text;
      }
    }
    const said = await stream.finalMessage();
    const legs = (said.usage.iterations ?? []).filter((i) => "model" in i);
    final = legs.length ? legs.reduce((n, i) => n + costOf(i.model ?? said.model, i), 0) : costOf(said.model, said.usage);
    if (said.stop_reason === "refusal") throw new ClaudeError("refused");
  } catch (e) {
    if (e instanceof ClaudeError) throw e;
    if (signal.aborted) {
      if ((signal.reason as Error | undefined)?.name === "TimeoutError") throw new ClaudeError("busy");
      return;
    }
    // Only the kind and the number of the failure go on. What it says could quote the request.
    if (e instanceof Anthropic.RateLimitError) throw new ClaudeError("busy", 429);
    if (e instanceof Anthropic.APIError) throw new ClaudeError(e.status === 529 ? "busy" : "failed", e.status);
    throw new ClaudeError("failed");
  } finally {
    // Broken off in the middle, nobody says how much it had thought. This counts four times what was read,
    // and at least a thousand tokens.
    const cost = final ?? (begun === null ? 0 : begun + Math.min(ask.maxTokens, Math.max(1_000, letters)) * out);
    // The question is only given back when Claude never took it. Whoever breaks it off has still asked.
    await pass.settle(cost, begun === null && !signal.aborted);
  }
}

/** The whole answer at once. */
export async function askClaudeWhole(ask: Ask, pass: Pass, signal: AbortSignal): Promise<string> {
  let text = "";
  for await (const t of askClaude(ask, pass, signal)) text += t;
  return signal.aborted ? "" : text.trim();
}
