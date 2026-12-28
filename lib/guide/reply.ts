// How Claude puts a page into its answer: [[/learn]] offers it as a button,
// [[go:/learn]] opens it. Only addresses of ./site.ts count (placeOf); whatever
// else stands between the brackets is dropped, never shown and never followed.
import { placeOf, type Said } from "./site";

const MARK = /\[\[\s*(go:)?\s*([^\]\s]*)\s*\]\]/g;

/** Safe to call on half an answer while it is still coming in. */
export function readReply(raw: string): Said {
  const places: string[] = [];
  let go: string | undefined;
  const text = raw
    .replace(MARK, (_, opens: string | undefined, href: string) => {
      const place = placeOf(href);
      if (place && opens) go ??= place.href;
      else if (place && !places.includes(place.href)) places.push(place.href);
      return "";
    })
    .replace(/\[(?:\[[^\]]*\]?)?$/, "") // a mark that has only half arrived
    .replace(/\*\*|__|`/g, "")
    .replace(/^#+\s*/gm, "")
    .replace(/[ \t]+$/gm, "").replace(/ {2,}/g, " ").replace(/ ([.,!?])/g, "$1")
    .replace(/\n{3,}/g, "\n\n").trim();
  return { text, places: places.filter((h) => h !== go).slice(0, 4), go };
}
