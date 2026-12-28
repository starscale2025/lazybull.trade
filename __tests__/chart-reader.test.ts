// The maths behind the guide's reading of a chart (lib/pro/reader.ts), on made-up
// markets where the right answer is known because they were built around it.
import { describe, expect, it } from "vitest";
import type { Bar } from "@/components/pro/chartCore";
import { FRAMES, forModel, inWords, levelsOf, linesOf, readFrame, readMarket, swingsOf, testsOf, until, verdict, type Tf } from "@/lib/pro/reader";

const MIN = 60_000, DAY = 86_400_000, T0 = Date.UTC(2031, 0, 6);
const noise = (seed: number) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
/** Bars that follow a path of closes. */
const along = (path: number[], step = DAY, wig = 0.3): Bar[] => {
  const r = noise(11);
  return path.map((c, i) => { const o = i ? path[i - 1] : c; return { i, t: T0 + i * step, o, c, h: Math.max(o, c) + wig * (0.6 + r()), l: Math.min(o, c) - wig * (0.6 + r()), v: 1000 + 200 * r() }; });
};
/** Between a floor and a ceiling, there and back. */
const box = (n: number, lo: number, hi: number, half = 12) => Array.from({ length: n }, (_, i) => { const x = (i % (2 * half)) / half; return lo + (hi - lo) * (x < 1 ? x : 2 - x); });
const line = (n: number, from: number, by: number, swing = 0, every = 20) => Array.from({ length: n }, (_, i) => from + by * i + swing * Math.sin((i / every) * 2 * Math.PI));
const only = (bars: Bar[], tf: Tf = "D") => ({ [tf]: bars });

describe("swings and trends", () => {
  it("finds the turns of a box, high and low by turns", () => {
    const s = swingsOf(along(box(200, 100, 110)));
    expect(s.length).toBeGreaterThan(10);
    for (let i = 1; i < s.length; i++) expect(s[i].kind).not.toBe(s[i - 1].kind);
    for (const x of s.slice(1)) expect(Math.abs(x.p - (x.kind === "high" ? 110 : 100))).toBeLessThan(0.6);
  });
  it("knows up from down from neither", () => {
    expect(readFrame("D", along(line(300, 100, 0.4, 3)))!.way).toBe("up");
    expect(readFrame("D", along(line(300, 300, -0.4, 3)))!.way).toBe("down");
    expect(readFrame("D", along(line(300, 100, 0, 0.2, 7)))!.way).toBe("sideways");
  });
  it("too few bars say nothing", () => { expect(readFrame("D", along(line(20, 100, 1)))).toBeNull(); expect(readMarket({ sym: "X", sets: {} })).toBeNull(); });
});

describe("levels", () => {
  const bars = along(box(303, 100, 110)), price = 105;
  it("are where price turned, and are told apart", () => {
    const { above, below } = levelsOf(only(bars), price);
    expect(Math.abs(above[0].p - 110)).toBeLessThan(0.7); expect(above[0].side).toBe("resistance");
    expect(Math.abs(below[0].p - 100)).toBeLessThan(0.7); expect(below[0].side).toBe("support");
    for (const l of [...above, ...below]) { expect(l.lo).toBeLessThanOrEqual(l.p); expect(l.hi).toBeGreaterThanOrEqual(l.p); expect(l.strength).toBeGreaterThan(0); expect(l.strength).toBeLessThanOrEqual(100); }
  });
  it("are stronger when more bar sizes show them", () => {
    const one = levelsOf(only(bars), price).above[0], two = levelsOf({ D: bars, "4h": along(box(303, 100, 110), 4 * 60 * MIN) }, price).above[0];
    expect(two.strength).toBeGreaterThan(one.strength); expect(two.frames).toEqual(["4h", "D"]);
  });
  it("count how often price turned there and how often it went through", () => {
    // to the ceiling and back three times, then through it
    const path = [...box(72, 100, 110), ...line(20, 100, 1)];
    expect(testsOf(along(path, DAY, 0.1), 109.7, 110.4)).toEqual({ n: 4, turned: 3 });
  });
  it("a level price stands in is neither", () => {
    const { here } = levelsOf(only(bars), 110.2);
    expect(here?.side).toBe("here");
  });
  it("above the highest price there is none", () => {
    const r = readMarket({ sym: "X", sets: only(along(line(300, 100, 0.5))), asked: ["D"] })!;
    expect(r.above.filter((l) => l.p > r.price * 1.02)).toEqual([]);
  });
});

describe("trend lines", () => {
  it("need three touches and an unbroken close", () => {
    const up = linesOf(along(line(200, 100, 0.3, 4, 24)));
    const l = up.find((x) => x.kind === "support")!;
    expect(l.touches).toBeGreaterThanOrEqual(3);
    expect((l.b.p - l.a.p) / (l.b.i - l.a.i)).toBeCloseTo(0.3, 1);
    const broken = linesOf(along([...line(200, 100, 0.3, 4, 24), ...line(30, 150, -3)]));
    expect(broken.find((x) => x.kind === "support" && x.a.p < x.b.p)).toBeUndefined();
  });
});

describe("the whole reading", () => {
  const sets = Object.fromEntries(FRAMES.map((tf, k) => [tf, along(line(300, 100, 0.2, 1, 18 + k), MIN * [1, 5, 15, 60, 240, 1440, 10080, 44640][k])])) as Record<Tf, Bar[]>;
  it("says when all agree, and names what is missing", () => {
    const r = readMarket({ sym: "TEST", sets })!;
    expect(r.frames).toHaveLength(8); expect(verdict(r)).toBe("All 8 time frames point up.");
    const { M: _, ...rest } = sets, less = readMarket({ sym: "TEST", sets: rest })!;
    expect(less.missing).toEqual(["M"]); expect(forModel(less)).toMatchObject({ no_data_for: ["M"] });
  });
  it("in replay nothing after that moment gets in", () => {
    const then = sets.D[150].t + DAY;
    for (const tf of FRAMES) for (const b of until(sets[tf], tf, then)) expect(b.t).toBeLessThan(then);
    expect(until(sets.D, "D", then)).toHaveLength(151);
    expect(until(sets.W, "W", then).every((b) => b.t + 7 * DAY <= then)).toBe(true);
  });
  it("one bad row doesn't spoil it, and every number is finite", () => {
    const r = readMarket({ sym: "T", sets: { ...sets, D: [...sets.D.slice(0, 80), { ...sets.D[80], h: NaN, c: 0 }, ...sets.D.slice(81)] } })!;
    const walk = (x: unknown): void => { if (typeof x === "number") expect(Number.isFinite(x)).toBe(true); else if (x && typeof x === "object") Object.values(x).forEach(walk); };
    walk(r); walk(forModel(r));
    expect(JSON.stringify(forModel(r)).length).toBeLessThan(8_000);
  });
  it("says made-up prices are made up", () => {
    const r = readMarket({ sym: "T", sets, synthetic: true })!;
    expect(inWords(r)).toContain("practice prices"); expect(forModel(r)).toHaveProperty("PRACTICE_PRICES");
    expect(inWords(r)).not.toMatch(/\b(buy|sell|will)\b/i);
  });
});
