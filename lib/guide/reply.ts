// How Claude puts more than words into its answer:
//   [[/learn]]                      offers a page as a button
//   [[go:/learn]]                   opens it
//   [[do:add_indicator {"indicator":"rsi"}]]   works the chart (./acts.ts)
// Only addresses of ./site.ts (placeOf) and acts of ./acts.ts count. Whatever
// else stands between the brackets is dropped, never shown and never followed.
import { isAct, type Act } from "./acts";
import { placeOf, type Said } from "./site";

const MARK = /\[\[\s*(?:do:\s*([a-z_]+)\s*(\{[\s\S]*?\})?|(go:)?\s*([^\]\s]*))\s*\]\]/g;
const ANY = /\[\[[^\]]*\]\]/g; // what looks like a mark and isn't one of ours
export type Reply = Said & { acts: Act[] };

/** Safe to call on half an answer while it is still coming in. */
export function readReply(raw: string): Reply {
  const places: string[] = [], acts: Act[] = [];
  let go: string | undefined;
  const text = raw
    .replace(MARK, (_, tool: string | undefined, json: string | undefined, opens: string | undefined, href: string | undefined) => {
      if (tool) {
        let args: unknown = {};
        try { if (json) args = JSON.parse(json); } catch { return ""; }
        if (isAct(tool) && acts.length < 12) acts.push({ tool, args: args as Act["args"] });
        return "";
      }
      const place = placeOf(href ?? "");
      if (place && opens) go ??= place.href;
      else if (place && !places.includes(place.href)) places.push(place.href);
      return "";
    })
    .replace(ANY, "")
    .replace(/\[(?:\[(?:(?!\]\])[\s\S])*)?$/, "") // a mark that has only half arrived
    .replace(/\*\*|__|`/g, "")
    .replace(/^#+\s*/gm, "")
    .replace(/[ \t]+$/gm, "").replace(/ {2,}/g, " ").replace(/ ([.,!?])/g, "$1")
    .replace(/\n{3,}/g, "\n\n").trim();
  return { text, places: places.filter((h) => h !== go).slice(0, 4), go, acts };
}
