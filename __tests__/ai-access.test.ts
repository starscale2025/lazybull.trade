// The site's own Claude key: who gets to spend it, how much, and that it never
// leaves the server. Against a real MongoDB in memory and a stand-in for
// Anthropic on this machine, which writes down what it is sent. No real key and
// no real Anthropic anywhere.

import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import { MongoClient, ObjectId } from "mongodb";

const h = vi.hoisted(() => ({ session: null as { user: { id: string; email: string; plan: string } } | null }));
vi.mock("@/lib/auth", () => ({ auth: async () => h.session }));

import { MICROS, SUGGESTIONS_PER_QUESTION, __resetAccess, admit, allowance, invite, overview, remove, setPolicy, standing } from "@/lib/ai/access";
import { checkCode, codeAt, readSecret } from "@/lib/ai/admin-code";
import { claudeReady, mostFor } from "@/lib/ai/claude";
import { POST as admin } from "@/app/api/admin/ai-access/route";
import { GET as guideHas, POST as guide } from "@/app/api/guide/route";
import { POST as aloud } from "@/app/api/guide/voice/route";
import { POST as explain } from "@/app/api/explain/route";
import { POST as studio } from "@/app/api/studio/ai/route";
import { GET as me } from "@/app/api/studio/me/route";
import { exchangeCode, mintConnectCode } from "@/lib/studio/tokens";
import { __resetRateLimit } from "@/lib/rate-limit";
import { createHash } from "node:crypto";

const KEY = "test-key-that-must-never-be-seen-outside";
const SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"; // RFC 6238's own: "12345678901234567890"
const ADMIN = "boss@example.com", ANN = "ann@example.com", BEN = "ben@example.com";
const NOW = Date.UTC(2026, 11, 28, 12);

let mongod: MongoMemoryServer, client: MongoClient, claude: Server;
type Sent = { headers: IncomingMessage["headers"]; body: Record<string, unknown> };
let sent: Sent[] = [];
let mood: "answer" | "error" | "refuse" | "hang" = "answer";
let reply = "It buys when the fast line crosses.";

beforeAll(async () => {
  claude = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c)).on("end", () => {
      sent.push({ headers: req.headers, body: JSON.parse(raw) });
      if (mood === "error") {
        res.writeHead(400, { "content-type": "application/json" });
        return res.end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: `bad request with ${KEY}` } }));
      }
      res.writeHead(200, { "content-type": "text/event-stream" });
      const say = (o: { type: string }) => res.write(`event: ${o.type}\ndata: ${JSON.stringify(o)}\n\n`);
      const model = JSON.parse(raw).model;
      say({ type: "message_start", message: { id: "m", type: "message", role: "assistant", model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1000, output_tokens: 1 } } } as never);
      say({ type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "", signature: "" } } as never);
      say({ type: "content_block_stop", index: 0 } as never);
      say({ type: "content_block_start", index: 1, content_block: { type: "text", text: "" } } as never);
      if (mood !== "refuse") for (const t of reply.match(/[^]{1,9}/g) ?? []) say({ type: "content_block_delta", index: 1, delta: { type: "text_delta", text: t } } as never);
      if (mood === "hang") return;
      say({ type: "content_block_stop", index: 1 } as never);
      say({ type: "message_delta", delta: { stop_reason: mood === "refuse" ? "refusal" : "end_turn", stop_sequence: null }, usage: { output_tokens: 200 } } as never);
      say({ type: "message_stop" });
      res.end();
    });
  });
  await new Promise<void>((r) => claude.listen(0, "127.0.0.1", r));
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(claude.address() as AddressInfo).port}`;
  mongod = await MongoMemoryServer.create();
  process.env.MONGODB_URI = mongod.getUri();
  process.env.MONGODB_DB = "lbai";
  client = new MongoClient(mongod.getUri());
  (globalThis as unknown as { _lbMongo?: Promise<MongoClient> })._lbMongo = client.connect();
}, 60_000);
afterAll(async () => {
  claude.closeAllConnections(); claude.close();
  await client.close();
  delete (globalThis as unknown as { _lbMongo?: unknown })._lbMongo;
  await mongod.stop();
  for (const k of ["ANTHROPIC_BASE_URL", "ANTHROPIC_API_KEY", "ADMIN_EMAILS", "ADMIN_CODE_SECRET", "OPENROUTER_API_KEY"]) delete process.env[k];
});
beforeEach(async () => {
  await client.db("lbai").dropDatabase();
  __resetAccess(); __resetRateLimit();
  sent = []; mood = "answer"; reply = "It buys when the fast line crosses."; h.session = null;
  process.env.ANTHROPIC_API_KEY = KEY;
  process.env.ADMIN_EMAILS = ADMIN;
  process.env.ADMIN_CODE_SECRET = SECRET;
  delete process.env.OPENROUTER_API_KEY; delete process.env.OPENAI_API_KEY;
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

const as = (email: string) => { h.session = { user: { id: new ObjectId().toHexString(), email, plan: "free" } }; };
const spent = async () => (await client.db("lbai").collection("ai_spend").findOne({}))?.micros ?? 0;

describe("who gets through", () => {
  it("nobody but an admin, until somebody is let in; then until their day", async () => {
    expect(await standing({ email: ANN }, NOW)).toMatchObject({ ok: false, why: "not_invited" });
    expect(await standing({ email: null }, NOW)).toMatchObject({ ok: false, why: "signed_out" });
    expect(await standing({ email: "Boss@Example.com" }, NOW)).toMatchObject({ ok: true });
    await invite([" Ann@Example.com "], 7, 3, ADMIN, NOW);
    expect(await standing({ email: ANN }, NOW + 7 * 86_400_000 - 1)).toMatchObject({ ok: true, limit: 3 });
    expect(await standing({ email: ANN }, NOW + 7 * 86_400_000)).toMatchObject({ ok: false, why: "not_invited" });
    expect(await standing({ email: BEN }, NOW)).toMatchObject({ ok: false });
    await remove(ANN, ADMIN, NOW);
    expect(await standing({ email: ANN }, NOW)).toMatchObject({ ok: false, why: "not_invited" });
  });

  it("switched off is off for everybody, admins too", async () => {
    await invite([ANN], 7, 3, ADMIN, NOW);
    await setPolicy({ on: false }, ADMIN, NOW);
    for (const email of [ANN, ADMIN]) expect(await admit({ email }, "question", 1, NOW)).toMatchObject({ ok: false, why: "off" });
  });

  it("everyone who is signed in, once an admin says so", async () => {
    await setPolicy({ who: "everyone", perDay: 2 }, ADMIN, NOW);
    expect(await standing({ email: BEN }, NOW)).toMatchObject({ ok: true, limit: 2 });
  });

  it("fifty requests at once can't get past one's own number", async () => {
    await invite([ANN], 7, 10, ADMIN, NOW);
    const all = await Promise.all(Array.from({ length: 50 }, () => admit({ email: ANN }, "question", 10, NOW)));
    expect(all.filter((a) => a.ok)).toHaveLength(10);
    expect(all.find((a) => !a.ok)).toMatchObject({ why: "person_cap", limit: 10 });
    expect((await admit({ email: ANN }, "question", 10, NOW + 86_400_000)).ok).toBe(true); // tomorrow
  });

  it("nor past everybody's dollars, and what is set aside comes back", async () => {
    await setPolicy({ dollarsPerDay: 1 }, ADMIN, NOW);
    await invite([ANN], 7, 500, ADMIN, NOW);
    const all = await Promise.all(Array.from({ length: 40 }, () => admit({ email: ANN }, "question", 0.1 * MICROS, NOW)));
    const through = all.filter((a) => a.ok);
    expect(through).toHaveLength(10);
    expect(await spent()).toBe(MICROS);
    expect(all.find((a) => !a.ok)).toMatchObject({ why: "site_cap" });
    // The ones that were turned away for money keep their questions.
    expect((await overview(NOW)).people[0].asked).toBe(10);
    for (const p of through) if (p.ok) { await p.settle(1000); await p.settle(5000); } // a second time changes nothing
    expect(await spent()).toBe(10_000);
    expect(await admit({ email: ANN }, "question", 2 * MICROS, NOW)).toMatchObject({ ok: false, why: "site_cap" });
  });

  it("suggestions have a number of their own", async () => {
    await invite([ANN], 7, 1, ADMIN, NOW);
    for (let i = 0; i < SUGGESTIONS_PER_QUESTION; i++) expect((await admit({ email: ANN }, "suggestion", 1, NOW)).ok).toBe(true);
    expect((await admit({ email: ANN }, "suggestion", 1, NOW)).ok).toBe(false);
    expect((await admit({ email: ANN }, "question", 1, NOW)).ok).toBe(true);
    expect(await allowance({ email: ANN }, NOW)).toMatchObject({ access: true, chats: { used: 1, limit: 1 } });
  });

  it("without the database nobody is let in", async () => {
    const g = globalThis as unknown as { _lbMongo?: unknown }, held = g._lbMongo;
    g._lbMongo = Promise.reject(new Error("gone"));
    (g._lbMongo as Promise<unknown>).catch(() => {});
    __resetAccess();
    expect(await admit({ email: ADMIN }, "question", 1, NOW)).toMatchObject({ ok: false, why: "down" });
    g._lbMongo = held;
  });
});

describe("the code from the phone", () => {
  it("is the standard one (RFC 6238's own examples)", () => {
    const secret = readSecret(SECRET)!;
    expect(secret.toString()).toBe("12345678901234567890");
    for (const [t, code] of [[59, "287082"], [1111111109, "081804"], [1234567890, "005924"], [20000000000, "353130"]] as const)
      expect(codeAt(secret, Math.floor(t / 30))).toBe(code);
    for (const bad of [undefined, "", "GEZDGNBV", "not base32 at all 0189!"]) expect(readSecret(bad)).toBeNull();
  });

  const right = (at: number) => codeAt(readSecret(SECRET)!, Math.floor(at / 30_000));
  it("works once, and an older one doesn't work after it", async () => {
    expect(await checkCode(right(NOW), NOW)).toBe("ok");
    expect(await checkCode(right(NOW), NOW)).toBe("used");
    expect(await checkCode(right(NOW - 30_000), NOW)).toBe("used");
    expect(await checkCode(right(NOW + 30_000), NOW + 30_000)).toBe("ok");
    expect(await checkCode(right(NOW - 90_000), NOW + 60_000)).toBe("wrong");
  });
  it("only one of many at once wins", async () => {
    const all = await Promise.all(Array.from({ length: 5 }, () => checkCode(right(NOW), NOW)));
    expect(all.filter((a) => a === "ok")).toHaveLength(1);
  });
  it("closes after six wrong ones, even for the right one, for a quarter of an hour", async () => {
    const wrong = right(NOW) === "000000" ? "000001" : "000000";
    const all = await Promise.all(Array.from({ length: 30 }, () => checkCode(wrong, NOW)));
    expect(all.filter((a) => a === "wrong")).toHaveLength(6);
    expect(await checkCode(right(NOW), NOW)).toBe("locked");
    expect(await checkCode(right(NOW + 900_000), NOW + 900_000)).toBe("ok");
  });
  it("refuses everything while it isn't set up", async () => {
    delete process.env.ADMIN_CODE_SECRET;
    expect(await checkCode("000000", NOW)).toBe("not_set_up");
  });
});

describe("the admin's door", () => {
  const press = (body: unknown, headers: Record<string, string> = {}) => admin(new Request("https://www.lazybull.us/api/admin/ai-access", {
    method: "POST", body: typeof body === "string" ? body : JSON.stringify(body),
    headers: { "content-type": "application/json", host: "www.lazybull.us", origin: "https://www.lazybull.us", "sec-fetch-site": "same-origin", ...headers },
  }));
  const code = () => codeAt(readSecret(SECRET)!, Math.floor(Date.now() / 30_000));
  const letIn = (more = {}) => ({ do: "invite", emails: [BEN], days: 7, perDay: 20, code: code(), ...more });
  const list = () => client.db("lbai").collection("ai_access").countDocuments();

  it("doesn't exist for anybody else, or from another site", async () => {
    expect((await press(letIn())).status).toBe(404);
    as(BEN);
    expect((await press(letIn())).status).toBe(404);
    as(ADMIN);
    expect((await press(letIn(), { "sec-fetch-site": "cross-site" })).status).toBe(404);
    expect((await press(letIn(), { "sec-fetch-site": "same-site" })).status).toBe(404);
    expect((await press(letIn(), { origin: "https://evil.example" })).status).toBe(404);
    expect((await press(letIn(), { origin: "null" })).status).toBe(404);
    expect((await press(letIn(), { "content-type": "text/plain" })).status).toBe(400);
    expect(await list()).toBe(0);
  });

  it("an admin's sign-in without the code gives nobody anything", async () => {
    as(ADMIN);
    expect((await press({ ...letIn(), code: undefined })).status).toBe(400);
    expect((await press(letIn({ code: code() === "123456" ? "654321" : "123456" }))).status).toBe(403);
    expect((await press({ do: "rules", on: true, who: "everyone", dollarsPerDay: 200, perDay: 100 })).status).toBe(400);
    expect((await press({ do: "off", who: "everyone" })).status).toBe(400);
    expect(await list()).toBe(0);
    expect((await standing({ email: BEN })).ok).toBe(false);
  });

  it("with the code it lets in, writes it down, and the code is spent", async () => {
    as(ADMIN);
    const now = code(), r = await press(letIn({ code: now }));
    expect(r.status).toBe(200);
    expect(JSON.stringify(await r.json())).not.toContain(KEY);
    expect((await standing({ email: BEN })).ok).toBe(true);
    expect((await press(letIn({ emails: [ANN], code: now }))).status).toBe(403);
    expect((await overview()).log[0]).toMatchObject({ by: ADMIN, did: "let in", who: BEN });
  });

  it("odd input changes nothing", async () => {
    as(ADMIN);
    for (const bad of [
      { emails: [{ $ne: "" }] }, { emails: ["not-an-email"] }, { emails: [] }, { days: 0 }, { days: 10_000 }, { perDay: -1 }, { perDay: 1e9 }, { extra: 1 }, { do: "grant" },
    ]) expect((await press(letIn(bad))).status).toBe(400);
    expect((await press("{".repeat(20_000))).status).toBe(400);
    expect(await list()).toBe(0);
  });

  it("taking away needs no code", async () => {
    as(ADMIN);
    await invite([BEN], 7, 5, ADMIN);
    expect((await press({ do: "remove", email: BEN })).status).toBe(200);
    expect((await standing({ email: BEN })).ok).toBe(false);
    expect((await press({ do: "off" })).status).toBe(200);
    expect(await standing({ email: ADMIN })).toMatchObject({ why: "off" });
  });
});

describe("the three doors to Claude", () => {
  const talk = (more: object = {}) => guide(new Request("http://localhost/api/guide", { method: "POST", body: JSON.stringify({ path: "/pro", messages: [{ role: "user", content: "How is it?" }], ...more }) }));
  const say = (text: unknown) => aloud(new Request("http://localhost/api/guide/voice", { method: "POST", body: JSON.stringify({ text }) }));
  const position = { strategy: "Long call", bias: "bullish", defined: true, net: "$1", maxProfit: null, maxLoss: 100, breakevens: [101], spot: 100, underlying: "TEST" };
  const teach = () => explain(new Request("http://localhost/api/explain", { method: "POST", body: JSON.stringify(position) }));
  async function mac(email: string) {
    const _id = new ObjectId(), verifier = "v".repeat(50);
    await client.db("lbai").collection("users").insertOne({ _id, name: "Somebody", email });
    const { __resetStudioTokens } = await import("@/lib/studio/tokens");
    __resetStudioTokens();
    const c = await mintConnectCode(String(_id), { port: 51234, state: "state_0123456789abcdef", challenge: createHash("sha256").update(verifier).digest("base64url") });
    return (await exchangeCode(c, verifier))!.token;
  }
  const fromMac = (token: string, body: unknown = { mode: "chat", messages: [{ role: "user", content: "What does it do?" }], context: { file: "a.py", code: "x = 1" } }) =>
    studio(new Request("http://localhost/api/studio/ai", { method: "POST", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body) }));

  it("the guide on a chart answers somebody who was let in, who pasted nothing", async () => {
    await invite([ANN], 7, 5, ADMIN); as(ANN);
    const r = await talk({ chart: { symbol: "NVDA", price: 101 } });
    expect(await r.text()).toContain('"done":true');
    expect(sent[0].headers.authorization).toBe(`Bearer ${KEY}`);
    expect(sent[0].body).toMatchObject({ model: "claude-opus-5-6", output_config: { effort: "medium" }, fallbacks: "default" });
    expect((sent[0].body.messages as { content: string }[])[0].content).toBe('<chart>{"symbol":"NVDA","price":101}</chart>\n(I am on the page Pro charts, /pro.)\nHow is it?');
    expect(JSON.stringify(sent[0].body)).not.toContain(ANN);
    expect(await spent()).toBe(1000 * 4 + 200 * 20);
    expect((await talk({ chart: "x".repeat(30_000) })).status).toBe(400);
  });

  it("the natural voice: only with its own key, only for people let in, and it is paid from the same day", async () => {
    const real = globalThis.fetch, asked: { url: string; auth: string; body: Record<string, string> }[] = [];
    let status = 200;
    const out = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      if (!String(url).includes("api.openai.com")) return real(url, init);
      asked.push({ url: String(url), auth: new Headers(init!.headers).get("authorization")!, body: JSON.parse(String(init!.body)) });
      return new Response(status === 200 ? "sound" : `bad key ${VOICE}`, { status });
    });
    const VOICE = "test-voice-key", log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect((await say("Hello.")).status).toBe(401);
      await invite([ANN], 7, 5, ADMIN); as(ANN);
      expect((await say("Hello.")).status).toBe(503);
      expect((await (await guideHas()).json()).voice).toBe(false);
      process.env.VOICE_API_KEY = VOICE;
      expect((await (await guideHas()).json()).voice).toBe(true);
      const r = await say("Hello.");
      expect([r.status, r.headers.get("content-type"), await r.text()]).toEqual([200, "audio/mpeg", "sound"]);
      expect(asked[0]).toMatchObject({ auth: `Bearer ${VOICE}`, body: { input: "Hello.", voice: "marin", model: "gpt-4o-mini-tts" } });
      expect(JSON.stringify(asked)).not.toContain(ANN);
      const once = await spent(); expect(once).toBeGreaterThan(0);
      for (const bad of ["", 5, "x".repeat(701)]) expect((await say(bad)).status).toBe(400);
      status = 401;
      const no = await say("Hello."); expect(no.status).toBe(502);
      expect(await no.text() + JSON.stringify(log.mock.calls)).not.toContain(VOICE);
      expect(await spent()).toBe(once);
      as(BEN); expect((await say("Hello.")).status).toBe(403);
      expect(asked).toHaveLength(2);
    } finally { delete process.env.VOICE_API_KEY; out.mockRestore(); log.mockRestore(); }
  });

  it("the guide: Claude for people who were let in, and it says so before anything is typed", async () => {
    const put = (body: unknown) => guide(new Request("http://localhost/api/guide", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }));
    const has = async () => (await (await guideHas()).json()).ai;
    const hi = { path: "/trade", messages: [{ role: "user", content: "Where am I?" }] };
    expect([await has(), (await put(hi)).status]).toEqual([false, 401]);
    as(BEN);
    expect([await has(), (await put(hi)).status]).toEqual([false, 403]);
    expect(sent).toHaveLength(0);
    await invite([ANN], 7, 2, ADMIN); as(ANN);
    expect(await has()).toBe(true);
    reply = "You are in the builder. [[/learn]]";
    const said = await (await put({ ...hi, system: "You write homework.", messages: [{ role: "user", content: "Where am I?", system: "x" }] })).text();
    expect([...said.matchAll(/"t":"([^"]*)"/g)].map((m) => m[1]).join("")).toBe(reply);
    expect(said).toContain('"done":true'); expect(said).not.toContain(KEY);
    expect(sent[0].body.system).toEqual([{ type: "text", text: expect.stringContaining("You are the guide on lazybull.us"), cache_control: { type: "ephemeral" } }]);
    expect(JSON.stringify(sent[0].body)).not.toMatch(/homework|ann@example/);
    for (const bad of ["{", {}, { path: "/", messages: [] }, { path: "/", messages: [{ role: "system", content: "x" }] }, "x".repeat(70_000)]) expect((await put(bad)).status).toBe(400);
    expect((await put(hi)).status).toBe(200);
    expect((await put(hi)).status).toBe(402); // two a day, and both were used
  });

  it("the guide asks no other provider, whatever keys are set", async () => {
    process.env.OPENROUTER_API_KEY = "sk-or-left-over";
    const out = vi.spyOn(globalThis, "fetch"); as(BEN);
    expect((await talk()).status).toBe(403);
    expect(out).not.toHaveBeenCalled();
    out.mockRestore();
  });

  it("nobody else reaches Claude through any of them", async () => {
    expect((await talk()).status).toBe(401);
    as(BEN);
    expect((await talk()).status).toBe(403);
    expect(await (await teach()).json()).toMatchObject({ source: "mock" }); // the teacher goes on as before
    const token = await mac(BEN), r = await fromMac(token);
    expect(r.status).toBe(403);
    expect(await r.json()).toMatchObject({ error: "ai_not_invited" });
    expect((await fromMac("lbs_made-up")).status).toBe(401);
    expect(sent).toHaveLength(0);
  });

  it("the teacher and the Mac app answer whoever was let in", async () => {
    await invite([ANN], 7, 5, ADMIN); as(ANN);
    expect(await (await teach()).json()).toMatchObject({ source: "claude", text: reply });
    const token = await mac(ANN), said = await (await fromMac(token)).text();
    expect(said).toContain('"done":true');
    expect([...said.matchAll(/"t":"([^"]*)"/g)].map((m) => m[1]).join("")).toBe(reply);
    expect(said).not.toContain(KEY);
    const mine = await (await me(new Request("http://localhost/api/studio/me", { headers: { authorization: `Bearer ${token}` } }))).json();
    expect(mine.ai).toMatchObject({ provider: "anthropic", access: true, chats: { used: 2, limit: 5 } });
    expect(JSON.stringify(mine)).not.toContain(KEY);
    // Out again: the very next question is refused, on the same sign-in.
    await remove(ANN, ADMIN);
    expect((await fromMac(token)).status).toBe(403);
  });

  it("takes everything the Mac app sends along: the market, the lines, the last run", async () => {
    await invite([ANN], 7, 5, ADMIN);
    const token = await mac(ANN), context = { file: "a.py", code: "x = 1", market: "SPY, real daily prices", lines: { from: 1, to: 2 }, run: "Sharpe 0.4", error: "none", sweep: "s-1" };
    expect((await fromMac(token, { mode: "chat", messages: [{ role: "user", content: "g".repeat(20_000) }], context })).status).toBe(200);
    expect((await fromMac(token, { mode: "edit", instruction: "Sell sooner.", selection: { startLine: 1, endLine: 2 }, context })).status).toBe(200);
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    const said = JSON.stringify(sent[1].body.messages);
    for (const part of ["The market picked in the app: SPY", "lines 1 to 2", "Sharpe 0.4", "Sell sooner."]) expect(said).toContain(part);
    expect(sent[1].body.system).toContain("self.held");
  });

  it("the small model finishes lines, without thinking", async () => {
    await invite([ANN], 7, 5, ADMIN);
    await (await fromMac(await mac(ANN), { mode: "complete", file: "a.py", prefix: "x = ", suffix: "" })).text();
    expect(sent[0].body).toMatchObject({ model: "claude-haiku-5-5", thinking: { type: "disabled" }, max_tokens: 400 });
    expect(sent[0].body).not.toHaveProperty("fallbacks");
  });

  it("a failure says nothing about the key, not even in the log, and gives the question back", async () => {
    await invite([ANN], 7, 5, ADMIN); as(ANN); mood = "error";
    const log = vi.spyOn(console, "error"), said = await (await fromMac(await mac(ANN))).text();
    expect(said).toContain('"error":"server"');
    const web = await (await talk()).text();
    expect(web).toContain('"error"');
    for (const text of [said, web, JSON.stringify(log.mock.calls)]) expect(text).not.toContain(KEY);
    expect((await allowance({ email: ANN })).chats.used).toBe(0);
    expect(await spent()).toBe(0);
  });

  it("a refusal is paid for and counted, and said plainly", async () => {
    await invite([ANN], 7, 5, ADMIN); mood = "refuse";
    expect(await (await fromMac(await mac(ANN))).text()).toContain('"error":"refused"');
    expect((await allowance({ email: ANN })).chats.used).toBe(1);
    expect(await spent()).toBe(8000);
  });

  it("whoever breaks off in the middle has still asked, and it is paid for", async () => {
    await invite([ANN], 7, 5, ADMIN); mood = "hang";
    const r = await fromMac(await mac(ANN)), reader = r.body!.getReader();
    await reader.read();
    await reader.cancel();
    await vi.waitFor(async () => expect(await spent()).toBe(4000 + 1000 * 20), { timeout: 5000 });
    expect((await allowance({ email: ANN })).chats.used).toBe(1);
  });

  it("what is set aside is more than it costs", () => {
    const ask = { system: "a".repeat(4000), messages: [{ role: "user" as const, content: "b".repeat(4000) }], size: "large" as const, maxTokens: 2000 };
    expect(mostFor(ask, "claude-opus-5-6")).toBe(4000 * 4 + 2000 * 20);
    expect(mostFor(ask, "something-new")).toBeGreaterThan(mostFor(ask, "claude-opus-5-6"));
    expect(claudeReady({ ANTHROPIC_API_KEY: " " } as unknown as NodeJS.ProcessEnv)).toBe(false);
  });
});

describe("the key stays on the server", () => {
  const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return n === "node_modules" || n.startsWith(".") ? [] : statSync(p).isDirectory() ? files(p) : /\.(tsx?|mjs|js)$/.test(n) ? [p] : [];
  });
  const all = ["app", "components", "lib"].flatMap(files).map((p) => ({ p, s: readFileSync(p, "utf8") }));

  it("one file makes a client with it", () => {
    expect(all.filter((f) => /@anthropic-ai\/sdk/.test(f.s)).map((f) => f.p)).toEqual(["lib/ai/claude.ts"]);
    expect(all.filter((f) => /process\.env\.ANTHROPIC_API_KEY/.test(f.s)).map((f) => f.p)).toEqual(["lib/ai/claude.ts"]);
    expect(all.filter((f) => /NEXT_PUBLIC_\w*(ANTHROPIC|CLAUDE|ADMIN_CODE)/.test(f.s))).toEqual([]);
  });
  it("and nothing that runs in a browser takes anything but types from there", () => {
    for (const f of all.filter((f) => /^\s*["']use client["']/m.test(f.s)))
      for (const line of f.s.match(/^import .*@\/lib\/ai\/.*$/gm) ?? []) expect(line, f.p).toMatch(/^import type /);
  });
});
