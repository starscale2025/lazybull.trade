// Who may use the site's own Claude key, and how much of it.
//
// There is one key for the website and the Mac app. It lives in the server's
// environment (ANTHROPIC_API_KEY) and is read in one file, lib/ai/claude.ts.
// Every request that wants to spend it has to come through admit() here first.
//
//   signed in → the AI is switched on → invited (or an admin) →
//   under their own number for today → under everybody's dollars for today
//
// Unlike lib/billing/usage.ts this FAILS CLOSED. That one guards a product cap
// on a free tier, where an outage must not turn a visitor away; this one guards
// money, so when the database can't answer, nobody spends anything.
//
// The dollars are reserved BEFORE the call, at the most the call could cost, and
// corrected to what it did cost afterwards. Reserving is one atomic update with
// the limit inside its filter, so a hundred requests at once can't slip past it.
//
// Access is kept by email, because an admin can invite somebody who hasn't
// signed in yet. The email always comes from our own session or device token
// (Google is the only way to sign in), never from the request.

import { MongoServerError } from "mongodb";
import { isAdmin } from "@/lib/admin";
import { db } from "@/lib/mongo";

const DAY_MS = 86_400_000;
const PEOPLE = "ai_access";
const SETTINGS = "ai_settings";
const SPEND = "ai_spend";
const USE = "ai_use";
const LOG = "ai_access_log";

/** Dollars are counted in millionths, so that no sum is ever a fraction. */
export const MICROS = 1_000_000;
/** While you type, the editor asks often and cheaply: this many of those count like one question. */
export const SUGGESTIONS_PER_QUESTION = 20;

export type AiPolicy = {
  on: boolean;
  /** invited: only the people on the list. everyone: anybody who is signed in. */
  who: "invited" | "everyone";
  /** What everybody together may cost in one UTC day. */
  dollarsPerDay: number;
  /** Questions a day for somebody who isn't on the list, once `who` is everyone. */
  perDay: number;
};
/** What holds until an admin has decided otherwise: nobody but the admins, and little money. */
export const FIRST_POLICY: AiPolicy = { on: true, who: "invited", dollarsPerDay: 5, perDay: 20 };

export type Person = { email: string; until: Date; perDay: number; by: string; at: Date };
type PersonDoc = Omit<Person, "email"> & { _id: string };
type SpendDoc = { _id: string; micros: number; expiresAt: Date };
type UseDoc = { _id: string; day: string; email: string; question: number; suggestion: number; micros: number; expiresAt: Date };
export type LogRow = { at: Date; by: string; did: string; who?: string; note?: string };

export type AiKind = "question" | "suggestion";
export type AiUser = { email?: string | null };

export const cleanEmail = (e: string) => e.trim().toLowerCase();
const today = (now: number) => new Date(now).toISOString().slice(0, 10);
export const nextDay = (now: number) => (Math.floor(now / DAY_MS) + 1) * DAY_MS;
const gone = (now: number) => new Date(now + 40 * DAY_MS);

let indexed: Promise<unknown> | null = null;
async function store() {
  const d = await db();
  indexed ??= Promise.all([
    d.collection(SPEND).createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    d.collection(USE).createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    d.collection(USE).createIndex({ day: 1 }),
    d.collection(LOG).createIndex({ at: -1 }),
    d.collection("ai_admin_codes").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
  ]).catch(() => { indexed = null; });
  await indexed;
  return d;
}

export async function readPolicy(): Promise<AiPolicy> {
  const row = await (await store()).collection<AiPolicy & { _id: string }>(SETTINGS).findOne({ _id: "policy" });
  if (!row) return FIRST_POLICY;
  return {
    on: row.on === true,
    who: row.who === "everyone" ? "everyone" : "invited",
    dollarsPerDay: Number.isFinite(row.dollarsPerDay) ? row.dollarsPerDay : 0,
    perDay: Number.isFinite(row.perDay) ? row.perDay : 0,
  };
}

export type No = { ok: false; why: "signed_out" | "off" | "not_invited" | "person_cap" | "site_cap" | "down"; limit?: number; resetsAt?: number };
type Standing = { ok: true; email: string; limit: number; policy: AiPolicy; until: Date | null };

/** May this person use it at all? Nothing is counted. */
export async function standing(user: AiUser, now = Date.now()): Promise<Standing | No> {
  if (!user.email) return { ok: false, why: "signed_out" };
  const email = cleanEmail(user.email);
  try {
    const policy = await readPolicy();
    if (!policy.on) return { ok: false, why: "off" };
    const row = await (await store()).collection<PersonDoc>(PEOPLE).findOne({ _id: email });
    if (row && row.until.getTime() > now) return { ok: true, email, limit: row.perDay, policy, until: row.until };
    if (isAdmin(email)) return { ok: true, email, limit: 500, policy, until: null };
    if (policy.who === "everyone") return { ok: true, email, limit: policy.perDay, policy, until: null };
    return { ok: false, why: "not_invited" };
  } catch (e) {
    console.error("ai access: no answer from the database, so nobody is let in:", e instanceof Error ? e.name : "error");
    return { ok: false, why: "down" };
  }
}

const limitOf = (limit: number, kind: AiKind) => (kind === "suggestion" ? limit * SUGGESTIONS_PER_QUESTION : limit);

/** Add to a counter only while it stays under its limit. One atomic step; a full counter answers null. */
async function addUnder<T>(step: () => Promise<T | null>): Promise<T | null> {
  for (let once = 0; ; once++) {
    try {
      return await step();
    } catch (e) {
      // The filter leaves a full counter out, so the upsert tries to make a second row with its id. That is
      // the "no". It also happens when two requests make the day's first row at once, so it is asked twice.
      if (!(e instanceof MongoServerError) || e.code !== 11000) throw e;
      if (once) return null;
    }
  }
}

export type Pass = {
  ok: true;
  usage: { count: number; limit: number; resetsAt: number };
  /** Say what it really cost. `nothing`: Claude never answered, so the person gets the question back. */
  settle: (micros: number, nothing?: boolean) => Promise<void>;
};

/** Let one request through, and set aside the most it could cost. */
export async function admit(user: AiUser, kind: AiKind, mostMicros: number, now = Date.now()): Promise<Pass | No> {
  const who = await standing(user, now);
  if (!who.ok) return who;
  const day = today(now), resetsAt = nextDay(now), limit = limitOf(who.limit, kind);
  const useId = `${day}:${who.email}`, most = Math.max(1, Math.ceil(mostMicros));
  const budget = Math.floor(who.policy.dollarsPerDay * MICROS);
  try {
    const d = await store(), use = d.collection<UseDoc>(USE), spend = d.collection<SpendDoc>(SPEND);
    if (limit < 1) return { ok: false, why: "person_cap", limit: 0, resetsAt };
    const mine = await addUnder(() => use.findOneAndUpdate(
      { _id: useId, $or: [{ [kind]: { $lt: limit } }, { [kind]: { $exists: false } }] },
      { $inc: { [kind]: 1 }, $setOnInsert: { day, email: who.email, expiresAt: gone(now) } },
      { upsert: true, returnDocument: "after" },
    ));
    if (!mine) return { ok: false, why: "person_cap", limit, resetsAt };

    const all = most > budget ? null : await addUnder(() => spend.findOneAndUpdate(
      { _id: day, micros: { $lte: budget - most } },
      { $inc: { micros: most }, $setOnInsert: { expiresAt: gone(now) } },
      { upsert: true, returnDocument: "after" },
    ));
    if (!all) {
      await use.updateOne({ _id: useId }, { $inc: { [kind]: -1 } });
      return { ok: false, why: "site_cap", resetsAt };
    }

    let settled = false;
    return {
      ok: true,
      usage: { count: Number(mine[kind]) || 1, limit, resetsAt },
      settle: async (micros, nothing = false) => {
        if (settled) return;
        settled = true;
        const real = Math.max(0, Math.ceil(micros));
        try {
          await Promise.all([
            spend.updateOne({ _id: day }, { $inc: { micros: real - most } }),
            use.updateOne({ _id: useId }, { $inc: { micros: real, ...(nothing ? { [kind]: -1 } : {}) } }),
          ]);
        } catch {
          // What was set aside stays counted: too much rather than too little.
          console.error("ai access: couldn't correct what a request cost");
        }
      },
    };
  } catch (e) {
    console.error("ai access: couldn't count a request, so it isn't made:", e instanceof Error ? e.name : "error");
    return { ok: false, why: "down" };
  }
}

/** What a person reads when they aren't let through. */
export const SAY: Record<No["why"], string> = {
  signed_out: "Sign in to use the AI.",
  off: "The AI is switched off for the moment.",
  not_invited: "The AI is by invitation for now, and this account isn’t on the list yet.",
  person_cap: "That was your last question for today. It starts again at midnight UTC.",
  site_cap: "The AI has reached its limit for today. It starts again at midnight UTC.",
  down: "The AI can’t be reached just now. Try again in a minute.",
};
export const STATUS: Record<No["why"], number> = { signed_out: 401, off: 503, not_invited: 403, person_cap: 402, site_cap: 503, down: 503 };

/** Today's numbers for the app and the account page. */
export async function allowance(user: AiUser, now = Date.now()) {
  const who = await standing(user, now), resetsAt = nextDay(now);
  if (!who.ok) return { access: false as const, why: who.why, message: SAY[who.why], chats: { used: 0, limit: 0 }, completions: { used: 0, limit: 0 }, resetsAt };
  const row = await (await store()).collection<UseDoc>(USE).findOne({ _id: `${today(now)}:${who.email}` }).catch(() => null);
  return {
    access: true as const, until: who.until?.getTime() ?? null, resetsAt,
    chats: { used: row?.question ?? 0, limit: who.limit },
    completions: { used: row?.suggestion ?? 0, limit: limitOf(who.limit, "suggestion") },
  };
}

// ── what an admin does. app/api/admin/ai-access/route.ts checks who is asking ──

async function log(row: Omit<LogRow, "at">, now: number) {
  await (await store()).collection<LogRow>(LOG).insertOne({ at: new Date(now), ...row });
}

/** Written down first, done second: there is never a change without its line in the list. */
export async function invite(emails: string[], days: number, perDay: number, by: string, now = Date.now()) {
  const until = new Date(now + days * DAY_MS), people = (await store()).collection<PersonDoc>(PEOPLE);
  for (const email of new Set(emails.map(cleanEmail))) {
    await log({ by, did: "let in", who: email, note: `${days} ${days === 1 ? "day" : "days"}, ${perDay} questions a day` }, now);
    await people.replaceOne({ _id: email }, { until, perDay, by, at: new Date(now) }, { upsert: true });
  }
}

export async function remove(email: string, by: string, now = Date.now()) {
  await log({ by, did: "removed", who: cleanEmail(email) }, now);
  await (await store()).collection<PersonDoc>(PEOPLE).deleteOne({ _id: cleanEmail(email) });
}

export async function setPolicy(change: Partial<AiPolicy>, by: string, now = Date.now()) {
  const next = { ...(await readPolicy()), ...change };
  const note = `${next.on ? "on" : "off"}, ${next.who === "everyone" ? `everyone signed in, ${next.perDay} questions a day` : "invited people only"}, $${next.dollarsPerDay} a day`;
  await log({ by, did: "changed the rules", note }, now);
  await (await store()).collection<AiPolicy & { _id: string }>(SETTINGS).replaceOne({ _id: "policy" }, next, { upsert: true });
}

export async function overview(now = Date.now()) {
  const d = await store(), day = today(now);
  const [policy, people, used, spent, log] = await Promise.all([
    readPolicy(),
    d.collection<PersonDoc>(PEOPLE).find().sort({ until: -1 }).limit(500).toArray(),
    d.collection<UseDoc>(USE).find({ day }).sort({ micros: -1 }).limit(500).toArray(),
    d.collection<SpendDoc>(SPEND).findOne({ _id: day }),
    d.collection<LogRow>(LOG).find({}, { projection: { _id: 0 } }).sort({ at: -1 }).limit(30).toArray(),
  ]);
  const of = new Map(used.map((u) => [u.email, u]));
  return {
    policy,
    spentToday: (spent?.micros ?? 0) / MICROS,
    people: people.map((p) => ({
      email: p._id, until: p.until.getTime(), ended: p.until.getTime() <= now, perDay: p.perDay,
      asked: of.get(p._id)?.question ?? 0, spent: (of.get(p._id)?.micros ?? 0) / MICROS,
    })),
    log: log.map((l) => ({ ...l, at: l.at.getTime() })),
  };
}
export type Overview = Awaited<ReturnType<typeof overview>>;

/** Test-only: a fresh memory database needs its indexes again. */
export function __resetAccess() { indexed = null; }
