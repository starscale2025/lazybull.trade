// /api/studio/stamp: the site's clock and its signature, for Studio's seals.
//   POST              → stamp a field (lib/studio/register.ts). Signing in is
//                       optional: signed in, the stamp also says how many
//                       fields and seals the account has.
//   GET               → the public key stamps are signed with, and the newest entry
//   GET ?no=17        → one entry, as it was signed
//   GET ?field=<hash> → how many seals and days a field has today, and when it
//                       last grew. Its fingerprint stands in each of its stamps
//
// Reading is open to everybody on purpose. A record only the site can look up
// proves nothing to anyone else, and there is nothing in it but fingerprints,
// times and counts.
//
// A 409 is no failure. "behind": the field stands somewhere else than Studio
// thinks, and the answer says where. "unknown": it isn't here at all.
//
// THE LIMITS. One address gets a few requests a minute, and one IPv6 network
// counts as one address (address.ts). What all share comes after that, and only
// for requests that make sense. It is kept apart by what a request comes to: a
// day more of a field that is here, a new field, or an answer to one that is
// behind. So whoever makes up new fields all day, or asks the same thing all
// day, can't keep anybody's days from being stamped.

import { NextResponse } from "next/server";
import { clientIp, consume } from "@/lib/rate-limit";
import { readJson, studioUser } from "@/lib/studio/account";
import { networks } from "@/lib/studio/address";
import { BehindError, BusyError, MAX_STAMP_BODY_BYTES, RefusedError, UnknownError, asked, entryNo, fieldNow, newest, stampField, stampKey } from "@/lib/studio/register";

export const dynamic = "force-dynamic";

/** Requests a minute: from one address, from the wider network around it, and from everybody. */
const ASKS = [12, 60], FIRST = [3, 12], READS = [120, 600];
const ALL = { more: 3_000, new: 300, told: 1_000, read: 30_000 };

/** Whether there is room for one more from where this request comes from. */
async function room(what: string, req: Request, [each, wide]: number[]): Promise<boolean> {
  const [own, around] = networks(clientIp(req.headers));
  return (await consume(`studio-stamp-${what}:ip:${own}`, each)) && (!around || (await consume(`studio-stamp-${what}:net:${around}`, wide)));
}
const roomForAll = (what: keyof typeof ALL) => consume(`studio-stamp-${what}:global`, ALL[what]);

const noStore = { "cache-control": "no-store" };
/** An entry never changes. How a field stands does, once a day. */
const forGood = { "cache-control": "public, max-age=31536000, immutable" };
const aMoment = { "cache-control": "public, max-age=0, s-maxage=5" };
const no = (error: string, status: number, message?: string) =>
  NextResponse.json({ ok: false, error, ...(message ? { message } : {}) }, { status, headers: noStore });

export async function GET(req: Request) {
  if (!(await room("read", req, READS)) || !(await roomForAll("read"))) return no("busy", 429);
  const q = new URL(req.url).searchParams;
  try {
    if (q.has("no")) {
      const entry = await entryNo(Number(q.get("no")));
      return entry ? NextResponse.json({ ok: true, ...entry }, { headers: forGood }) : no("not found", 404);
    }
    if (q.has("field")) {
      const found = await fieldNow(q.get("field") ?? "");
      return found ? NextResponse.json({ ok: true, ...found }, { headers: aMoment }) : no("not found", 404);
    }
    const key = stampKey();
    if (!key) return no("not ready", 503);
    return NextResponse.json({ ok: true, key: key.pub, newest: await newest() }, { headers: noStore });
  } catch (err) {
    console.error("studio stamp read failed:", err);
    return no("failed", 500);
  }
}

export async function POST(req: Request) {
  if (!stampKey()) return no("not ready", 503, "Seals are not stamped yet.");
  if (!(await room("ask", req, ASKS))) return no("busy", 429);
  try {
    const body = await readJson(req, MAX_STAMP_BODY_BYTES);
    if (!body.ok) return body.res;
    const ask = asked(body.body);
    if (typeof ask === "string") return no("invalid body", 400, ask);
    // An expired sign-in is no reason to leave a seal without its time.
    const user = await studioUser(req);
    const got = await stampField(ask, user?.id ?? null, async (what) => (what !== "new" || (await room("new", req, FIRST))) && roomForAll(what));
    return NextResponse.json({ ok: true, ...got }, { headers: noStore });
  } catch (err) {
    if (err instanceof BehindError) return NextResponse.json({ ok: false, error: "behind", ...err.here }, { status: 409, headers: noStore });
    if (err instanceof UnknownError) return no("unknown", 409, "This field isn’t in the register.");
    if (err instanceof RefusedError) return no("invalid body", 400, err.message);
    if (err instanceof BusyError) return no("busy", 429);
    console.error("studio stamp failed:", err);
    return no("failed", 500);
  }
}
