// GET /api/studio/me: who the Studio device token belongs to, and what the
// copilot allows today. Studio calls it at launch to confirm the token still
// works; a 401 means "sign in again".

import { NextResponse } from "next/server";
import { studioUser, unauth } from "@/lib/studio/account";
import { aiAllowance } from "@/lib/studio/limits";
import { activeProvider } from "@/lib/studio/ai";
import { allowance } from "@/lib/ai/access";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = await studioUser(req);
  if (!user) return unauth();
  const provider = activeProvider();
  const ai = provider === "anthropic" ? await allowance(user) : { access: provider !== "mock", ...(await aiAllowance(user)) };
  return NextResponse.json(
    {
      ok: true,
      user: { name: user.name, email: user.email, image: user.image, plan: user.plan },
      ai: { provider, ...ai },
    },
    { headers: { "cache-control": "no-store" } },
  );
}
