// The guide on every page: what it knows has to be true of the site, and it may
// only ever open pages of the site.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { guideAsk } from "@/lib/guide/ask";
import { readReply } from "@/lib/guide/reply";
import { ANSWERS, CHAPTERS, FLOW, PLACES, TOUR, flowAt, placeAt, placeOf, readyAnswer } from "@/lib/guide/site";
import { buildSystemPrompt, parseBrainReply } from "@/lib/pro/voice/brainProtocol";
import { PUBLIC_ROUTES } from "@/lib/site";

const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) ? [p] : []; });
const source = [...files("app"), ...files("components")].map((p) => readFileSync(p, "utf8")).join("\n");

describe("what the guide knows", () => {
  it("every page it names is there, and it names every public page", () => {
    for (const { href } of PLACES) {
      const page = href.replace(/^\/practice\/tracks\/\w+$/, "/practice/tracks/[track]");
      expect(existsSync(join("app", page, "page.tsx")), href).toBe(true);
    }
    for (const { path } of PUBLIC_ROUTES) expect(PLACES.some((p) => p.href === path), path).toBe(true);
    expect(PLACES.some((p) => p.href.startsWith("/admin"))).toBe(false);
  });
  it("chapters, and the parts the tour points at, are there", () => {
    for (const { hash } of CHAPTERS) expect(source, hash).toMatch(new RegExp(`["']#?${hash}["']`));
    for (const s of TOUR) { expect(placeOf(s.href), s.href).not.toBeNull(); if (s.at) expect(source, s.at).toContain(`id="${s.at}"`); }
    for (const f of FLOW) expect(flowAt(f.href)).toBe(FLOW.indexOf(f));
  });
  it("every question it offers has its own answer, with links that work", () => {
    for (const p of PLACES) for (const q of p.asks) expect(ANSWERS.some((x) => x.q === q), q).toBe(true);
    for (const x of ANSWERS) { expect(readyAnswer(x.q, "/").text).toBe(x.a); for (const h of x.go) expect(placeOf(h), h).not.toBeNull(); }
  });
});

describe("ready-made answers", () => {
  const to = (q: string, at = "/") => readyAnswer(q, at).go;
  const about = (q: string) => ANSWERS.find((x) => x.a === readyAnswer(q, "/").text)?.q;
  it("take people where they ask to go", () => {
    expect(to("take me to practice")).toBe("/practice");
    expect(to("Can you open the pro charts please")).toBe("/pro");
    expect(to("go to my portfolio")).toBe("/portfolio");
    expect(to("show me the pricing")).toBe("/pricing");
    expect(to("open the vol smile")).toBe("/learn#volsmile");
    expect(to("open the bank vault")).toBeUndefined();
    expect(to("take me to pricing", "/pricing")).toBeUndefined();
  });
  it("find the answer in other words", () => {
    expect(about("is this real money")).toBe("Is any of this real money?");
    expect(about("how much does it cost")).toBe("What do I get for free?");
    expect(about("what stock should i buy tomorrow")).toBe("Which stock should I buy?");
    expect(about("i am a beginner")).toBe("I’m new. Where do I start?");
    expect(about("explain delta and gamma")).toBe("What are the Greeks?");
    expect(about("reset my funds")).toBe("Can I start my paper account again?");
  });
  it("say so when there is none, and know where they are", () => {
    expect(readyAnswer("who won the football yesterday evening", "/").text).toMatch(/^I don’t have a ready answer/);
    expect(readyAnswer("what do I do here?", "/trade").text).toContain("You’re on Strategy builder");
    expect(placeAt("/practice/kelly-fraction").href).toBe("/practice");
    expect(placeAt("/nowhere").href).toBe("/");
  });
});

describe("what Claude may open", () => {
  it("only pages of this site, by their exact address", () => {
    expect(readReply("Go here. [[/trade]] [[/learn#greeks]]")).toEqual({ text: "Go here.", places: ["/trade", "/learn#greeks"], go: undefined });
    expect(readReply("Opening it. [[go:/pro]]")).toEqual({ text: "Opening it.", places: [], go: "/pro" });
    for (const bad of ["https://evil.example", "//evil.example", "/admin", "/admin/access", "javascript:alert(1)", "/api/health", "/trade?x=1", "/learn#x", "/trade#thesis", "/../admin", "/studio/connect"]) {
      expect(placeOf(bad), bad).toBeNull();
      expect(readReply(`Hi [[go:${bad}]] [[${bad}]]`), bad).toEqual({ text: "Hi", places: [], go: undefined });
    }
  });
  it("half an answer never shows half a mark", () => {
    const whole = "Try it. [[/trade]]";
    for (let n = 8; n <= whole.length; n++) expect(readReply(whole.slice(0, n)).text).toBe("Try it.");
  });
  it("the instructions are ours, and the talk is cut to size", () => {
    const ask = guideAsk("/x/<script>", [{ role: "assistant", content: "hello" }, ...Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: "a".repeat(9_000) })), { role: "user", content: "b" }])!;
    expect(ask.messages.length).toBeLessThanOrEqual(10);
    expect(ask.messages.at(-1)).toEqual({ role: "user", content: "(I am on the page Home, /.)\nb" });
    expect(Math.max(...ask.messages.map((m) => m.content.length))).toBeLessThanOrEqual(1_200);
    expect(ask.system).toContain("/practice/contest");
    expect(guideAsk("/", [{ role: "user", content: "a" }, { role: "assistant", content: "b" }])).toBeNull();
  });
  it("the co-pilot on /pro can open pages too", () => {
    expect(buildSystemPrompt("desk-veteran")).toContain('"/learn"');
    expect(parseBrainReply('{"speech":"Going.","actions":[{"tool":"open_page","args":{"page":"/learn"}}]}').actions).toEqual([{ tool: "open_page", args: { page: "/learn" } }]);
  });
});
