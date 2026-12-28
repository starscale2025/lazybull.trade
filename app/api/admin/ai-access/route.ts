// POST /api/admin/ai-access: what the buttons on /admin/access do.
//
// Four locks, each before the next is tried:
//   1. the request comes from a page of this site, not from another one;
//   2. the signed-in person is an admin (lib/admin.ts). Everybody else gets the
//      404 of a page that doesn't exist;
//   3. not too often;
//   4. for everything that gives more: a six-digit code from the admin's phone,
//      each good for one time (lib/ai/admin-code.ts).
// Taking away needs no code, so that it is always quick: removing a person, and
// switching the AI off. Every change is written down with who made it.

import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { cleanEmail, invite, overview, remove, setPolicy } from "@/lib/ai/access";
import { checkCode } from "@/lib/ai/admin-code";
import { consume } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const Email = z.string().max(254).transform(cleanEmail).pipe(z.email());
const Code = z.string().regex(/^\d{3}\s?\d{3}$/);
const Body = z.discriminatedUnion("do", [
  z.strictObject({ do: z.literal("invite"), emails: z.array(Email).min(1).max(20), days: z.number().int().min(1).max(90), perDay: z.number().int().min(1).max(500), code: Code }),
  z.strictObject({ do: z.literal("rules"), on: z.literal(true), who: z.enum(["invited", "everyone"]), dollarsPerDay: z.number().min(1).max(200), perDay: z.number().int().min(1).max(100), code: Code }),
  z.strictObject({ do: z.literal("remove"), email: Email }),
  z.strictObject({ do: z.literal("off") }),
]);

const answer = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
const no = (error: string, status: number) => answer({ ok: false, error }, status);

const SAY = {
  wrong: "That code isn’t right.",
  used: "That code was used already. Wait for the next one.",
  locked: "Too many wrong codes. Try again in a quarter of an hour.",
  not_set_up: "The phone code isn’t set up on the server yet.",
};

function fromHere(req: Request): boolean {
  // Browsers send both and no page can change them.
  if (req.headers.get("sec-fetch-site") !== "same-origin") return false;
  const origin = req.headers.get("origin");
  if (!origin) return false;
  try {
    return new URL(origin).host === (req.headers.get("host") ?? new URL(req.url).host);
  } catch {
    return false;
  }
}

export async function POST(req: Request) {
  if (!fromHere(req)) return no("not found", 404);
  const session = await auth().catch(() => null);
  const me = session?.user?.email;
  if (!me || !isAdmin(me)) return no("not found", 404);
  if (!(await consume(`admin-ai:${cleanEmail(me)}`, 30))) return no("Too fast. Wait a minute.", 429);

  if (!req.headers.get("content-type")?.startsWith("application/json")) return no("bad request", 400);
  const text = await req.text().catch(() => "");
  let raw: unknown = null;
  try { raw = text.length <= 10_000 ? JSON.parse(text) : null; } catch { /* refused below */ }
  const parsed = Body.safeParse(raw);
  if (!parsed.success) {
    const at = parsed.error.issues[0]?.path[0];
    return no(at === "emails" ? "One of these isn’t an email address." : at === "code" ? "The code has six digits." : "Something in the form isn’t right.", 400);
  }
  const b = parsed.data, by = cleanEmail(me);

  try {
    if ("code" in b) {
      const code = await checkCode(b.code);
      if (code !== "ok") return no(SAY[code], code === "locked" ? 429 : 403);
    }
    if (b.do === "invite") await invite(b.emails, b.days, b.perDay, by);
    else if (b.do === "remove") await remove(b.email, by);
    else if (b.do === "off") await setPolicy({ on: false }, by);
    else await setPolicy({ on: true, who: b.who, dollarsPerDay: b.dollarsPerDay, perDay: b.perDay }, by);
    return answer({ ok: true, now: await overview() });
  } catch (e) {
    console.error("ai access: an admin's change failed:", e instanceof Error ? e.name : "error");
    return no("That didn’t work. Load the page again to see how things stand.", 500);
  }
}
