// How the guide reaches the chart on /pro. The page puts its desk here while it
// is open; the guide's window, which lives in the root layout, takes it from here.
// Neither imports the other.
import { useSyncExternalStore } from "react";
import type { Bar } from "@/components/pro/chartCore";
import type { Reading } from "@/lib/pro/reader";
import type { StagedTrade, VoiceActions, WorkspaceState } from "@/lib/pro/voice/types";

export type DeskView = WorkspaceState & {
  name: string;
  /** The bars on screen belong to this stock and this bar size, and are all there. */
  ready: boolean;
  bars: Bar[];
  /** Made-up prices: the feed isn't answering. */
  synthetic: boolean;
  noFeed: boolean;
};
export type Desk = {
  actions: VoiceActions;
  view: () => DeskView;
  /** Draws the levels, and the trend lines of the bar size on screen. How many of each. */
  mark: (r: Reading) => { levels: number; lines: number };
  unmark: () => void;
  place: (t: StagedTrade) => { ok: boolean; say: string };
};

let desk: Desk | null = null;
const heard = new Set<() => void>();
const tell = () => heard.forEach((f) => f());
const hear = (f: () => void) => { heard.add(f); return () => { heard.delete(f); }; };

/** The page's own effect calls this, and what it gives back when the page goes. */
export function setDesk(d: Desk): () => void {
  desk = d; tell();
  return () => { if (desk === d) { desk = null; tell(); } };
}
export const deskNow = () => desk;
export const useDesk = () => useSyncExternalStore(hear, deskNow, () => null);

export const until = async (true_: () => boolean, ms: number): Promise<boolean> => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 60))) if (true_()) return true;
  return true_();
};
/** The desk with its bars there; null when it doesn't come. */
export const readyDesk = async (ms = 12_000): Promise<Desk | null> => ((await until(() => !!desk && (desk.view().ready || desk.view().noFeed), ms)) ? desk : null);
