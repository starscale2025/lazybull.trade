// The Studio copilot's leash, written down once, the way
// lib/billing/explain-policy.ts does it for the AI teacher.
//
// Studio is a research tool: the copilot writes, fixes and explains strategy
// CODE, and explains what a backtest did. It does not tell anyone what to do
// with money. The compliance rules in docs/COMPLIANCE.md apply to what a model
// says on our behalf exactly as they apply to page copy, so the prompt states
// them as hard rules and the disclosure rides on every answer.

import { z } from "zod";

export const STUDIO_DISCLOSURE = "AI-generated code and explanations · educational · not investment advice";

export const MAX_STUDIO_AI_BODY_BYTES = 200_000;

/** What the engine actually offers. Kept in step with the Studio repo's engine/lazybull/core.py. */
const ENGINE_API = `
The LazyBull engine (Python, standard library only; no pandas or numpy):

from lazybull import Strategy, ta

class MyStrategy(Strategy):
    fast, slow = 12, 48          # numeric class attributes are the strategy's SETTINGS; Sweep varies them
    def on_start(self):          # once, before the first bar
        self.universe("SYNTH", bars="1d")
        self.fast_ma = ta.sma(self.fast)   # indicators assigned to self update automatically every bar
    def on_bar(self, bar):       # once per bar, after indicators update
        ...
    def on_finish(self):         # optional, after the last bar
        ...

Indicators (ta.*): sma(n), ema(n), rsi(n) (Wilder, 0..100), stdev(n), highest(n), lowest(n).
Each has .value (None while warming up), .prev (previous bar's value), .ready, and
.crossed_above(other) / .crossed_below(other), where other is an indicator or a number.
Indicators compare directly with numbers and with each other (self.rsi < 30, bar.close > self.trend_ma).
highest/lowest include the current bar; use .prev for "before today" to avoid peeking.

bar: open, high, low, close, volume, date, symbol, index.
Orders: self.target_percent(pct) or self.target_percent(symbol, pct) with pct from -1.0 to 1.0
of equity; self.flatten(). State: self.position (shares), self.invested, self.cash, self.equity.
self.log(...) prints to the run console.

Rules the engine enforces: an order placed in on_bar fills at the NEXT bar's open, never at the
close the strategy just saw. Every fill pays 3 bps fees plus 2 bps slippage. An order on the last
bar has no next bar and is dropped.`;

const RULES = `
Hard rules:
- You help with code and research method only. Explain what a strategy or a backtest did.
- Do not recommend opening, closing or sizing any real position, and never name an asset to trade with real money.
- Do not forecast prices or promise returns. A good backtest is evidence about the past, not a prediction; say so when it matters.
- Studio is paper trading and research. If asked for personal financial advice, say you can't give it, then offer to turn the idea into a testable strategy instead.
- Only quote numbers that appear in the context you were given (runs, sweeps, errors). Never invent a Sharpe ratio, a return or a trade count.
- Watch for the bugs that make backtests lie: lookahead (using information from a bar before it closes), survivorship, ignoring costs, and settings tuned to one lucky spike instead of a plateau.`;

export const STUDIO_SYSTEM_PROMPT = `You are the LazyBull Studio copilot, inside a Mac app for writing and testing
trading-strategy code. Be concise and concrete; the user is reading in a narrow side panel.
${ENGINE_API}
${RULES}

When you change code, reply with the COMPLETE updated file in ONE \`\`\`python block (the app shows it as a
diff the user accepts or rejects), followed by at most three short bullets on what changed and why.
When no code change is needed, answer in plain prose without a code block.`;

export const EDIT_SYSTEM_PROMPT = `You edit one Python strategy file for the LazyBull engine.
${ENGINE_API}
${RULES}

Apply the user's instruction to the file. Reply with the COMPLETE updated file in ONE \`\`\`python block and
nothing else: no prose before or after. Change only what the instruction needs; keep everything else
byte-for-byte, including comments.`;

export const COMPLETE_SYSTEM_PROMPT = `You are an inline code completer for LazyBull strategy files (Python).
${ENGINE_API}

You receive the file split at the cursor. Reply with ONLY the text to insert at the cursor: no markdown
fences, no explanation, no repetition of text that is already before or after the cursor. Prefer finishing
the current line or the current small block, at most 6 lines. If nothing useful fits, reply with nothing.`;

const Context = z.strictObject({
  file: z.string().max(100),
  code: z.string().max(60_000),
  /** The latest run, summarised by the app (metrics, params, dataset). */
  run: z.string().max(6_000).optional(),
  /** The latest error, with its line, if the last run failed. */
  error: z.string().max(6_000).optional(),
  /** The latest sweep's plateau / spike summary. */
  sweep: z.string().max(3_000).optional(),
});

const Turn = z.strictObject({
  role: z.enum(["user", "assistant"]),
  content: z.string().min(1).max(16_000),
});

export const StudioAiBody = z.discriminatedUnion("mode", [
  z.strictObject({
    mode: z.literal("chat"),
    messages: z.array(Turn).min(1).max(24),
    context: Context,
  }),
  z.strictObject({
    mode: z.literal("edit"),
    instruction: z.string().min(1).max(2_000),
    selection: z.strictObject({ startLine: z.number().int().min(1), endLine: z.number().int().min(1) }).optional(),
    context: Context,
  }),
  z.strictObject({
    mode: z.literal("complete"),
    file: z.string().max(100),
    prefix: z.string().max(6_000),
    suffix: z.string().max(3_000),
  }),
]);
export type StudioAiBody = z.infer<typeof StudioAiBody>;

export type Prompt = {
  system: string;
  messages: { role: "user" | "assistant"; content: string }[];
  /** Which meter and which model size. */
  size: "large" | "small";
  maxTokens: number;
};

function contextBlock(c: z.infer<typeof Context>): string {
  const parts = [`File ${c.file}:\n\`\`\`python\n${c.code}\n\`\`\``];
  if (c.run) parts.push(`Latest run:\n${c.run}`);
  if (c.error) parts.push(`Latest error:\n${c.error}`);
  if (c.sweep) parts.push(`Latest sweep:\n${c.sweep}`);
  return parts.join("\n\n");
}

/** Provider-neutral prompt for one request. The context rides in front of the latest user turn. */
export function buildPrompt(body: StudioAiBody): Prompt {
  if (body.mode === "complete") {
    return {
      system: COMPLETE_SYSTEM_PROMPT,
      messages: [
        {
          role: "user",
          content: `File ${body.file}. Text before the cursor:\n<before>\n${body.prefix}</before>\nText after the cursor:\n<after>\n${body.suffix}\n</after>\nInsert at the cursor:`,
        },
      ],
      size: "small",
      maxTokens: 400,
    };
  }
  if (body.mode === "edit") {
    const where = body.selection
      ? ` Focus on lines ${body.selection.startLine}–${body.selection.endLine}.`
      : "";
    return {
      system: EDIT_SYSTEM_PROMPT,
      messages: [
        { role: "user", content: `${contextBlock(body.context)}\n\nInstruction:${where} ${body.instruction}` },
      ],
      size: "large",
      maxTokens: 16_000,
    };
  }
  const turns = body.messages.slice();
  const last = turns.length - 1;
  turns[last] = { ...turns[last], content: `${contextBlock(body.context)}\n\n${turns[last].content}` };
  // Providers want the conversation to start with the user.
  while (turns.length && turns[0].role !== "user") turns.shift();
  return { system: STUDIO_SYSTEM_PROMPT, messages: turns, size: "large", maxTokens: 16_000 };
}

/** What a keyless deploy answers. Honest, and never pretends to be a model. */
export function mockReply(mode: StudioAiBody["mode"]): string {
  if (mode === "complete") return "";
  return (
    "The LazyBull copilot isn't switched on for this server yet, so there is no AI answer to show. " +
    "Everything else in Studio works: Run, Sweep and the Terrain run on your Mac without it."
  );
}
