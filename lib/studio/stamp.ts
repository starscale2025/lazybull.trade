// The stamp: what lazybull.us signs when LazyBull Studio seals a strategy.
//
// A seal is dated by the Mac it was made on, and a Mac can be told any time.
// So Studio sends fingerprints here, the register (register.ts) writes them
// down with the site's own clock, and signs that. What is signed is the plain
// text below, byte for byte, so anyone can check it with tools of their own
// and nobody has to agree with us on how JSON is spaced.
//
//   lazybull.us stamp 1
//   no 17                                  its place in the register
//   at 2026-12-24T12:51:07Z                our clock
//   field <fingerprint>                    of a word only the field's own Studio knows
//   seals 3 <fingerprint>                  how many there are, and all of them in one
//   days <fingerprint>                     every day of every seal that was written down so far, and when we saw it
//   account none | <fields> <seals>        what else the same account has. Not whose it is
//   after <fingerprint>                    the entry before this one
//
// ONE STORY ONLY. The days' fingerprint is never taken from the asker. Whoever
// could have any fingerprint signed would have "buys" and "sells" signed every
// evening, and show the one that came true. So the register works it out: from
// where it left each seal, and the fingerprint of each day it is told of since.
//
// WITH OUR CLOCK IN IT. After each lot of new days the time they came goes on
// top of them. So the newest stamp says by itself when every single day was
// seen first. Nobody can leave a late one out by leaving out the stamp that
// shows it, and nobody has to bring more than one.
//
// The ways to put things together (row, day, seen, seal, both) begin with their
// own word. Without it a day's fingerprint could turn out to be a whole tree,
// with two stories in it, to be unfolded later.
//
// NOBODY ELSE'S. The fingerprint of an order has the field and the seal in it.
// A proof carries the newest one before the order itself is out, and somebody
// could have it stamped as their own that same evening. In their field it is
// the fingerprint of nothing.
//
// The Studio engine's half is engine/lazybull/stamp.py. The two must agree on
// every hash here; __tests__/studio-stamp.test.ts holds values made by it.
//
// PURE. No imports: the page that checks a proof runs this in the browser.

export const NONE = "0".repeat(64);
export const HASH = /^[0-9a-f]{64}$/;

export type Said = {
  no: number;
  /** Our clock, to the second: 2026-12-24T12:51:07Z */
  at: string;
  field: string;
  seals: number;
  chain: string;
  days: string;
  /** How many fields and seals the account has that it came from. Nothing in here says which account: whoever can read the
   *  register could else put all fields of one person together. */
  account: { fields: number; seals: number } | null;
  after: string;
};

const TEXT =
  /^lazybull\.us stamp 1\nno (\d{1,12})\nat (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ)\nfield ([0-9a-f]{64})\nseals (\d{1,5}) ([0-9a-f]{64})\ndays ([0-9a-f]{64})\naccount (?:none|(\d{1,6}) (\d{1,7}))\nafter ([0-9a-f]{64})$/;

export function write(s: Said): string {
  return [
    "lazybull.us stamp 1",
    `no ${s.no}`,
    `at ${s.at}`,
    `field ${s.field}`,
    `seals ${s.seals} ${s.chain}`,
    `days ${s.days}`,
    `account ${s.account ? `${s.account.fields} ${s.account.seals}` : "none"}`,
    `after ${s.after}`,
  ].join("\n");
}

export function read(text: string): Said | null {
  const m = TEXT.exec(text);
  return (
    m && {
      no: Number(m[1]),
      at: m[2],
      field: m[3],
      seals: Number(m[4]),
      chain: m[5],
      days: m[6],
      account: m[7] ? { fields: Number(m[7]), seals: Number(m[8]) } : null,
      after: m[9],
    }
  );
}

const bytes = (s: string) => new TextEncoder().encode(s);

/** The fingerprint of a text, as 64 characters. */
export async function sha(s: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes(s)));
  let out = "";
  for (const b of d) out += b.toString(16).padStart(2, "0");
  return out;
}

/** One fingerprint for all seals in their order, starting from 64 zeros. Leave one out and it changes. */
export async function chain(seals: readonly string[], from = NONE): Promise<string> {
  let link = from;
  for (const h of seals) link = await sha(link + h);
  return link;
}

// What is hashed when things are put together.
/** What a strategy ordered after a day, in the field and the seal it belongs to. */
export const ROW = (field: string, seal: string, row: string) => `row\n${field}\n${seal}\n${row}`;
/** A day's fingerprint on top of the days before it. The first one lies on the seal's own. */
export const DAY = (link: string, row: string) => `day\n${link}\n${row}`;
/** Our clock, on top of the days that came at that time. */
export const SEEN = (link: string, at: string) => `seen\n${link}\n${at}`;
/** A seal, by its number in the field, after so many of its days. */
export const SEAL = (n: number, days: number, link: string) => `seal ${n} ${days}\n${link}`;
/** Two neighbours on the way up to one fingerprint for all seals. */
export const BOTH = (a: string, b: string) => `both\n${a}\n${b}`;

/** How many days of a seal there were, and when we saw that. */
export type Lot = readonly [days: number, at: string];

/** Where a seal stands: its own fingerprint, those of its days on top of it, and our clock after each lot of them. */
export async function linked(seal: string, prints: readonly string[], lots: readonly Lot[]): Promise<string> {
  let here = seal;
  let k = 0;
  for (const [upto, at] of lots) {
    for (; k < upto; k++) here = await sha(DAY(here, prints[k]));
    here = await sha(SEEN(here, at));
  }
  return here;
}

/** Where a seal leads: "<" stands before what is there, ">" behind it. */
export async function climb(leaf: string, way: readonly string[]): Promise<string> {
  let here = leaf;
  for (const step of way) here = await sha(step[0] === "<" ? BOTH(step.slice(1), here) : BOTH(here, step.slice(1)));
  return here;
}

/** The bytes of a key or a signature: base64url, with or without its padding. */
export function raw(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Whether the holder of this Ed25519 key signed exactly this text. Throws where the browser can't check one. */
export async function signedBy(key: string, text: string, sig: string): Promise<boolean> {
  const k = await crypto.subtle.importKey("raw", raw(key), { name: "Ed25519" }, false, ["verify"]);
  return crypto.subtle.verify({ name: "Ed25519" }, k, raw(sig), bytes(text));
}
