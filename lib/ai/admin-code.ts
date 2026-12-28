// The six-digit code an admin types from their phone before anything on
// /admin/access gets wider: letting somebody in, raising a limit, switching on.
//
// A second lock beside the sign-in, on another device: the sign-in says who it is,
// the code says that they mean it, now.
//
// It is the ordinary authenticator code (RFC 6238: SHA-1, 30 seconds, 6 digits).
// ADMIN_CODE_SECRET holds the shared secret; `node scripts/admin-code-key.mjs`
// makes one. Without it every widening change is refused.

import { createHmac, timingSafeEqual } from "node:crypto";
import { MongoServerError } from "mongodb";
import { db } from "@/lib/mongo";

const STEP_S = 30;
const TRIES = 6;
const WINDOW_MS = 15 * 60_000;
const ABC = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const CODES = "ai_admin_codes";
type Row = { _id: string; step?: number; tries?: number; expiresAt?: Date };

/** Base32, as authenticator apps write a secret. Null if it isn't one, or is shorter than 16 bytes. */
export function readSecret(text: string | undefined): Buffer | null {
  const s = (text ?? "").replace(/[\s=-]/g, "").toUpperCase();
  let bits = 0, held = 0;
  const out: number[] = [];
  for (const c of s) {
    const v = ABC.indexOf(c);
    if (v < 0) return null;
    held = ((held << 5) | v) & 0xffff;
    bits += 5;
    if (bits >= 8) out.push((held >> (bits -= 8)) & 0xff);
  }
  return out.length >= 16 ? Buffer.from(out) : null;
}

export function codeAt(secret: Buffer, step: number): string {
  const n = Buffer.alloc(8);
  n.writeBigUInt64BE(BigInt(step));
  const h = createHmac("sha1", secret).update(n).digest(), at = h[19] & 15;
  return String((h.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

export const codeReady = () => readSecret(process.env.ADMIN_CODE_SECRET) !== null;

export type CodeAnswer = "ok" | "wrong" | "used" | "locked" | "not_set_up";

/** Each code works once, and six wrong ones in a quarter of an hour close the door for the rest of it. */
export async function checkCode(typed: string, now = Date.now()): Promise<CodeAnswer> {
  const secret = readSecret(process.env.ADMIN_CODE_SECRET);
  if (!secret) return "not_set_up";
  const rows = (await db()).collection<Row>(CODES);
  const slot = `tries:${Math.floor(now / WINDOW_MS)}`;
  // Counted before it is looked at, so that guessing in parallel gains nothing.
  const tries = await rows.findOneAndUpdate(
    { _id: slot }, { $inc: { tries: 1 }, $setOnInsert: { expiresAt: new Date(now + 2 * WINDOW_MS) } }, { upsert: true, returnDocument: "after" },
  );
  if (!tries || (tries.tries ?? 0) > TRIES) return "locked";

  const step = Math.floor(now / 1000 / STEP_S), given = Buffer.from(typed.replace(/\s/g, ""));
  let fits = -1;
  // One step either way, for a phone whose clock is a little off.
  for (const s of [step - 1, step, step + 1]) {
    const right = Buffer.from(codeAt(secret, s));
    if (given.length === right.length && timingSafeEqual(given, right)) fits = s;
  }
  if (fits < 0) return "wrong";
  try {
    await rows.updateOne({ _id: "last", step: { $lt: fits } }, { $set: { step: fits } }, { upsert: true });
  } catch (e) {
    if (e instanceof MongoServerError && e.code === 11000) return "used";
    throw e;
  }
  await rows.updateOne({ _id: slot }, { $inc: { tries: -1 } });
  return "ok";
}
