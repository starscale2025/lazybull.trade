// The one door every /api/studio/* route walks through: bearer token → user.
//
// The user row is the Auth.js `users` collection the website already writes
// (lib/auth.ts, MongoDBAdapter), and the plan comes from the same getPlan the
// cookie session uses, so Studio and the website can never disagree about
// what an account is entitled to.

import { ObjectId } from "mongodb";
import { NextResponse } from "next/server";
import { db } from "@/lib/mongo";
import { getPlan } from "@/lib/billing/entitlements";
import type { Plan } from "@/lib/billing/types";
import { bearerToken, verifyToken } from "./tokens";

export type StudioUser = {
  id: string;
  name: string | null;
  email: string | null;
  image: string | null;
  plan: Plan;
  deviceId: string;
};

type UserRow = { _id: ObjectId; name?: string | null; email?: string | null; image?: string | null };

export async function studioUser(req: Request): Promise<StudioUser | null> {
  const token = bearerToken(req.headers);
  if (!token) return null;
  const device = await verifyToken(token);
  if (!device || !ObjectId.isValid(device.userId)) return null;
  const user = await (await db())
    .collection<UserRow>("users")
    .findOne({ _id: new ObjectId(device.userId) }, { projection: { name: 1, email: 1, image: 1 } });
  if (!user) return null; // account deleted after the device signed in
  return {
    id: device.userId,
    name: user.name ?? null,
    email: user.email ?? null,
    image: user.image ?? null,
    plan: await getPlan(device.userId, user.email),
    deviceId: String(device._id),
  };
}

/** The 401 every studio route answers with, so the app can tell "sign in again" from any other failure. */
export const unauth = () =>
  NextResponse.json({ ok: false, error: "unauth" }, { status: 401, headers: { "cache-control": "no-store" } });

/** Read a JSON body with the declared-then-actual size check the other routes use. */
export async function readJson(req: Request, maxBytes: number): Promise<{ ok: true; body: unknown } | { ok: false; res: NextResponse }> {
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > maxBytes) {
    return { ok: false, res: NextResponse.json({ ok: false, error: "payload too large" }, { status: 413 }) };
  }
  try {
    const text = await req.text();
    if (text.length > maxBytes) {
      return { ok: false, res: NextResponse.json({ ok: false, error: "payload too large" }, { status: 413 }) };
    }
    return { ok: true, body: JSON.parse(text) };
  } catch {
    return { ok: false, res: NextResponse.json({ ok: false, error: "bad json" }, { status: 400 }) };
  }
}

export function invalid(issues: { path: PropertyKey[]; message: string }[]) {
  return NextResponse.json(
    { ok: false, error: "invalid body", issues: issues.map((i) => `${i.path.map(String).join(".")}: ${i.message}`) },
    { status: 400 },
  );
}
