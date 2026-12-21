// /api/studio/token
//   POST    { code, verifier } → { ok, token, expiresAt, user }   (step 3 of lib/studio/tokens.ts)
//   DELETE  Authorization: Bearer lbs_… → signs that device out
//
// Rate-limited per IP: a code is 256 random bits and dies on first use, so the
// limit is not what keeps guessing out; it keeps a misbehaving client from
// hammering Mongo.

import { NextResponse } from "next/server";
import { logServerEvent } from "@/lib/db/events";
import { clientIp, underLimit } from "@/lib/rate-limit";
import { invalid, readJson, studioUser } from "@/lib/studio/account";
import { TokenBody, bearerToken, exchangeCode, revokeToken } from "@/lib/studio/tokens";

export const dynamic = "force-dynamic";

const noStore = { "cache-control": "no-store" };

export async function POST(req: Request) {
  if (!(await underLimit("studio-token", clientIp(req.headers), 20, 600))) {
    return NextResponse.json({ ok: false, error: "too many requests" }, { status: 429 });
  }
  const read = await readJson(req, 2_000);
  if (!read.ok) return read.res;
  const parsed = TokenBody.safeParse(read.body);
  if (!parsed.success) return invalid(parsed.error.issues);

  const issued = await exchangeCode(parsed.data.code, parsed.data.verifier);
  if (!issued) {
    return NextResponse.json({ ok: false, error: "invalid_grant" }, { status: 400, headers: noStore });
  }
  await logServerEvent("studio_signed_in", issued.userId);

  // Resolve the profile through the token just minted: one code path for "who is this".
  const user = await studioUser(new Request(req.url, { headers: { authorization: `Bearer ${issued.token}` } }));
  return NextResponse.json(
    {
      ok: true,
      token: issued.token,
      expiresAt: issued.expiresAt.toISOString(),
      user: user && { name: user.name, email: user.email, image: user.image, plan: user.plan },
    },
    { headers: noStore },
  );
}

export async function DELETE(req: Request) {
  const token = bearerToken(req.headers);
  if (token) {
    const user = await studioUser(req);
    await revokeToken(token);
    if (user) await logServerEvent("studio_signed_out", user.id);
  }
  return NextResponse.json({ ok: true }, { headers: noStore });
}
