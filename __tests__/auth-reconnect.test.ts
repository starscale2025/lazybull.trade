// A login is looked up in the database, so the auth adapter has to survive a
// first connection that failed: the next lookup must dial again.
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { Adapter } from "next-auth/adapters";

const seen = vi.hoisted(() => ({ adapter: null as Adapter | null, dials: 0 }));

vi.mock("next-auth", () => ({
  default: (config: { adapter: Adapter }) => {
    seen.adapter = config.adapter;
    return { handlers: {}, auth: vi.fn(), signIn: vi.fn(), signOut: vi.fn() };
  },
}));
vi.mock("next-auth/providers/google", () => ({ default: () => ({}) }));
vi.mock("../lib/db/events", () => ({ logServerEvent: vi.fn() }));
vi.mock("mongodb", async (original) => {
  const real = await original<typeof import("mongodb")>();
  class MongoClient {
    async connect() {
      seen.dials += 1;
      if (seen.dials === 1) throw new Error("the database is away");
      return this;
    }
    db() {
      return { collection: () => ({ findOne: async () => null }) };
    }
  }
  return { ...real, MongoClient };
});

const before = process.env.MONGODB_URI;
beforeAll(() => {
  process.env.MONGODB_URI = "mongodb://127.0.0.1:1/";
  globalThis._lbMongo = undefined;
});
afterAll(() => {
  if (before === undefined) delete process.env.MONGODB_URI;
  else process.env.MONGODB_URI = before;
  globalThis._lbMongo = undefined;
});

it("looks a login up again after the first connection failed", async () => {
  await import("../lib/auth");
  await expect(seen.adapter!.getSessionAndUser!("a-login")).rejects.toThrow("away");
  await expect(seen.adapter!.getSessionAndUser!("a-login")).resolves.toBeNull();
  expect(seen.dials).toBe(2);
});
