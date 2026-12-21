// LazyBull Studio device sign-in: how the Mac app gets a token without ever
// seeing a password or a cookie.
//
// The flow is RFC 8252 (OAuth for native apps) with PKCE (RFC 7636), cut down
// to what one first-party app needs:
//   1. Studio picks a random `verifier`, sends its S256 `challenge`, a `state`
//      and a loopback `port` to /studio/connect in the user's own browser.
//   2. The signed-in user presses Allow. The server stores a one-time CODE
//      (hashed) bound to that challenge and redirects to
//      http://127.0.0.1:<port>/callback?code&state — only the app listens there.
//   3. Studio posts code + verifier to /api/studio/token. The code is deleted
//      on first read; a wrong verifier burns it. Out comes a device token.
//
// What is stored: SHA-256 of the code and of the token, never either one. A
// leaked database therefore yields no usable credential, the same stance
// lib/auth.ts takes on OAuth tokens (R-08). Tokens carry a prefix so a stray
// one in a log or a bug report is recognisable and greppable.
//
// What a token can do: act as its user on /api/studio/* only. It is not a
// session; the website's own routes keep reading the cookie.

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { db } from "@/lib/mongo";

export const TOKEN_PREFIX = "lbs_";
export const CODE_TTL_MS = 5 * 60_000;
export const TOKEN_TTL_MS = 90 * 86_400_000;
/** One user, this many live devices. Signing in past it retires the oldest. */
export const MAX_DEVICES_PER_USER = 10;

const CODES = "studio_codes";
const DEVICES = "studio_devices";

/** The query string Studio opens /studio/connect with. */
export const ConnectParams = z.object({
  port: z.coerce.number().int().min(1024).max(65535),
  state: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/),
  // base64url(SHA-256(verifier)) is always exactly 43 characters.
  challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  device: z
    .string()
    .max(64)
    .regex(/^[\p{L}\p{N} ._'’()-]*$/u)
    .optional(),
});
export type ConnectParams = z.infer<typeof ConnectParams>;

export const TokenBody = z.strictObject({
  code: z.string().min(20).max(200),
  // RFC 7636: 43–128 characters from the unreserved set.
  verifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/),
});

type CodeDoc = {
  _id: string; // sha256(code)
  userId: string;
  challenge: string;
  device: string;
  expiresAt: Date;
};

export type DeviceDoc = {
  _id: ObjectId;
  userId: string;
  tokenHash: string;
  device: string;
  createdAt: Date;
  lastUsedAt: Date;
  expiresAt: Date;
};

const sha = (s: string) => createHash("sha256").update(s).digest("base64url");
const mint = (bytes = 32) => randomBytes(bytes).toString("base64url");

/** Constant-time compare of two base64url strings. */
function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

let indexed: Promise<void> | null = null;
function ensureIndexes(): Promise<void> {
  indexed ??= (async () => {
    const d = await db();
    // expireAfterSeconds 0 = Mongo deletes each row at its own expiresAt.
    await d.collection(CODES).createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    await d.collection(DEVICES).createIndex({ tokenHash: 1 }, { unique: true });
    await d.collection(DEVICES).createIndex({ userId: 1, createdAt: -1 });
    await d.collection(DEVICES).createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  })().catch((e) => {
    indexed = null; // a failed dial must not be memoised
    throw e;
  });
  return indexed;
}

/** Step 2: the user pressed Allow. Returns the one-time code for the redirect. */
export async function mintConnectCode(userId: string, p: ConnectParams, now = Date.now()): Promise<string> {
  await ensureIndexes();
  const code = mint();
  await (await db()).collection<CodeDoc>(CODES).insertOne({
    _id: sha(code),
    userId,
    challenge: p.challenge,
    device: p.device?.trim() || "Mac",
    expiresAt: new Date(now + CODE_TTL_MS),
  });
  return code;
}

export type IssuedToken = { token: string; userId: string; expiresAt: Date };

/**
 * Step 3: code + verifier → device token, or null. The code row is deleted
 * whatever happens next, so a code works at most once and a wrong verifier
 * cannot be retried against it.
 */
export async function exchangeCode(code: string, verifier: string, now = Date.now()): Promise<IssuedToken | null> {
  await ensureIndexes();
  const d = await db();
  const row = await d.collection<CodeDoc>(CODES).findOneAndDelete({ _id: sha(code) });
  if (!row || row.expiresAt.getTime() <= now) return null;
  if (!sameHash(sha(verifier), row.challenge)) return null;

  const token = TOKEN_PREFIX + mint();
  const expiresAt = new Date(now + TOKEN_TTL_MS);
  const devices = d.collection<DeviceDoc>(DEVICES);
  await devices.insertOne({
    _id: new ObjectId(),
    userId: row.userId,
    tokenHash: sha(token),
    device: row.device,
    createdAt: new Date(now),
    lastUsedAt: new Date(now),
    expiresAt,
  });

  // Keep the newest MAX_DEVICES_PER_USER; a forgotten old Mac drops off.
  const stale = await devices
    .find({ userId: row.userId }, { projection: { _id: 1 } })
    .sort({ createdAt: -1 })
    .skip(MAX_DEVICES_PER_USER)
    .toArray();
  if (stale.length) await devices.deleteMany({ _id: { $in: stale.map((s) => s._id) } });

  return { token, userId: row.userId, expiresAt };
}

/** The bearer token on a request, if it looks like one of ours. */
export function bearerToken(headers: Headers): string | null {
  const h = headers.get("authorization") ?? "";
  const m = /^Bearer\s+(\S+)$/i.exec(h);
  if (!m || !m[1].startsWith(TOKEN_PREFIX) || m[1].length > 200) return null;
  return m[1];
}

/** Who a token belongs to, or null if it is unknown, revoked or expired. */
export async function verifyToken(token: string, now = Date.now()): Promise<DeviceDoc | null> {
  if (!token.startsWith(TOKEN_PREFIX)) return null;
  await ensureIndexes();
  const devices = (await db()).collection<DeviceDoc>(DEVICES);
  const row = await devices.findOne({ tokenHash: sha(token) });
  if (!row || row.expiresAt.getTime() <= now) return null;
  // lastUsedAt is for the account page's device list; an hour is precise enough
  // and keeps every authenticated call from being a write.
  if (now - row.lastUsedAt.getTime() > 3600_000) {
    await devices.updateOne({ _id: row._id }, { $set: { lastUsedAt: new Date(now) } }).catch(() => {});
  }
  return row;
}

/** Sign a device out. Idempotent. */
export async function revokeToken(token: string): Promise<void> {
  await ensureIndexes();
  await (await db()).collection<DeviceDoc>(DEVICES).deleteOne({ tokenHash: sha(token) });
}

/** The loopback URL the browser is sent back to. Never built from user input except the validated port. */
export function callbackUrl(port: number, params: Record<string, string>): string {
  const u = new URL(`http://127.0.0.1:${port}/callback`);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return u.toString();
}

/** Test-only: forget the index memo so a fresh memory Mongo gets its indexes. */
export function __resetStudioTokens(): void {
  indexed = null;
}
