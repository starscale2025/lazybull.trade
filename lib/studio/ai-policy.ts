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

/** The strategy language, word for word as the app itself tells it to a model (LANGUAGE in its src/ai/prompt.ts). */
export const ENGINE_API = `
The LazyBull engine: Python 3 and its standard library. No pandas, no numpy, no files, no network.

from lazybull import Strategy, ta

class BuyTheDip(Strategy):
    """Buys a sharp fall and sells after a few days."""
    dip, days = 3, 10                # numbers on the class are its SETTINGS: people drag them, and the app sweeps them

    def on_start(self):              # once, before the first day
        self.yesterday = None
        self.average = ta.sma(200)   # an indicator kept on self is updated by itself, once a day

    def on_bar(self, bar):           # once a day, after its close
        fell = self.yesterday and 100 * (1 - bar.close / self.yesterday)
        if not self.invested and fell and fell >= self.dip and bar.close > self.average:
            self.target_percent(1.0)
        elif self.held >= self.days:
            self.flatten()
        self.yesterday = bar.close

One bar is one day. A strategy trades one market, the one picked in the app, so the code never names a market.

bar: open, high, low, close, volume, symbol, date ("2024-05-31"), index (0 on the first day).
The date is text. For weekdays and months: from datetime import date, then date.fromisoformat(bar.date).weekday() is 0 on a
Monday. To hold from Monday's open on, order on Friday; on a day off there is no bar.
Indicators, made in on_start: ta.sma(n), ta.ema(n), ta.rsi(n) from 0 to 100, ta.stdev(n), ta.highest(n), ta.lowest(n),
ta.vol(n) (how much the price swings, in percent a year; a calm index fund is near 20). All but vol take source="open",
"high", "low", "close" or "volume". Each has .value (None until it has seen enough days), .prev (the day before's value),
.ready, .crossed_above(x) and .crossed_below(x), where x is an indicator or a number.
They compare directly, and a comparison is False while a side is warming up: self.rsi < 30, bar.close > self.average.
They don't add or multiply. For arithmetic use .value, and only once .ready is True.
highest and lowest count today in. For a new high, compare with .prev, after checking that it isn't None.
Orders: self.target_percent(x) holds the share x of the account, from -1.0 (all of it short) to 1.0 (all of it in).
self.flatten() closes the position.
The open trade: self.invested, self.position (shares), self.gain (percent it is up; -8 is 8% down), self.drop (percent the
price is off its best close since the entry), self.held (days in it), self.rest (days since the last trade ended; endless
before the first). Also self.equity and self.cash. These are read, never set.
Anything else, such as earlier closes or a streak of red days, is kept on self: set it up in on_start, update it in on_bar.
A Monte Carlo rule doesn't buy at random. It deals the moves of the last weeks out again into many pretend futures, with
self.dice.choices(moves, k=10), and acts on how many of them end higher. Make self.dice = random.Random(7) in on_start: the
fixed 7 makes every test repeatable. Roll at most about 300 times a day, such as 30 futures of 10 days: the app puts a
strategy through thousands of tests, and one that needs more than 5 seconds is stopped.
self.log(...) prints a line for the user.

An order placed in on_bar fills at the NEXT day's open, never at the close the strategy has just seen. Every fill costs
3 bps in fees and 2 bps in slippage. An order on the last day has no next day and is dropped.`;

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
  /** The market picked in the app, and the lines selected in the editor. */
  market: z.string().max(200).optional(),
  lines: z.strictObject({ from: z.number().int().min(1), to: z.number().int().min(1) }).optional(),
});

const Turn = z.strictObject({
  role: z.enum(["user", "assistant"]),
  content: z.string().min(1).max(24_000),
});

export const StudioAiBody = z.discriminatedUnion("mode", [
  z.strictObject({
    mode: z.literal("chat"),
    messages: z.array(Turn).min(1).max(24),
    context: Context,
  }),
  z.strictObject({
    mode: z.literal("edit"),
    instruction: z.string().min(1).max(8_000),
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
  if (c.market) parts.push(`The market picked in the app: ${c.market}`);
  if (c.lines) parts.push(`Selected in the editor: lines ${c.lines.from} to ${c.lines.to}.`);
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
