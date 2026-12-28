// /studio: what the page says about the file is true of the file, and the light
// in its hero is the app's own sum.

import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SITE_DIRECTORY } from "@/lib/directory";
import { PUBLIC_ROUTES } from "@/lib/site";
import { DEAL, ending, flips, Plume } from "@/lib/studio/coins";
import { release } from "@/lib/studio/release";
import nextConfig from "@/next.config";

const shelf = join(process.cwd(), "public", "studio");

describe("the release", () => {
  it("is the one disk image that lies there, byte for byte", () => {
    expect(readdirSync(shelf).filter((f) => f.endsWith(".dmg"))).toEqual([release.file]);
    const image = readFileSync(join(shelf, release.file));
    expect(image.length).toBe(release.bytes);
    expect(createHash("sha256").update(image).digest("hex")).toBe(release.sha256);
  });

  it("is named as the visitor will see it", () => {
    expect(release.file).toContain(release.version);
    expect(release.href).toBe(`/studio/${release.file}`);
    expect(release.size).toMatch(/^\d+\.\d MB$/);
    expect(release.needs).toBe(`Mac with an Apple chip, macOS ${release.macos} or later`);
  });
});

describe("a link to an older release", () => {
  it("leads to the one that is there, which itself is left alone", async () => {
    const [rule] = await nextConfig.redirects!();
    const leads = (path: string) => new RegExp(`^${rule.source.replace(":file", "")}$`).test(path);
    expect(rule.destination).toBe(release.href);
    expect(leads("/studio/LazyBull-Studio-0.2.0.dmg")).toBe(true);
    expect(leads("/studio/LazyBull-Studio-0.3.0-beta.dmg")).toBe(true);
    for (const same of [release.href, "/studio", "/studio/connect", "/studio/other.dmg", "/studio/a/LazyBull-Studio-0.2.0.dmg"]) expect(leads(same), same).toBe(false);
  });
});

describe("the coins", () => {
  it("fall as random.Random(6008) falls in the app", () => {
    // [1 if random.Random(6008).random() < 0.5 ...] for the first twenty flips, from Python.
    expect([...flips(6008).slice(0, 20)]).toEqual([0, 1, 1, 0, 1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it("end where the app's engine ends", () => {
    // coin_flip.py on the app's "Regime switch" market, by its engine.
    expect(ending(0)).toBeCloseTo(2.457, 3);
    expect(ending(709)).toBeCloseTo(4.705, 3);
    expect(ending(6008)).toBeCloseTo(5.099, 3);
  });

  it("have number 6,008 as the best of the first 20,000, as the page says", () => {
    const plume = new Plume(168, 60, 40, 20);
    plume.add(DEAL);
    expect(plume.best.coin).toBe(6008);
    // Every account leaves one unit of light in every column.
    const column = plume.seen.slice(100 * 60, 101 * 60).reduce((a, b) => a + b, 0);
    expect(column).toBeGreaterThan(DEAL * 0.99);
    expect(column).toBeLessThan(DEAL * 1.001);
  });

  it("draw the best line to where its account ends", () => {
    const plume = new Plume(400, 300, 200, 100);
    const rows = plume.trace(6008);
    expect(rows[0]).toBe(200);
    expect(Math.exp((200 - rows[399]) / 100)).toBeCloseTo(ending(6008), 2);
  });
});

describe("the way there", () => {
  it("is in the sitemap and in the site's own list of pages", () => {
    expect(PUBLIC_ROUTES.map((r) => r.path)).toContain("/studio");
    expect(SITE_DIRECTORY.map((e) => e.href)).toContain("/studio");
  });
});
