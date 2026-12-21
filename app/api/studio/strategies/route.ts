// /api/studio/strategies: the registry of strategies published from Studio.
//   GET               → the list, without code
//   GET ?file=x.py    → one strategy with its code (pull onto another Mac)
//   POST              → publish; bumps the version when the code changed

import { NextResponse } from "next/server";
import { logServerEvent } from "@/lib/db/events";
import { invalid, readJson, studioUser, unauth } from "@/lib/studio/account";
import {
  MAX_STRATEGY_BODY_BYTES,
  StrategyInput,
  StrategyLimitError,
  getStrategy,
  listStrategies,
  publishStrategy,
} from "@/lib/studio/strategies";

export const dynamic = "force-dynamic";

const noStore = { "cache-control": "no-store" };

export async function GET(req: Request) {
  const user = await studioUser(req);
  if (!user) return unauth();
  const file = new URL(req.url).searchParams.get("file");
  if (file) {
    if (!/^[\w.-]{1,80}\.py$/.test(file)) return NextResponse.json({ ok: false, error: "bad file" }, { status: 400 });
    const strategy = await getStrategy(user.id, file);
    if (!strategy) return NextResponse.json({ ok: false, error: "not found" }, { status: 404, headers: noStore });
    return NextResponse.json({ ok: true, strategy }, { headers: noStore });
  }
  return NextResponse.json({ ok: true, items: await listStrategies(user.id) }, { headers: noStore });
}

export async function POST(req: Request) {
  const user = await studioUser(req);
  if (!user) return unauth();
  const read = await readJson(req, MAX_STRATEGY_BODY_BYTES);
  if (!read.ok) return read.res;
  const parsed = StrategyInput.safeParse(read.body);
  if (!parsed.success) return invalid(parsed.error.issues);
  try {
    const strategy = await publishStrategy(user.id, parsed.data);
    await logServerEvent("studio_published", user.id, { version: strategy.version, changed: strategy.changed });
    return NextResponse.json({ ok: true, strategy }, { headers: noStore });
  } catch (err) {
    if (err instanceof StrategyLimitError) {
      return NextResponse.json({ ok: false, error: err.message }, { status: 400 });
    }
    console.error("studio publish failed:", err);
    return NextResponse.json({ ok: false, error: "publish failed" }, { status: 500 });
  }
}
