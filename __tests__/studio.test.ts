// LazyBull Studio's server side: device sign-in, the strategy registry and
// the model gateway, against a REAL MongoDB (mongodb-memory-server) the way
// __tests__/practice-db.test.ts does it.
//
// What must hold, and why each one matters:
//   • a code works once, only with its own verifier, and only for 5 minutes:
//     the loopback redirect is the one place a code is ever visible;
//   • the database holds hashes, never a usable code or token;
//   • a revoked or unknown token is nobody;
//   • publishing bumps the version only when the code changed;
//   • both providers' streams parse to the same text, and the copilot's
//     prompt carries the compliance rules as hard rules.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import { MongoClient, ObjectId } from "mongodb";
import { createHash } from "node:crypto";
import {
  CODE_TTL_MS,
  ConnectParams,
  TOKEN_PREFIX,
  bearerToken,
  callbackUrl,
  exchangeCode,
  mintConnectCode,
  revokeToken,
  verifyToken,
} from "@/lib/studio/tokens";
import { studioUser } from "@/lib/studio/account";
import { StrategyInput, getStrategy, listStrategies, publishStrategy } from "@/lib/studio/strategies";
import { STUDIO_SYSTEM_PROMPT, EDIT_SYSTEM_PROMPT, StudioAiBody, buildPrompt, mockReply } from "@/lib/studio/ai-policy";
import { activeProvider, anthropicText, modelFor, openaiText, parseSse } from "@/lib/studio/ai";
import { STUDIO_AI_LIMITS, studioPaywall } from "@/lib/studio/limits";
import { consumeDaily, peekDaily, refundDaily } from "@/lib/billing/usage";

const ADA = "507f1f77bcf86cd799439011";
const b64url = (b: Buffer) => b.toString("base64url");
const VERIFIER = "v".repeat(20) + "erifier-0123456789-abcdefghij"; // 49 chars, RFC 7636 set
const CHALLENGE = b64url(createHash("sha256").update(VERIFIER).digest());
const PARAMS: ConnectParams = { port: 51234, state: "state_0123456789abcdef", challenge: CHALLENGE, device: "Ada’s MacBook" };

let mongod: MongoMemoryServer;
let client: MongoClient;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  process.env.MONGODB_URI = mongod.getUri();
  process.env.MONGODB_DB = "lbtest";
  client = new MongoClient(mongod.getUri());
  (globalThis as unknown as { _lbMongo?: Promise<MongoClient> })._lbMongo = client.connect();
  await client.db("lbtest").collection("users").insertOne({ _id: new ObjectId(ADA), name: "Ada Lovelace", email: "ada@example.com" });
}, 60_000);

afterAll(async () => {
  const g = globalThis as unknown as { _lbMongo?: Promise<MongoClient> };
  await g._lbMongo?.then((c) => c.close());
  delete g._lbMongo;
  await mongod?.stop();
});

const req = (token?: string) =>
  new Request("http://localhost/api/studio/me", { headers: token ? { authorization: `Bearer ${token}` } : {} });

describe("connect params", () => {
  it("accepts what Studio sends and rejects anything else", () => {
    expect(ConnectParams.safeParse({ ...PARAMS, port: "51234" }).success).toBe(true);
    expect(ConnectParams.safeParse({ ...PARAMS, port: 80 }).success).toBe(false);
    expect(ConnectParams.safeParse({ ...PARAMS, challenge: "short" }).success).toBe(false);
    expect(ConnectParams.safeParse({ ...PARAMS, state: "x" }).success).toBe(false);
    expect(ConnectParams.safeParse({ ...PARAMS, device: "<script>" }).success).toBe(false);
  });

  it("the redirect only ever goes to the loopback address", () => {
    const u = new URL(callbackUrl(PARAMS.port, { code: "c", state: PARAMS.state }));
    expect(u.origin).toBe("http://127.0.0.1:51234");
    expect(u.pathname).toBe("/callback");
    expect(u.searchParams.get("state")).toBe(PARAMS.state);
  });
});

describe("device sign-in", () => {
  it("code + right verifier → a token that is Ada; the code dies on first use", async () => {
    const code = await mintConnectCode(ADA, PARAMS);
    const issued = await exchangeCode(code, VERIFIER);
    expect(issued?.userId).toBe(ADA);
    expect(issued!.token.startsWith(TOKEN_PREFIX)).toBe(true);

    const user = await studioUser(req(issued!.token));
    expect(user).toMatchObject({ id: ADA, name: "Ada Lovelace", email: "ada@example.com", plan: "free" });

    expect(await exchangeCode(code, VERIFIER)).toBeNull(); // single use
  });

  it("a wrong verifier gets nothing and burns the code", async () => {
    const code = await mintConnectCode(ADA, PARAMS);
    expect(await exchangeCode(code, "w".repeat(43))).toBeNull();
    expect(await exchangeCode(code, VERIFIER)).toBeNull();
  });

  it("an expired code gets nothing", async () => {
    const t0 = Date.now();
    const code = await mintConnectCode(ADA, PARAMS, t0);
    expect(await exchangeCode(code, VERIFIER, t0 + CODE_TTL_MS + 1)).toBeNull();
  });

  it("the database never holds a usable code or token", async () => {
    const code = await mintConnectCode(ADA, PARAMS);
    const issued = (await exchangeCode(code, VERIFIER))!;
    const dump = JSON.stringify([
      await client.db("lbtest").collection("studio_codes").find().toArray(),
      await client.db("lbtest").collection("studio_devices").find().toArray(),
    ]);
    expect(dump).not.toContain(code);
    expect(dump).not.toContain(issued.token);
    expect(dump).not.toContain(issued.token.slice(TOKEN_PREFIX.length));
  });

  it("revoked, unknown and malformed tokens are nobody", async () => {
    const issued = (await exchangeCode(await mintConnectCode(ADA, PARAMS), VERIFIER))!;
    expect(await verifyToken(issued.token)).not.toBeNull();
    await revokeToken(issued.token);
    expect(await verifyToken(issued.token)).toBeNull();
    expect(await studioUser(req(issued.token))).toBeNull();
    expect(await studioUser(req(TOKEN_PREFIX + "nope"))).toBeNull();
    expect(await studioUser(req())).toBeNull();
    expect(bearerToken(new Headers({ authorization: "Bearer not-ours" }))).toBeNull();
    expect(bearerToken(new Headers({ authorization: "Basic abc" }))).toBeNull();
  });
});

describe("strategy registry", () => {
  const base: StrategyInput = {
    file: "sma_cross.py",
    name: "SmaCross",
    code: "class SmaCross: fast, slow = 12, 48\n",
    params: { fast: 12, slow: 48 },
    dataset: "synth-regimes",
    metrics: { sharpe: 0.25, total_return: 0.29, trades: 34 },
  };

  it("publishes, bumps the version only when the code changes, and pulls back with code", async () => {
    const v1 = await publishStrategy(ADA, base);
    expect(v1).toMatchObject({ version: 1, changed: true });

    const same = await publishStrategy(ADA, { ...base, metrics: { sharpe: 0.3 } });
    expect(same).toMatchObject({ version: 1, changed: false, metrics: { sharpe: 0.3 } });

    // Same code, published without results: the results that describe it stay.
    const codeOnly = await publishStrategy(ADA, { ...base, dataset: undefined, metrics: undefined });
    expect(codeOnly).toMatchObject({ version: 1, changed: false, dataset: "synth-regimes", metrics: { sharpe: 0.3 } });

    const v2 = await publishStrategy(ADA, { ...base, code: base.code + "# tuned\n", params: { fast: 23, slow: 137 }, metrics: undefined });
    expect(v2).toMatchObject({ version: 2, changed: true, params: { fast: 23, slow: 137 } });
    expect(v2.metrics).toBeUndefined(); // a new file never keeps the old run's numbers

    const list = await listStrategies(ADA);
    expect(list).toHaveLength(1);
    expect(list[0]).not.toHaveProperty("code");
    expect((await getStrategy(ADA, "sma_cross.py"))?.code).toContain("# tuned");
    expect(await getStrategy("507f1f77bcf86cd799439099", "sma_cross.py")).toBeNull();
  });

  it("refuses odd file names and non-finite numbers", () => {
    expect(StrategyInput.safeParse({ ...base, file: "../etc/passwd" }).success).toBe(false);
    expect(StrategyInput.safeParse({ ...base, metrics: { sharpe: Number.NaN } }).success).toBe(false);
  });
});

/** A ReadableStream that delivers `text` in awkward chunks, the way a network does. */
function chunked(text: string, size = 7): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  let i = 0;
  return new ReadableStream({
    pull(c) {
      if (i >= bytes.length) return c.close();
      c.enqueue(bytes.slice(i, (i += size)));
    },
  });
}
const env = (o: Record<string, string>) => o as unknown as NodeJS.ProcessEnv;
const collect = async (g: AsyncGenerator<string>) => {
  let s = "";
  for await (const t of g) s += t;
  return s;
};

describe("model gateway", () => {
  it("parses an Anthropic stream to its text, skipping thinking and pings", async () => {
    const sse = [
      'event: message_start\ndata: {"type":"message_start","message":{"content":[]}}',
      'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":""}}',
      'event: ping\ndata: {"type": "ping"}',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"Hello"}}',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":", quant."}}',
      'event: message_stop\ndata: {"type":"message_stop"}',
      "",
    ].join("\n\n");
    expect(await collect(anthropicText(chunked(sse)))).toBe("Hello, quant.");
  });

  it("an Anthropic error event throws", async () => {
    const sse = 'event: error\ndata: {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}\n\n';
    await expect(collect(anthropicText(chunked(sse)))).rejects.toThrow("Overloaded");
  });

  it("parses an OpenAI stream to the same text", async () => {
    const sse = [
      'data: {"choices":[{"delta":{"role":"assistant"}}]}',
      'data: {"choices":[{"delta":{"content":"Hello"}}]}',
      'data: {"choices":[{"delta":{"content":", quant."}}]}',
      "data: [DONE]",
      "",
    ].join("\r\n\r\n");
    expect(await collect(openaiText(chunked(sse, 3)))).toBe("Hello, quant.");
  });

  it("parseSse joins multi-line data", async () => {
    const out = [];
    for await (const e of parseSse(chunked("event: x\ndata: a\ndata: b\n\n"))) out.push(e);
    expect(out).toEqual([{ event: "x", data: "a\nb" }]);
  });

  it("picks a provider from the keys it has, and never pretends", () => {
    expect(activeProvider(env({}))).toBe("mock");
    expect(activeProvider(env({ OPENAI_API_KEY: "k" }))).toBe("openai");
    expect(activeProvider(env({ OPENAI_API_KEY: "k", ANTHROPIC_API_KEY: "k" }))).toBe("anthropic");
    expect(activeProvider(env({ STUDIO_AI_PROVIDER: "openai", ANTHROPIC_API_KEY: "k" }))).toBe("mock");
    expect(modelFor("anthropic", "small", env({}))).toBe("claude-haiku-5-5");
    expect(modelFor("anthropic", "large", env({ STUDIO_AI_MODEL_LARGE: "x" }))).toBe("x");
    expect(mockReply("complete")).toBe("");
    expect(mockReply("chat")).toMatch(/isn't switched on/);
  });
});

describe("the copilot's leash", () => {
  it("the prompts carry the compliance rules as hard rules", () => {
    for (const p of [STUDIO_SYSTEM_PROMPT, EDIT_SYSTEM_PROMPT]) {
      expect(p).toMatch(/do not recommend opening, closing or sizing any real position/i);
      expect(p).toMatch(/do not forecast prices or promise returns/i);
      expect(p).toMatch(/never invent/i);
      expect(p).toMatch(/fills at the NEXT bar's open/);
      expect(p).toMatch(/lookahead/i);
    }
  });

  it("chat context rides with the latest user turn; the conversation starts with the user", () => {
    const body = StudioAiBody.parse({
      mode: "chat",
      messages: [
        { role: "assistant", content: "hi" },
        { role: "user", content: "add a trend filter" },
      ],
      context: { file: "a.py", code: "x = 1", run: "sharpe 0.25" },
    });
    const p = buildPrompt(body);
    expect(p.messages).toHaveLength(1);
    expect(p.messages[0].role).toBe("user");
    expect(p.messages[0].content).toContain("x = 1");
    expect(p.messages[0].content).toContain("sharpe 0.25");
    expect(p.messages[0].content.endsWith("add a trend filter")).toBe(true);
    expect(p.size).toBe("large");
  });

  it("ghost text uses the small model and a short budget", () => {
    const p = buildPrompt(StudioAiBody.parse({ mode: "complete", file: "a.py", prefix: "def on_bar(self, bar):\n    ", suffix: "" }));
    expect(p.size).toBe("small");
    expect(p.maxTokens).toBeLessThanOrEqual(400);
  });

  it("the daily meters exist for every plan, and the 402 points at the next plan", () => {
    expect(STUDIO_AI_LIMITS.free.chatsPerDay).toBeGreaterThan(0);
    expect(studioPaywall("free", 20)).toEqual({ ok: false, error: "studio_ai_cap", plan: "free", limit: 20, upgrade: "/pricing#plus" });
    expect(studioPaywall("plus", 200).upgrade).toBe("/pricing#pro");
  });
});

describe("copilot allowance refunds", () => {
  it("gives back a use the user got nothing for, and never goes below zero", async () => {
    const now = Date.UTC(2026, 11, 21, 12);
    const key = "user:refund-test";
    await consumeDaily("studio-chat", key, 20, now);
    await consumeDaily("studio-chat", key, 20, now);
    expect((await peekDaily("studio-chat", key, now)).count).toBe(2);
    await refundDaily("studio-chat", key, now);
    expect((await peekDaily("studio-chat", key, now)).count).toBe(1);
    await refundDaily("studio-chat", key, now);
    await refundDaily("studio-chat", key, now);
    await refundDaily("studio-chat", "user:never-used", now);
    expect((await peekDaily("studio-chat", key, now)).count).toBe(0);
    expect((await peekDaily("studio-chat", "user:never-used", now)).count).toBe(0);
  });
});
