// How much copilot each plan gets per UTC day. Counted with the same
// consumeDaily as /api/explain (lib/billing/usage.ts), BEFORE the model is
// called, so a capped request costs nothing.
//
// Two meters, because they cost differently: a chat or an edit is a full
// answer from the larger model; a completion is the few words of ghost text
// the editor asks for while you type, from the small fast one.
//
// These are starting numbers, not pricing-page promises: nothing on /pricing
// mentions Studio yet. Revisit them with real usage before they are printed.

import type { Plan } from "@/lib/billing/types";
import { peekDaily } from "@/lib/billing/usage";

export type StudioLimits = { chatsPerDay: number | null; completionsPerDay: number | null };

export const STUDIO_AI_LIMITS: Record<Plan, StudioLimits> = {
  free: { chatsPerDay: 20, completionsPerDay: 150 },
  plus: { chatsPerDay: 200, completionsPerDay: 2000 },
  pro: { chatsPerDay: 600, completionsPerDay: null },
  power: { chatsPerDay: null, completionsPerDay: null },
};

export type StudioMeter = "chat" | "complete";

export const meterKind = (m: StudioMeter) => (m === "complete" ? "studio-complete" : "studio-chat");
export const meterLimit = (plan: Plan, m: StudioMeter) =>
  m === "complete" ? STUDIO_AI_LIMITS[plan].completionsPerDay : STUDIO_AI_LIMITS[plan].chatsPerDay;

/** Today's tally for /api/studio/me, without counting anything. */
export async function aiAllowance(user: { id: string; plan: Plan }) {
  const key = `user:${user.id}`;
  const [chat, complete] = await Promise.all([peekDaily(meterKind("chat"), key), peekDaily(meterKind("complete"), key)]);
  return {
    chats: { used: chat.count, limit: meterLimit(user.plan, "chat") },
    completions: { used: complete.count, limit: meterLimit(user.plan, "complete") },
    resetsAt: chat.resetsAt,
  };
}

/** The 402 body, shaped like lib/billing/gate.ts's PaywallBody so clients read one contract. */
export function studioPaywall(plan: Plan, limit: number | null) {
  return {
    ok: false as const,
    error: "studio_ai_cap" as const,
    plan,
    ...(typeof limit === "number" ? { limit } : {}),
    upgrade: plan === "free" ? ("/pricing#plus" as const) : ("/pricing#pro" as const),
  };
}
