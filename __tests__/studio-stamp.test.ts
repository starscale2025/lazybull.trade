// The stamp and the proof (lib/studio/{stamp,register,proof}.ts), against a
// REAL MongoDB and against proofs made by Studio's own engine
// (fixtures/studio-proof.json).
//
// What must hold, and why each one matters:
//   • the engine and the site agree on every hash, or no proof ever checks out;
//   • the register is one chain: numbered, only added to, each entry carrying
//     the one before it, also when two people ask at the same moment;
//   • a field can grow and nothing else, and nobody gets two stories of the
//     same day stamped, not even by asking twice at the same moment;
//   • nobody is locked out of their own field: an answer that got lost, an old
//     backup and a second Mac all find their way back;
//   • nobody can use up what the others need, neither the limits nor the room:
//     what is entered stays for good, so it is small, and there isn't much of it;
//   • an order belongs to one field and one seal, so nobody can show the record
//     of somebody else as their own;
//   • a proof that was touched anywhere says where, and never passes;
//   • what the page shows never knew what was coming. An order counts from the
//     first opening after its stamp, whatever the file says.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import { Collection, MongoClient } from "mongodb";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BOTH, DAY, NONE, ROW, SEAL, SEEN, chain, climb, linked, read, sha, signedBy, write, type Lot } from "@/lib/studio/stamp";
import { A_DAY, BACK, BehindError, BusyError, MAX_DAYS, MAX_SEALS, NEW_SEALS, UnknownError, __resetRegister, asked, daysOf, entryNo, fieldNow, newest, packed, stampField, stampKey, type Ask, type Field } from "@/lib/studio/register";
import { NoProof, barsOf, brokeOn, check, closeOf, costsOf, follow, isCrypto, judge, latest, lineAt, nameable, named, openOf, type Bar, type Register, type SealChecked } from "@/lib/studio/proof";
import { networks } from "@/lib/studio/address";
import { rosette } from "@/lib/studio/rosette";
import { isCrypto as coinHere } from "@/lib/market-data/provider";
import { __resetRateLimit } from "@/lib/rate-limit";
import { GET, POST } from "@/app/api/studio/stamp/route";

type Stamped = { text: string; sig: string; key: string };
type Made = { lazybull: string; made: string; field: string[]; stamp: Stamped; seals: { n: number; card: string; rows: string[]; next: string | null; seen: Lot[]; way: string[]; closed?: string }[] };
type Own = { dates: string[]; path: number[]; held: number[]; seen: string; early: number; end: { why: string; date: string } | null };
type Raw = [number, number, number][];
const fix = JSON.parse(readFileSync(join(__dirname, "fixtures/studio-proof.json"), "utf8")) as {
  seed: string; key: string; one: Made; whole: Made; bars: Raw; studio: Own[]; clean: { proof: Made; studio: Own[]; bars: Raw };
  way: { links: string[]; days: number[]; root: string; third: string[]; last: string[] };
  asks: { at: string; body: Ask & { v: 1 }; got: Record<string, unknown> }[];
};
const h = (s: string) => createHash("sha256").update(s).digest("hex");
const PASS = "ab".repeat(32), OTHER = "cd".repeat(32);
const text = (x: unknown) => JSON.stringify(x);
const barsFrom = (raw: Raw, crypto = false) => barsOf(raw.map(([t, o, c]) => ({ t, o, c })), crypto, Date.UTC(2031, 0, 1));

let mongod: MongoMemoryServer;
let client: MongoClient;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  process.env.MONGODB_URI = mongod.getUri();
  process.env.MONGODB_DB = "lbstamp";
  process.env.STUDIO_STAMP_KEY = fix.seed;
  client = new MongoClient(mongod.getUri());
  (globalThis as unknown as { _lbMongo?: Promise<MongoClient> })._lbMongo = client.connect();
});
afterAll(async () => {
  await client.close();
  await mongod.stop();
  delete process.env.STUDIO_STAMP_KEY;
});
beforeEach(async () => {
  await client.db("lbstamp").dropDatabase();
  __resetRegister();
  __resetRateLimit();
});

/** What Studio keeps of a field and what it asks for (engine/lazybull/stamp.py, Book). */
class Studio {
  seals: string[] = [];
  days: string[][] = [];
  lots: Lot[][] = [];
  last: Stamped | null = null;
  constructor(readonly pass = PASS) {}
  sealed(...names: string[]) { for (const n of names) { this.seals.push(h(n)); this.days.push([]); } return this; }
  day(n: number, ...said: string[]) { this.days[n - 1].push(...said.map((row) => h(ROW(h(this.pass), this.seals[n - 1], row)))); return this; }
  link(i: number, lots = this.lots[i]) {
    let here = this.seals[i], k = 0;
    for (const [upto, at] of lots) { for (; k < upto; k++) here = h(DAY(here, this.days[i][k])); here = h(SEEN(here, at)); }
    return here;
  }
  get from() { return this.last ? read(this.last.text)!.days : NONE; }
  ask(): Ask & { v: 1 } {
    return { v: 1, pass: this.pass, from: this.from, last: this.last ? read(this.last.text)!.no : 0, seals: this.seals.slice(this.lots.length), rows: this.days.map((d, i) => d.slice(this.lots[i]?.at(-1)?.[0] ?? 0)) };
  }
  root() { return daysOf(this.seals.map((_, i) => this.link(i)), this.lots.map((l) => l.at(-1)![0])); }
  kept(got: Stamped & { at: string }) {
    this.days.forEach((d, i) => { if ((this.lots[i] ??= []).at(-1)?.[0] !== d.length) this.lots[i].push([d.length, got.at]); });
    this.last = got;
    return got;
  }
  async stamp(userId: string | null = null, at?: string) { return this.kept(await stampField(this.ask(), userId, undefined, at ? () => Date.parse(at) : undefined)); }
  /** What the register says it has instead. */
  heard({ here }: BehindError) {
    for (const [, at, grew] of here.seen) unpacked(grew).forEach((k, i) => { if (k !== null) (this.lots[i] ??= []).push([(this.lots[i].at(-1)?.[0] ?? 0) + k, at]); });
    this.seals = [...here.seals, ...this.seals.filter((s) => !here.seals.includes(s))];
    this.last = here;
  }
  twin() { const t = new Studio(this.pass); t.seals = [...this.seals]; t.days = this.days.map((d) => [...d]); t.lots = this.lots.map((l) => [...l]); t.last = this.last; return t; }
}
const unpacked = (grew: string) => grew.split(",").flatMap((one) => { const [what, many] = one.split("*"); return Array<number | null>(Number(many ?? 1)).fill(what === "-" ? null : Number(what)); });
const entries = () => client.db("lbstamp").collection("studio_register").countDocuments();
const held = (pass = PASS) => client.db("lbstamp").collection<Field>("studio_fields").findOne({ _id: h(pass) });
const caught = (p: Promise<unknown>) => p.then(() => null, (e) => e);

describe("what is signed", () => {
  it("is a text that reads back as what was written", async () => {
    const said = { no: 17, at: "2026-12-24T12:51:07Z", field: h("a"), seals: 3, chain: h("b"), days: NONE, account: { fields: 2, seals: 9 }, after: h("c") };
    expect(read(write(said))).toEqual(said);
    expect(read(write({ ...said, account: null }))).toEqual({ ...said, account: null });
    for (const bad of [write(said) + "\n", " " + write(said), write(said).replace("no 17", "no x"), write(said).replace(h("a"), h("a").toUpperCase()), ""]) expect(read(bad)).toBeNull();
  });

  it("gets the same fingerprints as Studio's engine", async () => {
    const { links, days, root, third, last } = fix.way;
    expect(await climb(await sha(SEAL(3, days[2], links[2])), third)).toBe(root);
    expect(await climb(await sha(SEAL(5, days[4], links[4])), last)).toBe(root);
    expect(daysOf(links, days)).toBe(root);
    expect(await sha("0")).toBe(links[0]);
    expect(await chain(["a", "b"])).toBe(h(h(NONE + "a") + "b"));
    expect(await linked("s", ["x", "y", "z"], [[1, "mon"], [3, "tue"]])).toBe(h(SEEN(h(DAY(h(DAY(h(SEEN(h(DAY("s", "x")), "mon")), "y")), "z")), "tue")));
    expect(h(BOTH("a", "b"))).not.toBe(h(DAY("a", "b")));
    // The key the engine's tests sign with is the one this site makes from the same seed.
    expect(stampKey()!.pub).toBe(fix.key);
    expect(await signedBy(fix.key, fix.whole.stamp.text, fix.whole.stamp.sig)).toBe(true);
    expect(await signedBy(fix.key, fix.whole.stamp.text + " ", fix.whole.stamp.sig)).toBe(false);
  });
});

describe("the register", () => {
  it("numbers its entries, puts each on the one before it and signs them", async () => {
    const mine = new Studio().sealed("a"), other = new Studio(OTHER).sealed("elsewhere");
    const one = await mine.stamp(null, "2026-12-24T12:51:07.900Z");
    const theirs = await other.stamp(null, "2026-12-24T12:51:09Z");
    const two = await mine.sealed("b", "c").day(1, "monday", "tuesday").day(2, "tuesday").stamp(null, "2026-12-24T13:00:00Z");
    const said = [one, theirs, two].map((s) => read(s.text)!);
    expect(said.map((s) => s.no)).toEqual([1, 2, 3]);
    expect([said[0].at, one.at]).toEqual(["2026-12-24T12:51:07Z", "2026-12-24T12:51:07Z"]);
    expect(said.map((s) => s.after)).toEqual([NONE, h(one.text), h(theirs.text)]);
    expect(said[2]).toMatchObject({ field: h(PASS), seals: 3, chain: await chain(mine.seals), days: mine.root(), account: null });
    for (const s of [one, theirs, two]) expect(await signedBy(fix.key, s.text, s.sig)).toBe(true);
    expect(await entryNo(2)).toMatchObject({ no: 2, text: theirs.text });
    expect(await newest()).toEqual({ no: 3, at: "2026-12-24T13:00:00Z" });
    expect(await fieldNow(h(PASS))).toEqual({ seals: 3, days: [2, 1, 0], last: 3, at: "2026-12-24T13:00:00Z" });
    for (const nobody of [PASS, h("a"), "abc", ""]) expect(await fieldNow(nobody)).toBeNull();
    expect(text(await held())).not.toContain(PASS); // only its fingerprint
  });

  it("never goes back in time, and reads its clock last", async () => {
    const mine = new Studio().sealed("a");
    await mine.stamp(null, "2026-12-24T13:00:00Z");
    expect(read((await mine.sealed("b").stamp(null, "2026-12-24T12:59:58Z")).text)!.at).toBe("2026-12-24T13:00:00Z");
    // Whoever is slow to say what they have is stamped when they have said it.
    let t = Date.parse("2026-12-24T14:00:00Z");
    const allow = async () => { t += 90_000; return true; };
    expect((await stampField(mine.day(1, "monday").ask(), null, allow, () => t)).at).toBe("2026-12-24T14:01:30Z");
  });

  it("says what it has when nothing is new, and enters nothing", async () => {
    const mine = new Studio().sealed("a", "b").day(1, "monday");
    const got = await mine.stamp();
    const e = await caught(stampField(mine.ask(), null));
    expect(e).toBeInstanceOf(BehindError);
    expect(e.here).toEqual({ text: got.text, sig: got.sig, key: got.key, seals: mine.seals, links: [mine.link(0), mine.link(1)], seen: [] });
    expect(await entries()).toBe(1);
  });

  it("only lets a field grow, and only its own Studio", async () => {
    const mine = new Studio().sealed("a", "b", "c");
    await mine.stamp();
    const ask = mine.day(2, "monday").ask();
    // A list can't lose a seal: nobody is asked what was there before. What doesn't fit on top of it is turned away.
    for (const bad of [{ rows: ask.rows.slice(1) }, { rows: [...ask.rows, []] }, { seals: [h("b")], rows: [...ask.rows, []] }]) expect(await caught(stampField({ ...ask, ...bad }, null))).toMatchObject({ message: expect.stringMatching(/seal/) });
    // Somebody who saw a proof has its seals, but not the word. They get a field of their own, and this one stays as it is.
    expect(await caught(stampField({ ...ask, pass: OTHER }, null))).toBeInstanceOf(UnknownError);
    const thief = new Studio(OTHER).sealed("a", "b", "c", "d");
    await thief.stamp();
    expect(await fieldNow(h(PASS))).toMatchObject({ seals: 3, days: [0, 0, 0], last: 1 });
    expect(read((await mine.stamp()).text)).toMatchObject({ no: 3, field: h(PASS), seals: 3, days: mine.root() });
  });

  it("works the days out itself, and stamps one story of each", async () => {
    const mine = new Studio().sealed("a", "b").day(1, "monday");
    await mine.stamp();
    const buys = mine.twin().day(1, "tuesday: buys"), sells = mine.twin().day(1, "tuesday: sells");
    const got = await buys.stamp();
    expect(read(got.text)!.days).toBe(buys.root());
    // The other story of that day, told a moment later: it hears what was stamped, and nothing is entered.
    const e = await caught(sells.stamp());
    expect(e).toBeInstanceOf(BehindError);
    expect(e.here).toMatchObject({ text: got.text, links: [buys.link(0), buys.link(1)], seen: [[2, got.at, "1,-"]] });
    // Nor does it help to begin again from nothing, or to make up where it left off.
    for (const from of [NONE, h("x"), mine.link(0)]) expect(await caught(stampField({ ...sells.ask(), from }, null))).toBeInstanceOf(BehindError);
    expect(await entries()).toBe(2);
    expect(await fieldNow(h(PASS))).toMatchObject({ seals: 2, days: [2, 0], last: 2 });
  });

  it("stamps one of many stories that come at the same moment", async () => {
    for (const round of ["new", "known"]) {
      const mine = new Studio().sealed("a").day(1, "monday");
      if (round === "known") await mine.stamp();
      const twins = Array.from({ length: 10 }, (_, k) => mine.twin().day(1, `story ${k}`));
      const before = await entries();
      const got = await Promise.allSettled(twins.map((t) => t.stamp()));
      const won = got.flatMap((g, k) => (g.status === "fulfilled" ? [k] : []));
      expect(won).toHaveLength(1);
      const said = (got[won[0]] as PromiseFulfilledResult<Stamped>).value.text;
      expect(read(said)!.days).toBe(twins[won[0]].root());
      for (const g of got) if (g.status === "rejected") expect(g.reason).toMatchObject({ message: "behind", here: { text: said } });
      expect(await entries()).toBe(before + 1);
      await client.db("lbstamp").dropDatabase();
    }
  });

  it("stamps one of many new seals that come at the same moment", async () => {
    const mine = new Studio().sealed("a");
    await mine.stamp();
    const twins = Array.from({ length: 8 }, (_, k) => mine.twin().sealed(`seal ${k}`));
    const got = await Promise.allSettled(twins.map((t) => t.stamp()));
    expect(got.filter((g) => g.status === "fulfilled")).toHaveLength(1);
    expect((await fieldNow(h(PASS)))!.seals).toBe(2);
    expect(await entries()).toBe(2);
  });

  it("tells a Studio that is behind what came when, and lets it go on from there", async () => {
    const mine = new Studio().sealed("a", "b").day(1, "monday");
    await mine.stamp(null, "2026-12-21T22:00:00Z");
    const old = mine.twin(); // a backup of this evening
    await mine.day(1, "tuesday").stamp(null, "2026-12-22T22:00:00Z");
    await new Studio(OTHER).sealed("elsewhere").stamp();
    await mine.sealed("c").day(2, "wednesday").day(1, "wednesday").stamp(null, "2026-12-23T22:00:00Z");
    old.day(1, "tuesday", "wednesday", "thursday").day(2, "wednesday");
    const e = await caught(old.stamp());
    expect(e.here).toMatchObject({ text: mine.last!.text, seals: mine.seals, links: [0, 1, 2].map((i) => mine.link(i)), seen: [[2, "2026-12-22T22:00:00Z", "1,-"], [4, "2026-12-23T22:00:00Z", "1*2,0"]] });
    expect(e.here).not.toHaveProperty("more");
    old.heard(e);
    old.days[2] = [];
    expect(read((await old.stamp()).text)).toMatchObject({ no: 5, seals: 3, days: old.root() });
    expect(await fieldNow(h(PASS))).toMatchObject({ days: [4, 1, 0] });
    // A Mac with nothing but the word gets everything.
    expect((await caught(stampField({ pass: PASS, from: NONE, last: 0, seals: [], rows: [] }, null))).here.seen.map((x: unknown[]) => x[0])).toEqual([1, 2, 4, 5]);
  });

  it("tells a long past in parts", async () => {
    const mine = new Studio().sealed("a");
    await mine.stamp();
    const register = client.db("lbstamp").collection("studio_register"), first = (await register.findOne({}))!;
    await client.db("lbstamp").collection("studio_fields").updateOne({}, { $set: { last: 5 } });
    const half = "1".repeat(BACK / 2);
    await register.insertMany([2, 3, 4, 5].map((no) => ({ ...first, _id: no as never, grew: half })));
    const ask = { pass: PASS, from: NONE, last: 0, seals: [], rows: [] };
    const one = (await caught(stampField(ask, null))).here, two = (await caught(stampField({ ...ask, last: one.seen.at(-1)[0] }, null))).here;
    expect([one.more, one.seen.map((x: unknown[]) => x[0]), two.more, two.seen.map((x: unknown[]) => x[0])]).toEqual([true, [1, 2, 3], undefined, [4, 5]]);
  });

  it("makes up for an entry that was never written", async () => {
    const mine = new Studio().sealed("a").day(1, "monday");
    await mine.stamp(null, "2026-12-21T22:00:00Z");
    mine.day(1, "tuesday");
    // The field has grown, and then the server went away.
    const real = Collection.prototype.insertOne;
    const spy = vi.spyOn(Collection.prototype, "insertOne").mockImplementation(function (this: Collection, ...a: Parameters<typeof real>) {
      return this.collectionName === "studio_register" ? Promise.reject(new Error("gone")) : real.apply(this, a);
    } as typeof real);
    await expect(mine.stamp(null, "2026-12-22T22:00:00Z")).rejects.toThrow("gone");
    spy.mockRestore();
    expect(await entries()).toBe(1);
    // It is entered now, with the time at which it had been told.
    const e = await caught(stampField(mine.ask(), null, undefined, () => Date.parse("2026-12-23T09:00:00Z")));
    expect(e.here.seen).toEqual([[2, "2026-12-22T22:00:00Z", "1"]]);
    mine.heard(e);
    expect(read(e.here.text)).toMatchObject({ no: 2, at: "2026-12-23T09:00:00Z", days: mine.root() });
    expect(await fieldNow(h(PASS))).toMatchObject({ days: [2], last: 2, at: "2026-12-22T22:00:00Z" });
    await mine.day(1, "wednesday").stamp();
    expect(await entries()).toBe(3);
  }, 30_000); // it really waits

  it("writes what a field got in as few letters as it takes", () => {
    for (const [grew, short] of [[[1], "1"], [[1, 1, 1, null, 12, 0, 0], "1*3,-,12,0*2"], [[null, null], "-*2"], [Array(500).fill(1), "1*500"]] as [(number | null)[], string][]) {
      expect(packed(grew)).toBe(short);
      expect(unpacked(short)).toEqual(grew);
    }
  });

  it("keeps little of a field, however many seals it has, and however often it asks", async () => {
    const size = async (name: string) => (await client.db("lbstamp").collection(name).aggregate([{ $group: { _id: null, most: { $max: { $bsonSize: "$$ROOT" } } } }]).toArray())[0].most as number;
    const big = new Studio(), t = Date.parse("2026-12-01T22:00:00Z"), evening = (k: number) => new Date(t + k * 86_400_000).toISOString();
    for (let k = 0; k < MAX_SEALS; k += NEW_SEALS) await big.sealed(...Array.from({ length: NEW_SEALS }, (_, i) => `seal ${k + i}`)).stamp(null, evening(0));
    expect(await caught(stampField(new Studio().sealed("one too many").ask(), null))).toBeInstanceOf(BehindError);
    expect(await caught(stampField(big.twin().sealed("one too many").ask(), null))).toMatchObject({ message: expect.stringMatching(/500 seals/) });
    for (let i = 1; i <= MAX_SEALS; i++) big.day(i, "monday");
    await big.stamp(null, evening(1));
    expect(await size("studio_register")).toBeLessThan(1200);
    expect(await size("studio_fields")).toBeLessThan(100_000);
    // The worst there can be: no two neighbours alike.
    for (let i = 1; i <= MAX_SEALS; i++) if (i % 2) big.day(i, "tuesday");
    await big.stamp(null, evening(2));
    expect(await size("studio_register")).toBeLessThan(2200);
    expect(await fieldNow(h(PASS))).toMatchObject({ seals: MAX_SEALS, days: Array.from({ length: MAX_SEALS }, (_, i) => 2 - (i % 2)) });
  }, 30_000);

  it("enters a field so many times a day, and then no more until the day is over", async () => {
    const mine = new Studio().sealed("a"), t = Date.parse("2026-12-21T22:00:00Z"), at = (k: number) => new Date(t + 1000 * k).toISOString();
    for (let k = 0; k < A_DAY; k++) await mine.day(1, `row ${k}`).stamp(null, at(k));
    expect(await caught(mine.twin().day(1, "one more").stamp(null, at(A_DAY)))).toBeInstanceOf(BusyError);
    expect(await entries()).toBe(A_DAY);
    // Asking where it stands costs nothing, another field isn't held up by it, and a day after the first of them there is room again.
    expect(await caught(stampField(mine.ask(), null, undefined, () => t + 200_000))).toBeInstanceOf(BehindError);
    await new Studio(OTHER).sealed("elsewhere").stamp(null, at(A_DAY));
    await mine.day(1, "tomorrow").stamp(null, new Date(t + 86_400_000).toISOString());
    expect(await fieldNow(h(PASS))).toMatchObject({ days: [A_DAY + 1], last: A_DAY + 2 });
  }, 30_000);

  it("answers just as Studio's engine takes it, request by request", async () => {
    let behind = 0;
    for (const ask of fix.asks) {
      expect(asked(ask.body)).not.toEqual(expect.any(String));
      const got = await stampField(ask.body, null, undefined, () => Date.parse(ask.at)).catch((e) => { behind++; return (e as BehindError).here; });
      expect(got).toEqual(ask.got); // to the last letter, the signature too
    }
    expect(behind).toBe(1);
    expect((await fieldNow(read(fix.whole.stamp.text)!.field))!.days).toEqual([29, 29, 30]);
  });

  it("stays one chain when many ask at once", async () => {
    const got = await Promise.all(Array.from({ length: 24 }, (_, k) => new Studio(h(`word ${k}`)).sealed(`f${k}`).stamp()));
    expect(got.map((s) => read(s.text)!.no).sort((a, b) => a - b)).toEqual(Array.from({ length: 24 }, (_, k) => k + 1));
    let before = NONE;
    for (let no = 1; no <= 24; no++) {
      const e = (await entryNo(no))!;
      expect(read(e.text)!.after).toBe(before);
      before = h(e.text);
    }
  });

  it("says how many fields an account has, and never whose it is", async () => {
    const ada = "507f1f77bcf86cd799439011";
    const mine = new Studio().sealed("a", "b");
    const first = read((await mine.stamp(ada)).text)!;
    const second = read((await new Studio(OTHER).sealed("second").stamp(ada)).text)!;
    expect(first.account).toEqual({ fields: 1, seals: 2 });
    expect(second.account).toEqual({ fields: 2, seals: 3 });
    // Signed out later, or signed in as somebody else: the field stays with the account it began with.
    expect(read((await mine.sealed("c").stamp(null)).text)!.account).toEqual({ fields: 2, seals: 4 });
    expect(read((await mine.sealed("d").stamp("507f1f77bcf86cd799439012")).text)!.account).toEqual({ fields: 2, seals: 5 });
    // Nothing in the register is the same for both of them, so nobody can put one person's fields together.
    const all = await client.db("lbstamp").collection("studio_register").find({}).toArray();
    expect(text(all)).not.toContain(ada);
    expect(all.map((e) => Object.keys(e).sort().join())).toEqual(Array(4).fill("_id,at,field,grew,key,seen,sig,text"));
  });
});

describe("/api/studio/stamp", () => {
  const post = (body: unknown, ip = "203.0.113.7") => POST(new Request("http://x/api/studio/stamp", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body), headers: { "x-real-ip": ip } }));
  const get = (q = "", ip = "203.0.113.7") => GET(new Request(`http://x/api/studio/stamp${q}`, { headers: { "x-real-ip": ip } }));

  it("stamps without an account, and shows its key and its entries to anybody", async () => {
    const res = await post(new Studio().sealed("a").ask());
    expect(res.status).toBe(200);
    const got = await res.json();
    expect(got).toMatchObject({ ok: true, key: fix.key });
    expect(await (await get()).json()).toMatchObject({ ok: true, key: fix.key, newest: { no: 1 } });
    const one = await get("?no=1");
    expect(await one.json()).toMatchObject({ ok: true, text: got.text });
    expect(one.headers.get("cache-control")).toContain("immutable"); // an entry never changes
    expect(await (await get(`?field=${h(PASS)}`)).json()).toEqual({ ok: true, seals: 1, days: [0], last: 1, at: got.at });
    for (const q of ["?no=2", "?no=x", "?no=-1", "?field=abc", `?field=${h("b")}`]) {
      const none = await get(q);
      expect([none.status, none.headers.get("cache-control")]).toEqual([404, "no-store"]);
    }
  });

  it("turns away what is not a stamp request, with one short reason", async () => {
    const a = new Studio().sealed("a").ask();
    const long = (n: number) => Array.from({ length: n }, (_, k) => h(String(k)));
    const bad = [{}, [], null, 7, { ...a, more: 1 }, { ...a, v: 2 }, { ...a, code: "class X" }, { ...a, pass: undefined }, { ...a, from: "x" }, { ...a, last: -1 }, { ...a, last: 1.5 }, { ...a, seals: ["x"] }, { ...a, seals: h("a") }, { ...a, rows: [] }, { ...a, rows: [["x"]] }, { ...a, rows: ["x"] },
      { ...a, seals: [h("a"), h("a")], rows: [[], []] }, { ...a, seals: long(NEW_SEALS + 1), rows: [] }];
    for (const [k, b] of bad.entries()) {
      const res = await post(b, `198.51.100.${k}`);
      expect([res.status, (await res.text()).length < 200]).toEqual([400, true]);
    }
    expect(asked({ ...a, rows: [long(MAX_DAYS + 1)] })).toEqual(expect.any(String));
    expect(asked({ ...a, rows: Array.from({ length: MAX_SEALS + 1 }, () => []) })).toEqual(expect.any(String));
    expect(await entries()).toBe(0);
    // A megabyte of nothing gets a line back, not a list of everything that is wrong with it.
    const zeros = await post(`{"v":1,"seals":[${"0,".repeat(400_000)}0]}`, "198.51.100.99");
    expect([zeros.status, (await zeros.text()).length < 200]).toEqual([400, true]);
    expect((await post("x".repeat(1_000_000), "198.51.100.98")).status).toBe(413);
  });

  it("tells a Studio that is behind, and one that has another register's stamps", async () => {
    const mine = new Studio().sealed("a").day(1, "monday");
    const got = await (await post(mine.ask())).json(); // and it never arrived
    const res = await post(mine.day(1, "tuesday").ask());
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ ok: false, error: "behind", text: got.text, sig: got.sig, key: got.key, seals: mine.seals, links: [mine.link(0, [[1, got.at]])], seen: [[1, got.at, "1"]] });
    const lost = await post({ ...mine.ask(), pass: OTHER, from: h("somewhere"), last: 9 });
    expect([lost.status, (await lost.json()).error]).toEqual([409, "unknown"]);
  });

  it("can't be stopped for everybody by one who asks all the time", async () => {
    const mine = new Studio().sealed("a");
    expect((await post(mine.ask(), "192.0.2.1")).status).toBe(200);
    // One address, one network with a new address for every request, and one line that has 65,536 such networks.
    for (const [ip, most] of [[() => "198.51.100.1", 12], [(k: number) => `2001:db8:1:2:${k.toString(16)}::1`, 12], [(k: number) => `2001:db8:2:${k.toString(16)}::1`, 60]] as [(k: number) => string, number][]) {
      const got = [];
      for (let k = 0; k < 400; k++) got.push((await post("{}", ip(k))).status);
      expect(got.filter((s) => s !== 429)).toHaveLength(most);
    }
    // First stamps of made-up fields are rarer still: three from one address, twelve from one line.
    const first = async (k: number, ip: string) => (await post(new Studio(h(`flood ${k}`)).sealed("x").ask(), ip)).status;
    const from = async (at: number, ip: (k: number) => string) => { const got = []; for (let k = 0; k < 40; k++) got.push(await first(at + k, ip(k))); return got.filter((s) => s === 200).length; };
    expect([await from(1000, () => "198.51.100.2"), await from(2000, (k) => `2001:db8:3:${k.toString(16)}::1`)]).toEqual([3, 12]);
    // Many addresses that make up new fields use up what new fields have, and many that ask where theirs stands use up
    // what that has. Nobody's days wait for either.
    const flood: number[] = [], asks: number[] = [];
    for (let k = 0; k < 340; k++) flood.push(await first(k, `10.${k >> 8}.${k & 255}.1`));
    expect(flood.filter((s) => s === 200)).toHaveLength(300 - 1 - 3 - 12);
    for (let k = 0; k < 1100; k++) asks.push((await post({ ...new Studio(h("flood 0")).ask(), from: h("x") }, `10.${8 + (k >> 8)}.${k & 255}.1`)).status);
    expect([asks.filter((s) => s === 409).length, asks.at(-1)]).toEqual([1000, 429]);
    const again = await caught(stampField(mine.ask(), null));
    mine.heard(again);
    expect((await post(mine.day(1, "monday").ask(), "192.0.2.1")).status).toBe(200);
  }, 60_000);

  it("counts an IPv6 network as one, and the wider one around it too", () => {
    const same = ["2001:db8:1:2::1", "2001:db8:1:2:ffff:ffff:ffff:ffff", "2001:0db8:0001:0002::", "2001:DB8:1:2:3:4:5:6%en0"];
    for (const ip of same) expect(networks(ip)).toEqual(["2001:db8:1:2::/64", "2001:db8:1::/48"]);
    expect(networks("2001:db8:1:3::1")).toEqual(["2001:db8:1:3::/64", "2001:db8:1::/48"]);
    expect([networks("::1"), networks("fe80::1")]).toEqual([["0:0:0:0::/64", "0:0:0::/48"], ["fe80:0:0:0::/64", "fe80:0:0::/48"]]);
    expect([networks("::ffff:203.0.113.7"), networks("203.0.113.7"), networks("unknown")]).toEqual([["203.0.113.7", null], ["203.0.113.7", null], ["unknown", null]]);
  });

  it("says that it isn't ready while there is no key", async () => {
    process.env.STUDIO_STAMP_KEY = "";
    try {
      expect((await post(new Studio().sealed("a").ask())).status).toBe(503);
      expect((await get()).status).toBe(503);
    } finally {
      process.env.STUDIO_STAMP_KEY = fix.seed;
    }
  });
});

describe("a proof", () => {
  const touched = (change: (p: Made) => void, from = fix.one) => {
    const p = structuredClone(from);
    change(p);
    return check(text(p), [fix.key]);
  };

  it("checks out, with only the texts and this site's key", async () => {
    const got = await check(text(fix.one), ["A".repeat(43), fix.key]);
    expect(got.stamp).toMatchObject({ seals: 3, account: null });
    expect(got.seals).toHaveLength(1);
    const s = got.seals[0];
    expect(s).toMatchObject({ n: 2, rules: null, end: null, hides: true, count: 29, first: "2026-08-03T18:00:03Z", early: fix.studio[1].early, card: { strategy: "Cross", symbol: "AAA", start: "2026-08-03" } });
    expect(s.rows).toHaveLength(28); // the newest one is held back
    expect(text(fix.one)).not.toContain("on_bar");
    // The newest order can't be read off its fingerprint either, by trying all there are.
    const tries = Array.from({ length: 2001 }, (_, k) => h(ROW(s.hash, fix.one.field[1], `2026-09-11,${k - 1000}`)));
    expect(tries).not.toContain(fix.one.seals[0].next);
  });

  it("shows the rules only when their owner put them in", async () => {
    const got = await check(text(fix.whole), [fix.key]);
    expect(got.seals.map((s) => s.n)).toEqual([1, 2, 3]);
    expect(got.seals.map((s) => s.end)).toEqual([null, null, { why: "buried", date: "2026-09-11" }]);
    expect(got.seals[2]).toMatchObject({ hides: false, count: 30 });
    expect(got.seals[0].rules).toMatchObject({ params: { fast: 2, slow: 4 } });
    expect(got.seals[0].rules!.code).toContain("on_bar");
  });

  it("falls when anything in it was touched", async () => {
    await expect(check("{}", [fix.key])).rejects.toThrow(/not a seal file/);
    await expect(check("hello", [fix.key])).rejects.toThrow(NoProof);
    await expect(check(text(fix.one), ["A".repeat(43)])).rejects.toThrow(/not signed by lazybull/);
    await expect(touched((p) => { p.stamp.text = p.stamp.text.replace("22:10:00", "17:00:03"); })).rejects.toThrow(/not signed/);
    await expect(touched((p) => { p.seals[0].card = p.seals[0].card.replace('"claim":', '"claim":1'); })).rejects.toThrow(/changed after it was sealed/);
    await expect(touched((p) => { p.seals[0].rows[4] = p.seals[0].rows[4].replace(/,(-?\d*),/, ",500,"); })).rejects.toThrow(/not the ones that were stamped/);
    // A late order can't be told to have come earlier, nor left out.
    await expect(touched((p) => { expect(p.seals[0].seen[13]).toEqual([14, "2026-08-20T22:00:05Z"]); p.seals[0].seen[13] = [14, "2026-08-19T22:00:05Z"]; })).rejects.toThrow(/not the ones/);
    await expect(touched((p) => { p.seals[0].seen.splice(5, 1); })).rejects.toThrow(/not the ones/);
    await expect(touched((p) => { p.seals[0].rows.splice(3, 1); })).rejects.toThrow(/never stamped/);
    await expect(touched((p) => { p.seals[0].next = null; })).rejects.toThrow(/never stamped/);
    await expect(touched((p) => { p.seals[0].next = h("something better"); })).rejects.toThrow(/not the ones/);
    // Hiding one of the other seals breaks the list the stamp is about.
    await expect(touched((p) => { p.field.splice(0, 1); p.seals[0].n = 1; })).rejects.toThrow(/other seals/);
    await expect(touched((p) => { p.field.pop(); })).rejects.toThrow(/other seals/);
    await expect(touched((p) => { p.seals[1].closed = p.seals[1].closed!.replace("on_bar", "on_baz"); }, fix.whole)).rejects.toThrow(/not the code/);
    // The salt is part of the day, and so is its place in the list of seals.
    await expect(touched((p) => { p.seals[0].rows[4] = p.seals[0].rows[4].replace(/.$/, (c) => (c === "0" ? "1" : "0")); })).rejects.toThrow(/not the ones/);
    await expect(touched((p) => { p.seals[0].way = [...p.seals[0].way].reverse(); })).rejects.toThrow(/not the ones/);
    await expect(touched((p) => { p.seals.push(p.seals[0]); })).rejects.toThrow(/twice/);
    for (const break_ of [(p: Made) => { p.seals = []; }, (p: Made) => { p.seals[0].n = 9; }, (p: Made) => { p.seals[0].seen = []; }, (p: Made) => { p.seals[0].seen.reverse(); }, (p: Made) => { p.seals[0].way = ["x"]; }, (p: Made) => { (p as { stamp?: unknown }).stamp = undefined; }]) await expect(touched(break_)).rejects.toThrow(/damaged/);
  });

  /** A proof made by hand, by somebody who has everything stamped that they like. */
  async function forged(card: Record<string, unknown>, lots: [at: string, ...rows: string[]][], more: Partial<Made["seals"][0]> = {}) {
    await client.db("lbstamp").dropDatabase();
    const c = text({ ...JSON.parse(fix.one.seals[0].card), prev: null, ...card }), mine = new Studio(), salt = "0".repeat(32);
    const rows = lots.flatMap(([, ...r]) => r.map((x) => `${x},${salt}`));
    mine.sealed(c);
    let got: Stamped | null = null;
    for (const [at, ...r] of lots) got = await mine.day(1, ...r.map((x) => `${x},${salt}`)).stamp(null, at);
    return check(text({ lazybull: "proof 1", made: "", field: mine.seals, stamp: { text: got!.text, sig: got!.sig, key: got!.key }, seals: [{ n: 1, card: c, rows, next: null, seen: mine.lots[0], way: [], ...more }] }), [fix.key]);
  }

  it("doesn't take what Studio would never write", async () => {
    const first: [string] = ["2026-08-03T18:00:00Z"], evening = "2026-08-03T22:00:00Z";
    expect((await forged({}, [first, [evening, "2026-08-03,1000"]])).seals[0].rows).toEqual([{ date: "2026-08-03", wants: 1000 }]);
    // Orders for more than everything, a day that isn't over yet, days in the wrong order, one on a Saturday, and nonsense.
    await expect(forged({}, [first, [evening, "2026-08-03,1001"]])).rejects.toThrow(/more than its whole account/);
    await expect(forged({}, [["2026-08-03T18:00:00Z", "2026-08-03,1000"]])).rejects.toThrow(/before it was over/);
    await expect(forged({}, [first, [evening, "2026-08-03,1000", "2027-08-03,0"]])).rejects.toThrow(/before it was over/);
    await expect(forged({}, [first, ["2026-08-07T22:00:00Z", "2026-08-05,1000", "2026-08-04,0"]])).rejects.toThrow(/out of order/);
    await expect(forged({}, [first, ["2026-08-07T22:00:00Z", "2026-07-31,1000"]])).rejects.toThrow(/out of order/);
    for (const row of ["2026-08-01,1000", "2026-08-04,1e3", "2026-08-04,+1", "2026-13-04,0", "2026-08-04", "2026-08-04,-0"]) await expect(forged({}, [first, ["2026-08-09T22:00:00Z", row]])).rejects.toThrow(/can’t be read/);
    // An end is the last thing there is, on its last day, and has nothing behind it.
    const ended = await forged({}, [first, [evening, "2026-08-03,1000", "2026-08-03,broke"]]);
    expect(ended.seals[0]).toMatchObject({ end: { why: "broke", date: "2026-08-03" }, count: 2 });
    await expect(forged({}, [first, ["2026-08-05T22:00:00Z", "2026-08-03,1000", "2026-08-03,broke", "2026-08-04,0"]])).rejects.toThrow(/can’t be read/);
    await expect(forged({}, [first, ["2026-08-05T22:00:00Z", "2026-08-03,1000", "2026-08-04,buried"]])).rejects.toThrow(/doesn’t end where/);
    expect((await forged({}, [["2026-08-03T18:00:00Z", "2026-08-03,back"]])).seals[0].end).toEqual({ why: "back", date: "2026-08-03" });
  });

  it("can't be made of what somebody else had stamped", async () => {
    // Somebody opens Ada's file, and every evening sends her newest print to a field of their own, a moment after her. When she
    // shows her orders later, they fit those prints. But a print belongs to one field and one seal.
    const card = (strategy: string) => text({ ...JSON.parse(fix.one.seals[0].card), prev: null, strategy }), salt = "0".repeat(32);
    const ada = new Studio().sealed(card("Ada")), copy = new Studio(OTHER).sealed(card("Mine")), same = new Studio(h("third")).sealed(card("Ada")), rows = [`2026-08-03,1000,${salt}`, `2026-08-04,,${salt}`];
    for (const s of [ada, copy, same]) await s.stamp(null, "2026-08-03T18:00:00Z");
    for (const [k, row] of rows.entries()) {
      await ada.day(1, row).stamp(null, `2026-08-0${3 + k}T22:00:00Z`);
      for (const thief of [copy, same]) { thief.days[0].push(ada.days[0][k]); await thief.stamp(null, `2026-08-0${3 + k}T22:00:01Z`); }
    }
    const proof = (s: Studio, name: string) => check(text({ lazybull: "proof 1", made: "", field: s.seals, stamp: s.last, seals: [{ n: 1, card: card(name), rows, next: null, seen: s.lots[0], way: [] }] }), [fix.key]);
    await expect(proof(ada, "Ada")).resolves.toMatchObject({ seals: [{ count: 2 }] });
    for (const [s, name] of [[copy, "Mine"], [same, "Ada"]] as const) await expect(proof(s, name)).rejects.toThrow(/not the ones that were stamped/);
  });

  it("knows a market by one name, and a strategy by the name of its class", async () => {
    const seal = (card: Record<string, unknown>) => forged(card, [["2026-08-03T18:00:00Z"]]);
    for (const symbol of ["BTCUSD", "BTC", "BTC-USDT", "ethusd", "ADA", "A B", "", "SPY; DROP"]) await expect(seal({ symbol }), symbol).rejects.toThrow(/can’t be read/);
    for (const symbol of ["BTC-USD", "ADA-USD", "BRK.B", "SPY"]) await expect(seal({ symbol })).resolves.toBeTruthy();
    // The page's own list of coins is the one the prices go by.
    for (const s of ["BTC", "ETHUSD", "SOL-USDT", "LINK", "XRP-USD", "ADA/USD", "UNI", "SPY", "BTCX", "DOGEUSDT", "BCH-USD", "LTC", "AVAX"]) if (coinHere(s)) expect(named(s)).toBe(/^[A-Z]+-USD$/.test(s));
    // No name reads like a sentence of this page, not even with letters that look like a blank or a full stop.
    for (const strategy of ["It was.", "Cross on SPY", "", "1st", "x".repeat(81), "It\u3164was", "Itꓸwas", "Stamped\uffa0in\uffa0time", "Aʹ"]) { expect(nameable(strategy), strategy).toBe(false); await expect(seal({ strategy })).rejects.toThrow(/can’t be read/); }
    for (const strategy of ["Größe_2", "रणनीति", "กลยุทธ์", "動量策略", "x".repeat(80)]) { expect(nameable(strategy), strategy).toBe(true); await expect(seal({ strategy })).resolves.toBeTruthy(); }
    for (const costs of [{ fee_bps: -50, slippage_bps: 2 }, { fee_bps: 3, slippage_bps: -2 }, {}]) await expect(seal({ costs })).rejects.toThrow(/can’t be read/);
    // A promise that no chart could draw. An honest one is far below that.
    const promise = JSON.parse(fix.one.seals[0].card).promise, high = [...promise.high.slice(0, -1), 100_001];
    await expect(seal({ promise: { ...promise, high } })).rejects.toThrow(/can’t be read/);
    await expect(seal({ start: "2026-08-02" })).rejects.toThrow(/can’t be read/); // a Sunday
    await expect(seal({ prev: h("a seal that isn't here") })).rejects.toThrow(/doesn’t follow/);
  });
});

describe("the account", () => {
  const COSTS = { fee_bps: 3, slippage_bps: 2 };
  type Told = Record<number, number>;
  const days = (n: number, all = false) => Array.from({ length: 2 * n }, (_, i) => new Date(Date.UTC(2026, 0, 5 + i)).toISOString().slice(0, 10)).filter((d) => all || ![0, 6].includes(new Date(d).getUTCDay())).slice(0, n);
  /** A market that goes its way: always the same one for the same seed. */
  const market = (n: number, from = 400, seed = 7, all = false): Bar[] => {
    let x = seed, px = from;
    const next = () => (x = (x * 16807) % 2147483647) / 2147483647 - 0.5;
    return days(n, all).map((d) => { const o = all ? px : px * (1 + 0.012 * next()); px = o * (1 + 0.03 * next()); return [d, o, px]; });
  };
  const flat = { step: 7, draws: 1, low: Array(200).fill(-1000), mid: Array(200).fill(0), high: Array(200).fill(1000), fall: 5000 };
  /** A seal with an order after some of its days, each stamped `wait` milliseconds after that day was over. */
  const seal = (dates: string[], told: Told, { wait = () => 3_600_000, symbol = "SPY", end = null, hides = false, promise = flat, first = 0 }: { wait?: (k: number) => number; symbol?: string; end?: SealChecked["end"]; hides?: boolean; promise?: typeof flat; first?: number } = {}): SealChecked => {
    const coin = isCrypto(symbol), rows = dates.map((date, k) => ({ date, wants: told[k] ?? null })), all = rows.length + (end || hides ? 1 : 0);
    const lots = [{ upto: 0, at: first || closeOf(dates[0], coin) - 3_600_000 }];
    let t = 0;
    for (let k = 0; k < all; k++) {
      const d = k < rows.length ? dates[k] : end ? dates[rows.length - 1] : days(600).find((x) => x > dates[rows.length - 1])!;
      t = Math.max(t, closeOf(d, coin) + wait(k));
      if (lots[lots.length - 1].at === t) lots[lots.length - 1].upto = k + 1; else lots.push({ upto: k + 1, at: t });
    }
    return { n: 1, hash: h("x"), rows, end, count: all, hides, lots, first: "", early: (closeOf(dates[0], coin) - lots[0].at) / 1000, rules: null, card: { start: dates[0], symbol, costs: COSTS, promise } as unknown as SealChecked["card"] };
  };
  const dates = (bars: readonly Bar[]) => bars.map((b) => b[0]).filter((d) => ![0, 6].includes(new Date(d).getUTCDay()));
  const sum = (d: { account: number }[] | null) => d![d!.length - 1].account;

  it("is the one Studio has, to a hundredth of a thousandth, when nothing came late", async () => {
    const got = await check(text(fix.clean.proof), [fix.key]);
    for (const [i, s] of got.seals.entries()) {
      const mine = follow(s, barsFrom(fix.clean.bars))!, own = fix.clean.studio[i];
      expect(mine.map((d) => d.date)).toEqual(own.dates);
      mine.forEach((d, k) => { expect(Math.abs(d.account - own.path[k])).toBeLessThan(0.05); expect(Math.abs(1000 * d.held - own.held[k])).toBeLessThan(1); });
      expect(mine.every((d) => d.inTime)).toBe(true);
      expect(Math.max(...mine.map((d) => Math.abs(d.account)))).toBeGreaterThan(5);
    }
  });

  it("lets an order that came late count from when it came", async () => {
    const got = await check(text(fix.whole), [fix.key]), bars = barsFrom(fix.bars);
    for (const [i, s] of got.seals.entries()) {
      const mine = follow(s, bars)!;
      expect(mine.map((d) => (d.inTime ? "1" : "0")).join("")).toBe(fix.studio[i].seen.slice(0, mine.length)); // the app and the page mark the same days
      expect(mine.filter((d) => !d.inTime).map((d) => d.date)).toEqual(["2026-08-20"]);
      expect(mine[mine.length - 1].date).toBe("2026-09-11");
    }
    // An order that is one day late is filled one opening later, at that opening's price.
    const m = market(30), late = follow(seal(dates(m), { 3: 1000 }, { wait: (k) => (k === 3 ? 30 * 3_600_000 : 3_600_000) }), m)!;
    expect(late[4]).toMatchObject({ account: 0, inTime: false });
    expect(late[5].account).toBeCloseTo(1000 * Math.log(m[5][2] / (m[5][1] * 1.0002 * 1.0003)), 6);
  });

  it("can't be made better by knowing what comes", () => {
    // Every evening somebody waits until the next day is over, and writes down what would have been right.
    const m = market(250), right: Told = Object.fromEntries(m.slice(0, -1).map((_, k) => [k, m[k + 1][2] > m[k + 1][1] ? 1000 : -1000]));
    const could = follow(seal(dates(m), right), m)!, did = follow(seal(dates(m), right, { wait: (k) => closeOf(m[Math.min(k + 1, 249)][0]) - closeOf(m[k][0]) + 60_000 }), m)!;
    expect(sum(could)).toBeGreaterThan(1200); // had they known it in time
    expect(Math.abs(sum(did))).toBeLessThan(350); // what is left of it is chance
    expect(did.slice(1).every((d) => !d.inTime)).toBe(true);
    // Or all of it at once, a year later: then it never held anything while it counted.
    const after = follow(seal(dates(m), right, { wait: (k) => closeOf(m[249][0]) - closeOf(m[k][0]) + 60_000 }), m)!;
    expect(after.every((d) => d.account === 0 && d.held === 0)).toBe(true);
    // Nor to keep quiet about the wrong ones: say nothing in the evening, and a day later only what turned out right.
    const good = Object.fromEntries(Object.entries(right).filter(([k]) => Number(k) % 2)), hushed = follow(seal(dates(m), good, { wait: (k) => closeOf(m[Math.min(k + 1, 249)][0]) - closeOf(m[k][0]) + 60_000 }), m)!;
    expect(Math.abs(sum(hushed))).toBeLessThan(350);
    // What had been stamped in time counts in full, right or wrong.
    const wrong: Told = Object.fromEntries(Object.entries(right).map(([k, w]) => [k, -w]));
    expect(sum(follow(seal(dates(m), wrong), m))).toBeLessThan(-1200);
  });

  it("knows that an opening is over once it has begun", () => {
    const m = market(10), open = openOf(m[4][0]);
    const at = (t: number) => follow(seal(dates(m), { 3: 1000 }, { wait: (k) => (k === 3 ? t - closeOf(m[3][0]) : 3_600_000) }), m)!;
    expect(at(open - 1000)[4].held).toBeGreaterThan(0.99);
    expect(at(open)[4]).toMatchObject({ held: 0, inTime: false });
  });

  it("has a coin wait for the next midnight", () => {
    const m = market(40, 90_000, 5, true), own = dates(m);
    const s = seal(own, { 0: 1000, 4: 0 }, { symbol: "BTC-USD", wait: () => 720_000 });
    const got = follow(s, m)!, of = (d: string) => m.find((b) => b[0] === d)!;
    expect(got.map((d) => d.date)).toEqual(own); // weekdays only
    // Monday's order is stamped twelve minutes after midnight, with the day already on its way. It is filled when that day is over.
    expect(got[1]).toMatchObject({ account: 0, held: 0, inTime: true });
    expect(got[2].account).toBeCloseTo(1000 * Math.log(of(own[2])[2] / (of(own[2])[1] * 1.0002 * 1.0003)), 6);
    // Friday's is filled on Sunday.
    const sunday = m.find((b) => b[0] === "2026-01-11")!;
    expect(got[5].account - got[4].account).toBeCloseTo(1000 * Math.log((sunday[1] * 0.9998 * 0.9997) / of(own[4])[2]), 6);
    expect(got[6].account).toBe(got[5].account);
    // An hour or a day after it: the same. After that it is late.
    for (const wait of [3_600_000, 86_399_000]) expect(sum(follow(seal(own, { 0: 1000, 4: 0 }, { symbol: "BTC-USD", wait: () => wait }), m))).toBe(sum(got));
    expect(follow(seal(own, { 0: 1000 }, { symbol: "BTC-USD", wait: () => 86_400_000 }), m)![1].inTime).toBe(false);
  });

  it("begins when we heard of the seal, however old it says it is", () => {
    // A market falls for forty days and then goes nowhere much. Somebody seals a strategy that is dated back to before the fall.
    const m = market(100).map(([d, o, c], i): Bar => [d, o * 0.99 ** Math.min(i, 40), c * 0.99 ** Math.min(i, 40)]), own = dates(m).slice(0, 99);
    const heard = closeOf(m[40][0]) - 3_600_000, s = seal(own, { 40: 1000 }, { hides: true, first: heard, wait: (k) => Math.max(3_600_000, closeOf(m[40][0]) + 3_600_000 - closeOf(m[Math.min(k, 99)][0])) });
    const got = follow(s, m)!;
    expect(got[0]).toMatchObject({ date: m[40][0], account: 0, market: 0, inTime: false });
    expect(got).toHaveLength(60);
    // It has nothing to show for having sat out the fall, and the market isn't charged with it.
    expect(got.at(-1)!.market).toBeCloseTo(1000 * Math.log(m[99][2] / m[40][2]), 6);
    expect(Math.abs(sum(got) - got.at(-1)!.market)).toBeLessThan(20);
    expect(verdict(s, m)).toMatchObject({ is: "mostly", days: 59, inTime: 59 });
    // Prices that begin on that day are enough.
    expect(follow(s, m.slice(40))).toEqual(got);
    expect(follow(s, m.slice(41))).toBeNull();
  });

  it("reckons with what trading costs, whatever the seal says", () => {
    const m = market(60), told: Told = Object.fromEntries(dates(m).map((_, k) => [k, k % 2 ? 0 : 1000])), of = (costs: object) => { const s = seal(dates(m), told); return follow({ ...s, card: { ...s.card, costs } } as SealChecked, m)!; };
    expect(of({ fee_bps: 0, slippage_bps: 0 })).toEqual(of(COSTS));
    expect(sum(of({ fee_bps: 10, slippage_bps: 5 }))).toBeLessThan(sum(of(COSTS)) - 40);
    expect(costsOf({ costs: { fee_bps: 0, slippage_bps: 9 } } as SealChecked["card"])).toEqual({ slip: 0.0009, fee: 0.0003 });
  });

  it("has no days without prices that reach back to its beginning", () => {
    const m = market(60), s = seal(dates(m), { 0: 1000 });
    expect(follow(s, m.slice(1))).toBeNull();
    expect(follow(s, [])).toBeNull();
    expect(follow(s, m.slice(0, 40))).toHaveLength(40);
    expect(follow(seal([m[59][0]], {}), m.slice(0, 40))).toEqual([]);
  });

  it("ends when its end was known, and not when it says", () => {
    const m = market(30), some = dates(m).slice(0, 12), fell = { date: some[11], why: "broke" as const };
    expect(follow(seal(some, { 0: 1000 }, { end: fell }), m)!.map((d) => d.date)).toEqual(some);
    // Told five days later: until then it is held.
    const late = follow(seal(some, { 0: 1000 }, { end: fell, wait: (k) => (k === 12 ? closeOf(m[16][0]) - closeOf(m[11][0]) + 60_000 : 3_600_000) }), m)!;
    expect(late[late.length - 1].date).toBe(m[16][0]);
  });

  it("doesn't count a day whose order is held back before that day was over", () => {
    const m = market(30), some = dates(m).slice(0, 12);
    expect(follow(seal(some, { 0: 1000 }, { hides: true }), m)).toHaveLength(13);
    // Two orders on one evening, and only the one shown that fits. The day they are for is left out.
    const two = seal(some, { 0: 1000 }, { hides: true });
    two.lots = [...two.lots.slice(0, -2), { upto: 13, at: two.lots[two.lots.length - 2].at }];
    expect(follow(two, m)).toHaveLength(12);
  });

  const now = closeOf("2026-12-24");
  const register = (s: SealChecked, more: Partial<Register> = {}): Register => ({ listed: true, seals: 1, days: [s.count], last: 9, at: new Date(s.lots[s.lots.length - 1].at).toISOString(), ...more });
  const verdict = (s: SealChecked, m: readonly Bar[], r: Partial<Register> | null = {}) => judge(s, follow(s, m), m, r && register(s, r), now);

  it("gets no verdict from a register that doesn't answer", () => {
    const m = market(60), s = seal(dates(m).slice(0, 59), { 0: 1000 }, { hides: true });
    expect(verdict(s, m, null)).toMatchObject({ is: "silent", shines: false });
    expect(verdict(s, m, { listed: false })).toMatchObject({ is: "unlisted", bad: true });
    expect(verdict(s, [])).toMatchObject({ is: "priceless", shines: false, days: 0 });
    expect(verdict(s, m)).toMatchObject({ is: "was", days: 59, inTime: 59, more: 0, until: null });
  });

  it("says how much of it had been stamped in time", () => {
    const m = market(101), some = dates(m).slice(0, 100), of = (late: (k: number) => boolean) => verdict(seal(some, { 0: 1000 }, { hides: true, wait: (k) => (late(k) ? 72_000_000 : 3_600_000) }), m);
    expect(of(() => false)).toMatchObject({ is: "was", inTime: 100, shines: true });
    expect(of((k) => k === 7)).toMatchObject({ is: "mostly", inTime: 99 });
    expect(of((k) => k % 3 === 0)).toMatchObject({ is: "mostly" });
    expect(of((k) => k % 3 !== 0)).toMatchObject({ is: "late", shines: false });
    // All of it when it was over.
    expect(verdict(seal(some, { 0: 1000 }, { hides: true, wait: (k) => closeOf(m[100][0]) + 60_000 - closeOf(m[Math.min(k, 100)][0]) }), m)).toMatchObject({ is: "never", shines: false, inTime: 0 });
    // In time, all of it, but for the seal itself: its promise is younger than its first day, so here it begins a day later.
    expect(verdict(seal(some, {}, { hides: true, first: closeOf(some[0]) + 60_000 }), m)).toMatchObject({ is: "mostly", days: 99, inTime: 99 });
  });

  it("finds days that were left out", () => {
    const m = market(120), some = dates(m).slice(0, 60);
    expect(verdict(seal(some, {}, { end: { date: some[59], why: "buried" } }), m, { days: [75] })).toMatchObject({ is: "cut", bad: true, more: 14 });
    // One that has ended is over, and doesn't shine. Nothing speaks against it.
    expect(verdict(seal(some, {}, { end: { date: some[59], why: "buried" } }), m)).toMatchObject({ is: "was", until: null, bad: false, shines: false });
    // The field went on for weeks, and this seal, which hasn't ended, didn't.
    const s = seal(some, { 0: 1000 }, { hides: true });
    // That is no proof of anything: its code can't go on, or somebody stopped it while it was losing. Its mark doesn't shine.
    expect(verdict(s, m, { at: new Date(closeOf(m[90][0]) + 3_600_000).toISOString() })).toMatchObject({ is: "stops", bad: false, shines: false });
    expect(verdict(s, m, { at: new Date(closeOf(m[62][0]) + 3_600_000).toISOString() })).toMatchObject({ is: "was" });
    // An old file of one that went on is only old.
    expect(verdict(s, m, { days: [100], at: new Date(closeOf(m[99][0]) + 3_600_000).toISOString() })).toMatchObject({ is: "was", until: m[60][0], more: 39, bad: false, shines: false });
  });

  it("doesn't let a seal shine that its field left behind on its first day", () => {
    const m = market(120), own = dates(m), at = (k: number) => ({ at: new Date(closeOf(m[k][0]) + 3_600_000).toISOString() });
    // Nothing of it but the seal, or the seal and one order that is held back.
    for (const s of [{ ...seal([own[0]], {}), rows: [], count: 0, lots: [{ upto: 0, at: closeOf(own[0]) - 3_600_000 }] }, { ...seal([own[0]], {}), rows: [], count: 1, hides: true }] as SealChecked[]) {
      expect(verdict(s, m.slice(0, 1), at(0))).toMatchObject({ is: "sealed", shines: true });
      expect(verdict(s, m, at(s.count + 1))).toMatchObject({ is: "sealed" });
      expect(verdict(s, m, at(40))).toMatchObject({ is: "stops", bad: false, shines: false });
      // Also where this site has no prices, or none that reach back so far. The calendar will do then.
      for (const none of [[], m.slice(20)]) {
        expect(verdict(s, none, at(40))).toMatchObject({ is: "stops", shines: false });
        expect(verdict(s, none, at(s.count + 1)).is).not.toBe("stops");
      }
    }
    // One with days, and no prices to hold them against.
    const some = seal(own.slice(0, 20), { 0: 1000 }, { hides: true });
    expect([verdict(some, [], at(20)).is, verdict(some, [], at(22)).is, verdict(some, [], at(40)).is, verdict(some, m.slice(5), at(20)).is]).toEqual(["priceless", "priceless", "stops", "priceless"]);
    // Whoever dates a seal back hasn't left out the days before anybody had heard of it.
    const back = seal(own.slice(30, 60), { 0: 1000 }, { hides: true, first: closeOf(own[29]) + 3_600_000 });
    Object.assign(back, { card: { ...back.card, start: own[0] }, early: (closeOf(own[0]) - back.lots[0].at) / 1000 });
    expect(verdict(back, m)).toMatchObject({ is: "mostly", bad: false });
  });

  it("doesn't let a broken promise go on", () => {
    const m = market(120).map(([d, o, c], i): Bar => [d, o * 0.996 ** i, c * 0.996 ** i]), promise = { ...flat, fall: 100 };
    const on = seal(dates(m).slice(0, 119), { 0: 1000 }, { promise, hides: true }), road = follow(on, m)!, broke = brokeOn(promise, road)!;
    expect(broke).toBeGreaterThan(5);
    expect(verdict(on, m)).toMatchObject({ is: "went on", bad: true, broke });
    // One order late before it was that far, and it may have looked different in Studio. That is said, and its mark doesn't shine.
    const lateOn = (day: number) => verdict(seal(dates(m).slice(0, 119), { 0: 1000 }, { promise, hides: true, wait: (k) => (k === day ? 72_000_000 : 3_600_000) }), m);
    expect(lateOn(5)).toMatchObject({ is: "mostly", bad: false, broke, shines: false });
    // Weeks after it broke, a late one takes nothing of that back.
    expect(lateOn(90)).toMatchObject({ is: "went on", bad: true, broke });
    const ended = seal(dates(m).slice(0, broke + 1), { 0: 1000 }, { promise, end: { date: m[broke][0], why: "broke" } });
    expect(verdict(ended, m)).toMatchObject({ is: "was", bad: false, broke, shines: false });
    // A little below the line is no sign of anything: a payout that came a day late looks like this. It is said, and no more.
    const still = m.map(([d, o, c], i): Bar => (i > broke ? [d, m[broke][2], m[broke][2]] : [d, o, c])), below = (by: number) => ({ ...promise, fall: lineAt(promise, "mid", broke) - road[broke].account - by });
    for (const by of [1, 20 + broke]) expect(verdict(seal(dates(m).slice(0, 119), { 0: 1000 }, { promise: below(by), hides: true }), still)).toMatchObject({ is: "was", bad: false, broke: expect.any(Number), shines: false });
    expect(verdict(seal(dates(m).slice(0, 119), { 0: 1000 }, { promise: below(21 + broke), hides: true }), still)).toMatchObject({ is: "went on", bad: true });
  });

  it("breaks a promise on the day Studio does", () => {
    const p = { step: 7, draws: 1, low: [0, -10, -10, -10], mid: [0, 7, 14, 21], high: [0, 20, 30, 40], fall: 20 };
    expect(brokeOn(p, [0, 1, 2, -17, 4].map((account) => ({ account })))).toBe(3);
    expect(brokeOn(p, [0, 1, 2, -16.9, 4].map((account) => ({ account })))).toBeNull();
  });
});

describe("the market's clock", () => {
  it("is the one Studio goes by", () => {
    const iso = (t: number) => new Date(t).toISOString().slice(0, 16);
    expect(iso(closeOf("2026-12-23"))).toBe("2026-12-23T21:00");
    expect(iso(closeOf("2026-12-24"))).toBe("2026-12-24T18:00");
    expect(iso(closeOf("2026-11-27"))).toBe("2026-11-27T18:00"); // after Thanksgiving
    expect(iso(closeOf("2026-07-06"))).toBe("2026-07-06T20:00");
    expect(iso(closeOf("2026-12-24", true))).toBe("2026-12-25T00:00");
    expect(iso(latest("2026-03-06"))).toBe("2026-03-06T14:30");
    expect(iso(latest("2026-03-09"))).toBe("2026-03-09T13:30"); // summer time began on the 8th
    expect(iso(latest("2026-11-02"))).toBe("2026-11-02T14:30"); // and ended on the 1st
    // A coin's Monday starts on Saturday, and an order for it has until the midnight after that.
    expect([latest("2026-11-09", true), latest("2026-11-10", true)].map(iso)).toEqual(["2026-11-08T00:00", "2026-11-11T00:00"]);
  });

  it("only takes days that were over when their prices were fetched", () => {
    const day = (d: string, o: number, c: number) => ({ t: Date.parse(`${d}T05:00:00Z`), o, c });
    const rows = [day("2026-11-06", 7, 7.5), day("2026-11-07", 7, 7.4), day("2026-11-09", 7, 8), day("2026-11-09", 7, 9), day("2026-11-10", 0, 8)];
    const at = (s: string, crypto = false) => barsOf(rows, crypto, Date.parse(s)).map((b) => b[0].slice(8));
    expect(at("2026-11-09T21:00:00Z")).toEqual(["06"]); // the bell has rung, but the last price isn't in yet
    expect(at("2026-11-09T21:45:00Z")).toEqual(["06", "09"]);
    expect(at("2026-11-10T00:10:00Z", true)).toEqual(["06", "07", "09"]);
    expect(at("2026-11-10T00:09:00Z", true)).toEqual(["06", "07"]);
    expect(barsOf(rows, false, 0)).toEqual([]);
  });

  it("waits when a day looks like a split, until the prices before it must have been changed", () => {
    // Two for one before Monday's opening, and the older prices still say what a share was before that.
    const day = (d: string, c: number) => ({ t: Date.parse(`${d}T05:00:00Z`), o: c, c }), rows = [day("2026-11-05", 100), day("2026-11-06", 101), day("2026-11-09", 50.6), day("2026-11-10", 51)];
    const at = (s: string, r = rows, crypto = false) => barsOf(r, crypto, Date.parse(s)).map((b) => b[0].slice(8));
    expect(at("2026-11-10T22:00:00Z")).toEqual(["05", "06"]);
    expect(at("2026-11-10T22:00:00Z", rows.map((r, k) => (k < 2 ? { ...r, o: r.o / 2, c: r.c / 2 } : r)))).toEqual(["05", "06", "09", "10"]);
    // A share can really halve in a day. Four days later nobody waits any more. And a coin is never split.
    expect(at("2026-11-13T00:00:00Z")).toEqual(["05", "06", "09", "10"]);
    expect(at("2026-11-10T22:00:00Z", rows, true)).toEqual(["05", "06", "09"]);
  });
});

describe("the rosette", () => {
  it("is the one Studio draws for the same fingerprint", () => {
    // Studio's src/field/rosette.test.ts holds the same number.
    const drawn = rosette("4f1c0a9be27d35586f90b1c2d3e4f5061728394a5b6c7d8e9fa0b1c2d3e4f506");
    expect(h(JSON.stringify(drawn))).toBe("301e1978f845c86a2adaf159d352be74ce09d4954befda5a143e8380fb936406");
  });
});
