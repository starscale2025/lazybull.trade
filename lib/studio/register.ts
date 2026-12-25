// The register: one numbered list of every stamp this site ever gave.
//
// It is only ever added to. Each entry carries the fingerprint of the one
// before it, so an entry can't be slipped in, dropped or changed later without
// breaking every entry after it, including the ones people already hold.
//
// What it is told, and what it isn't. Studio sends the fingerprints of its
// seals and of their days, and nothing about them: no code, no market, no
// result. The register can't tell a good strategy from a bad one, and it is not
// a ranking. It does see how many seals and days there are.
//
//   studio_register  one row per stamp, _id is its number
//   studio_fields    one row per field: where it stands. A field can grow, and
//                    that is all it can do.
//
// WHOSE FIELD. A field goes by the fingerprint of a word that only its own
// Studio knows. So nobody can add to a field they only saw a proof of, and
// nobody can take a field's place here before its owner does.
//
// A FIELD ONLY GROWS. Studio sends what is new: seals that go behind the ones
// that are here, and days that go on top of the ones that are here. It can't
// send anything else, so nothing can be left out, changed or written twice, and
// that is what makes "1 of 5" worth reading. What a field was and what it
// becomes are compared and changed in one step (grow), so two stories sent at
// the same moment can't both get in.
//
// BEHIND. An answer gets lost on its way, a Mac comes back from a backup, or
// somebody has the same field on two Macs. Then Studio doesn't start from where
// the field stands. Nothing is stamped, and it is told what is here instead
// (BehindError): all of it that is newer than the last thing it knows. With
// that it goes on by itself, and nobody is locked out of their own field.
//
// WHAT STAYS. An entry is never deleted, so it has to be small and nobody may
// make a great many of them. What a field got at one time is written in a few
// letters (packed), and a field gets at most A_DAY entries within a day. Studio
// needs about one an evening.
//
// THE KEY. STUDIO_STAMP_KEY is an Ed25519 private key (scripts/studio-stamp-key.mjs
// makes one). It lives in the server's environment and nowhere else. Without
// it nothing is stamped and the route says so. Changing it later would leave
// every stamp given before it unreadable for the checking page, so don't.

import { createHash, createPrivateKey, createPublicKey, sign, type KeyObject } from "node:crypto";
import type { Collection } from "mongodb";
import { db } from "@/lib/mongo";
import { BOTH, DAY, HASH, NONE, SEAL, SEEN, write, type Said } from "./stamp";

/** Seals in one field, and new ones in one request. */
export const MAX_SEALS = 500;
export const NEW_SEALS = 100;
/** Days in one request. Studio sends the rest with the next one. */
export const MAX_DAYS = 12_000;
export const MAX_STAMP_BODY_BYTES = 70 * (NEW_SEALS + MAX_DAYS) + 4 * MAX_SEALS + 1_000;
/** How much of its past a field is told in one answer, in letters. The rest is asked for again. */
export const BACK = 100_000;
/** Entries of one field within a day. After that it has to wait. */
export const A_DAY = 100;

export type Ask = {
  /** The word that only the field's own Studio knows. */
  pass: string;
  /** How the field stood by the newest stamp Studio has, and that stamp's number. All zeros and 0 if it has none. */
  from: string;
  last: number;
  /** New seals, in the order they were made. */
  seals: string[];
  /** For every seal, the ones that are here first, the fingerprints of its new days. */
  rows: string[][];
};

/** A request, or what is wrong with it. By hand and only the first thing: a long list of nonsense would else be answered
 *  with a longer list of complaints. */
export function asked(x: unknown): Ask | string {
  if (typeof x !== "object" || x === null || Array.isArray(x)) return "An object is needed.";
  const { v, pass, from, last, seals, rows, ...rest } = x as Record<string, unknown>;
  const hash = (h: unknown): h is string => typeof h === "string" && HASH.test(h);
  if (v !== 1) return "v is 1.";
  if (Object.keys(rest).length) return "There is something in it that doesn’t belong there.";
  if (!hash(pass) || !hash(from)) return "pass and from are fingerprints.";
  if (!Number.isSafeInteger(last) || (last as number) < 0) return "last is the number of an entry.";
  if (!Array.isArray(seals) || seals.length > NEW_SEALS || !seals.every(hash)) return `seals are at most ${NEW_SEALS} fingerprints.`;
  if (!Array.isArray(rows) || rows.length > MAX_SEALS) return `rows are at most ${MAX_SEALS} lists.`;
  let days = 0;
  for (const r of rows) if (!Array.isArray(r) || (days += r.length) > MAX_DAYS || !r.every(hash)) return `rows are lists of fingerprints, at most ${MAX_DAYS} in all.`;
  return { pass, from, last: last as number, seals, rows };
}

/** What a field got at one time, seal by seal in their order: how many new days, 0 for a new seal without any yet, and null
 *  where nothing came. In as few letters as it takes: neighbours that are alike are written once. "1*50,-,0" is a day for
 *  each of the first fifty, nothing for the next one, and a new seal behind them. */
export function packed(grew: readonly (number | null)[]): string {
  const out: string[] = [];
  for (let i = 0, k = 0; i < grew.length; i = k) {
    while (k < grew.length && grew[k] === grew[i]) k++;
    out.push(`${grew[i] ?? "-"}${k - i > 1 ? `*${k - i}` : ""}`);
  }
  return out.join(",");
}
export type Entry = {
  _id: number;
  text: string;
  sig: string;
  key: string;
  field: string;
  /** When it was written. Never before the entry before it. */
  at: Date;
  /** When we were told what it covers. This is the time that is in its fingerprint of the days. */
  seen: string;
  /** What had grown since the field's entry before this one (packed). */
  grew: string;
};
export type Field = {
  /** The fingerprint of its word. */
  _id: string;
  userId: string | null;
  /** How many seals it has. The index of an account's fields holds this, so none of them is read to count them. */
  n: number;
  /** Its seals, where each of them stands, and how many days that covers. */
  seals: string[];
  links: string[];
  rows: number[];
  /** All of that in one fingerprint. */
  days: string;
  /** When it last grew, and by what. */
  seen: string;
  grew: string;
  /** Its newest entry, and whether that one is about how it stands now. It isn't for as long as it takes to write it. */
  last: number;
  entered: boolean;
};
type Stamped = { text: string; sig: string; key: string };

/** What was asked for can't be done to this field. The message says why. */
export class RefusedError extends Error {}
/** Studio has stamps for this field, and here nothing is known of it. */
export class UnknownError extends Error {}
/** Too many at once, or too many of this field today. */
export class BusyError extends Error {}
/** Studio didn't start from where the field stands. This is what is here, as far as it is newer than what Studio knows:
 *  the seals, where each stands, and what came when. `more`: that isn't all of it yet. */
export class BehindError extends Error {
  constructor(readonly here: Stamped & { seals: string[]; links: string[]; seen: [no: number, at: string, grew: string][]; more?: true }) {
    super("behind");
  }
}

// ── the key ────────────────────────────────────────────────────────────────

/** What stands before the 32 bytes of an Ed25519 key in PKCS #8. */
const PKCS8 = Buffer.from("302e020100300506032b657004220420", "hex");

type Key = { priv: KeyObject; pub: string };
let held: { from: string; key: Key } | null = null;

export function stampKey(): Key | null {
  const from = (process.env.STUDIO_STAMP_KEY ?? "").trim();
  if (!from) return null;
  if (held?.from === from) return held.key;
  const seed = Buffer.from(from, "base64url");
  if (seed.length !== 32) {
    console.error("STUDIO_STAMP_KEY is not 32 bytes; nothing is stamped. Make one with scripts/studio-stamp-key.mjs.");
    return null;
  }
  const priv = createPrivateKey({ key: Buffer.concat([PKCS8, seed]), format: "der", type: "pkcs8" });
  const pub = createPublicKey(priv).export({ format: "jwk" }).x!;
  const key: Key = { priv, pub };
  held = { from, key };
  return key;
}

// ── the fingerprints (stamp.ts, without waiting for each one) ───────────────

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const chainOf = (seals: readonly string[]) => seals.reduce((link, h) => sha256(link + h), NONE);

/** One fingerprint for all seals, each after so many of its days. */
export function daysOf(links: readonly string[], rows: readonly number[]): string {
  let level = links.map((link, i) => sha256(SEAL(i + 1, rows[i], link)));
  while (level.length > 1) {
    const up: string[] = [];
    // The last one of an odd number moves up as it is.
    for (let i = 0; i < level.length; i += 2) up.push(i + 1 < level.length ? sha256(BOTH(level[i], level[i + 1])) : level[i]);
    level = up;
  }
  return level[0] ?? NONE;
}

// ── the two collections ────────────────────────────────────────────────────

let indexed: Promise<void> | null = null;
async function cols() {
  const d = await db();
  const register = d.collection<Entry>("studio_register");
  const fields = d.collection<Field>("studio_fields");
  indexed ??= Promise.all([fields.createIndex({ userId: 1, n: 1, _id: 1 }), register.createIndex({ field: 1, _id: 1 })])
    .then(() => undefined)
    .catch((e) => {
      indexed = null;
      throw e;
    });
  await indexed;
  return { register, fields };
}

/** Test-only: forget that the indexes were made. */
export function __resetRegister() {
  indexed = null;
  held = null;
}

const TRIES = 60;
const dup = (e: unknown) => (e as { code?: number })?.code === 11000;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** To the second, and never before what was written last. */
const iso = (...ms: number[]) => new Date(Math.floor(Math.max(...ms) / 1000) * 1000).toISOString().replace(".000Z", "Z");

/** Whether a request starts from where the field stands. */
const follows = (ask: Ask, had: Field | null) => (had ? had.entered && had.days === ask.from : ask.from === NONE);

/** Put what is new on top of what is here. Null: Studio didn't start from there, or had nothing new, so it stays as it is. */
async function grow(fields: Collection<Field>, ask: Ask, had: Field | null, userId: string | null, clock: () => number): Promise<Field | null> {
  if (!follows(ask, had)) return null;
  const m = had?.seals.length ?? 0;
  const seals = [...(had?.seals ?? []), ...ask.seals];
  if (ask.rows.length !== seals.length) throw new RefusedError("One list of days for each seal.");
  if (seals.length > MAX_SEALS) throw new RefusedError(`One field holds ${MAX_SEALS} seals.`);
  if (new Set(seals).size !== seals.length) throw new RefusedError("One of these seals is there already.");
  // The clock is read once everything it is to be put on is here, and not before.
  const seen = iso(clock(), had ? Date.parse(had.seen) : 0);
  const links = had ? [...had.links] : [];
  const rows = had ? [...had.rows] : [];
  const news: Record<string, unknown> = {};
  const grew = ask.rows.map((prints, i) => {
    if (i < m && !prints.length) return null;
    links[i] = sha256(SEEN(prints.reduce((link, h) => sha256(DAY(link, h)), i < m ? links[i] : seals[i]), seen));
    rows[i] = (rows[i] ?? 0) + prints.length;
    Object.assign(news, { [`links.${i}`]: links[i], [`rows.${i}`]: rows[i], ...(i < m ? {} : { [`seals.${i}`]: seals[i] }) });
    return prints.length;
  });
  if (grew.every((g) => g === null)) return null;
  // A field belongs to the account it was first stamped with while signed in.
  const next = { userId: had?.userId ?? userId, n: seals.length, days: daysOf(links, rows), seen, grew: packed(grew), entered: false };
  if (had) {
    // Only if it still is what it was when it was read. And only what is new is written, not all of it every evening.
    const done = await fields.updateOne({ _id: had._id, days: had.days, entered: true }, { $set: { ...news, ...next } as Partial<Field> });
    return done.matchedCount ? { ...had, ...next, seals, links, rows } : null;
  }
  const field: Field = { _id: sha256(ask.pass), ...next, seals, links, rows, last: 0 };
  try {
    await fields.insertOne(field);
    return field;
  } catch (e) {
    if (dup(e)) return null; // somebody was a moment faster
    throw e;
  }
}

/** Write a new entry: how the field stands, when that was, and who says so. */
async function enter(field: Field, key: Key, clock: () => number): Promise<Entry> {
  const { register, fields } = await cols();
  let account: Said["account"] = null;
  if (field.userId) {
    const [rest] = await fields.aggregate<{ fields: number; seals: number }>([{ $match: { userId: field.userId, _id: { $ne: field._id } } }, { $group: { _id: null, fields: { $sum: 1 }, seals: { $sum: "$n" } } }]).toArray();
    account = { fields: (rest?.fields ?? 0) + 1, seals: (rest?.seals ?? 0) + field.n };
  }
  const chain = chainOf(field.seals);
  for (let k = 0; k < TRIES; k++) {
    // Two stamps at once would take the same number. The database lets one of
    // them have it, and the other one goes behind it.
    const before = await register.find().sort({ _id: -1 }).limit(1).next();
    const no = (before?._id ?? 0) + 1;
    const at = iso(clock(), before?.at.getTime() ?? 0, Date.parse(field.seen));
    const text = write({ no, at, field: field._id, seals: field.seals.length, chain, days: field.days, account, after: before ? sha256(before.text) : NONE });
    const row: Entry = { _id: no, text, sig: sign(null, Buffer.from(text), key.priv).toString("base64url"), key: key.pub, field: field._id, at: new Date(at), seen: field.seen, grew: field.grew };
    try {
      await register.insertOne(row);
    } catch (e) {
      if (!dup(e)) throw e;
      await pause(Math.random() * 4 * k);
      continue;
    }
    await fields.updateOne({ _id: field._id, days: field.days }, { $set: { entered: true }, $max: { last: no } });
    return row;
  }
  throw new BusyError();
}

const only = ({ text, sig, key }: Entry): Stamped => ({ text, sig, key });

/** What a request comes to: a field that isn't here yet, more of one that is, or a Studio that has to be told where it stands. */
export type Wish = "new" | "more" | "told";

/**
 * Stamp a field: put what is new on top of what is here, write down how it
 * stands now, and sign that. `allow` is asked first whether there is room for
 * one more of its kind.
 */
export async function stampField(ask: Ask, userId: string | null, allow: (what: Wish) => Promise<boolean> = async () => true, clock: () => number = Date.now): Promise<Stamped & { at: string }> {
  const key = stampKey();
  if (!key) throw new Error("no stamp key");
  const { register, fields } = await cols();
  const id = sha256(ask.pass);
  let field = await fields.findOne({ _id: id });
  const more = follows(ask, field) && (ask.seals.length > 0 || ask.rows.some((r) => r.length > 0));
  if (field && more) {
    const old = await register.find({ field: id }, { projection: { at: 1 } }).sort({ _id: -1 }).skip(A_DAY - 1).limit(1).next();
    if (old && clock() - old.at.getTime() < 86_400_000) throw new BusyError();
  }
  if (!(await allow(more ? (field ? "more" : "new") : "told"))) throw new BusyError();
  if (!field && ask.from !== NONE) throw new UnknownError();
  const grown = await grow(fields, ask, field, userId, clock);
  if (grown) return { ...only(await enter(grown, key, clock)), at: grown.seen };

  // It stands somewhere else. Whoever made it grow may be writing its entry just now: give them a moment. If none comes,
  // their server went away in between, and it is made up for here.
  for (let k = 0; ; k++) {
    field = await fields.findOne({ _id: id });
    if (!field) throw new UnknownError();
    if (field.entered) break;
    if (k >= WAITS) await enter(field, key, clock);
    else await pause(100);
  }
  const newest = await register.findOne({ _id: field.last });
  if (!newest) throw new Error(`entry ${field.last} is gone`);
  const seen: [number, string, string][] = [];
  let told = 0;
  for await (const e of register.find({ field: id, _id: { $gt: ask.last, $lte: field.last } }, { projection: { seen: 1, grew: 1 } }).sort({ _id: 1 })) {
    seen.push([e._id, e.seen, e.grew]);
    if ((told += e.grew.length + 45) > BACK && e._id < field.last) throw new BehindError({ ...only(newest), seals: field.seals, links: field.links, seen, more: true });
  }
  throw new BehindError({ ...only(newest), seals: field.seals, links: field.links, seen });
}
const WAITS = 15;

// ── reading it ─────────────────────────────────────────────────────────────

export async function entryNo(no: number): Promise<{ no: number; text: string; sig: string; key: string } | null> {
  if (!Number.isSafeInteger(no) || no < 1) return null;
  const e = await (await cols()).register.findOne({ _id: no });
  return e && { no: e._id, text: e.text, sig: e.sig, key: e.key };
}

export async function newest(): Promise<{ no: number; at: string } | null> {
  const e = await (await cols()).register.find().sort({ _id: -1 }).limit(1).next();
  return e && { no: e._id, at: iso(e.at.getTime()) };
}

/** How a field stands today: how many seals it has by now, how many days of each are written down, its newest entry, and when it last grew. */
export async function fieldNow(id: string): Promise<{ seals: number; days: number[]; last: number; at: string } | null> {
  if (!HASH.test(id)) return null;
  const f = await (await cols()).fields.findOne({ _id: id }, { projection: { rows: 1, last: 1, seen: 1 } });
  return f && { seals: f.rows.length, days: f.rows, last: f.last, at: f.seen };
}
