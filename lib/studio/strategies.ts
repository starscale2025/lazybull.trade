// The strategy registry the engine plan calls for: what a Studio user has
// published from the Mac. One row per (user, file); publishing the same file
// again bumps its version when the code changed and keeps a short history.
//
// Heavy data (equity curves, sweeps, trade lists) stays on the Mac. What
// syncs is the code, its settings, and the headline numbers of the run it was
// published with, plus that run's reproducibility fingerprint, so a
// second machine can re-run it and check it gets the same answer.

import { createHash } from "node:crypto";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { db } from "@/lib/mongo";

export const MAX_STRATEGY_BODY_BYTES = 128_000;
export const MAX_STRATEGIES_PER_USER = 200;
const HISTORY = 50;
const COL = "studio_strategies";

const finite = z.number().finite();

export const StrategyInput = z.strictObject({
  file: z.string().regex(/^[\w.-]{1,80}\.py$/),
  name: z.string().min(1).max(80),
  code: z.string().min(1).max(100_000),
  params: z.record(z.string().max(40), finite).refine((o) => Object.keys(o).length <= 20, "at most 20 settings"),
  dataset: z.string().max(80).optional(),
  metrics: z
    .strictObject({
      sharpe: finite.optional(),
      total_return: finite.optional(),
      max_drawdown: finite.optional(),
      trades: finite.optional(),
      win_rate: finite.optional(),
      exposure: finite.optional(),
      benchmark_return: finite.optional(),
    })
    .optional(),
  run: z
    .strictObject({
      id: z.string().max(40),
      code_sha256: z.string().regex(/^[a-f0-9]{64}$/),
      dataset_fingerprint: z.string().max(40),
      engine: z.string().max(20).optional(),
    })
    .optional(),
});
export type StrategyInput = z.infer<typeof StrategyInput>;

export type StrategyDoc = StrategyInput & {
  _id: ObjectId;
  userId: string;
  sha: string;
  version: number;
  history: { version: number; sha: string; at: Date; sharpe: number | null }[];
  createdAt: Date;
  updatedAt: Date;
};

export class StrategyLimitError extends Error {}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

let indexed: Promise<void> | null = null;
async function col() {
  const c = (await db()).collection<StrategyDoc>(COL);
  indexed ??= c
    .createIndex({ userId: 1, file: 1 }, { unique: true })
    .then(() => undefined)
    .catch((e) => {
      indexed = null;
      throw e;
    });
  await indexed;
  return c;
}

/** Publish (insert or update) one strategy. Returns the stored row without its history. */
export async function publishStrategy(userId: string, input: StrategyInput, now = new Date()) {
  const c = await col();
  const sha = sha256(input.code);
  const existing = await c.findOne({ userId, file: input.file }, { projection: { sha: 1, version: 1 } });

  if (!existing) {
    if ((await c.countDocuments({ userId })) >= MAX_STRATEGIES_PER_USER) {
      throw new StrategyLimitError(`You can publish up to ${MAX_STRATEGIES_PER_USER} strategies.`);
    }
    const doc: StrategyDoc = {
      ...input,
      _id: new ObjectId(),
      userId,
      sha,
      version: 1,
      history: [{ version: 1, sha, at: now, sharpe: input.metrics?.sharpe ?? null }],
      createdAt: now,
      updatedAt: now,
    };
    try {
      await c.insertOne(doc);
    } catch (e) {
      // Two publishes of a brand-new file raced; the unique index let one in. Retry as an update.
      if ((e as { code?: number }).code === 11000) return publishStrategy(userId, input, now);
      throw e;
    }
    return { ...strip(doc), changed: true };
  }

  const changed = existing.sha !== sha;
  const version = changed ? existing.version + 1 : existing.version;
  // Results (dataset, metrics, run) travel as one group. New code, or a publish
  // that brings results, replaces the whole group and $unsets what it leaves out,
  // so a row never mixes a new file's code with an old run's numbers. Re-publishing
  // the same code without results keeps the ones that still describe it.
  const RESULTS = ["dataset", "metrics", "run"] as const;
  const bringsResults = RESULTS.some((k) => input[k] !== undefined);
  const unset: Record<string, ""> = {};
  const set: Record<string, unknown> = { sha, version, updatedAt: now };
  for (const [k, v] of Object.entries(input)) if (v !== undefined) set[k] = v;
  if (changed || bringsResults) for (const k of RESULTS) if (input[k] === undefined) unset[k] = "";
  await c.updateOne(
    { _id: existing._id },
    {
      $set: set,
      ...(Object.keys(unset).length ? { $unset: unset } : {}),
      ...(changed
        ? { $push: { history: { $each: [{ version, sha, at: now, sharpe: input.metrics?.sharpe ?? null }], $slice: -HISTORY } } }
        : {}),
    },
  );
  const row = await c.findOne({ _id: existing._id });
  return { ...strip(row!), changed };
}

function strip(d: StrategyDoc) {
  const { history: _history, userId: _userId, ...rest } = d;
  void _history;
  void _userId;
  return { ...rest, id: String(d._id) };
}

/** The list Studio shows: everything but the code. */
export async function listStrategies(userId: string) {
  const c = await col();
  const rows = await c
    .find({ userId }, { projection: { code: 0, history: 0, userId: 0 } })
    .sort({ updatedAt: -1 })
    .limit(MAX_STRATEGIES_PER_USER)
    .toArray();
  return rows.map((r) => ({ ...r, id: String(r._id) }));
}

/** One strategy with its code, for pulling onto another Mac. */
export async function getStrategy(userId: string, file: string) {
  const row = await (await col()).findOne({ userId, file }, { projection: { userId: 0 } });
  return row && { ...row, id: String(row._id) };
}

/** Test-only. */
export function __resetStudioStrategies(): void {
  indexed = null;
}
