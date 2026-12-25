// /seal: check a proof from LazyBull Studio (the Mac app).
//
// The page itself only brings the public key and the explanation. Everything
// that is checked is checked in the visitor's browser (components/seal/Checker,
// lib/studio/proof.ts), so nobody has to hand their file, or their trust, to a
// server. What a seal can't show stands on the page as large as what it can.

import type { Metadata } from "next";
import { Footer } from "@/components/Footer";
import { Nav } from "@/components/Nav";
import { Checker } from "@/components/seal/Checker";
import { newest, stampKey, entryNo } from "@/lib/studio/register";
import { read } from "@/lib/studio/stamp";

export const metadata: Metadata = {
  alternates: { canonical: "/seal" },
  title: "Check a sealed strategy — lazybull",
  description: "Was a trading strategy written down before its days happened? Drop a seal file from LazyBull Studio and your browser works it out again.",
};

export const dynamic = "force-dynamic";

/** Whose rosette the empty page wears: the newest entry's. */
async function face(): Promise<string> {
  try {
    const last = await newest();
    const entry = last && (await entryNo(last.no));
    return (entry && read(entry.text)?.chain) || FIRST;
  } catch {
    return FIRST;
  }
}
/** sha256("lazybull.us") */
const FIRST = "dbcadbd61ba04944983b2a404cd6df6202bd95e2ad857f2b79b7c079789aab0d";

const STEPS: [string, string][] = [
  ["The stamp is ours", "It is signed with a key that only this site has, and our register has it word for word."],
  ["Nothing was changed", "A seal has a fingerprint, and the fingerprint is what was stamped. One letter more and it is another one."],
  ["Nothing was left out", "One stamp covers every seal of a field and every day of each. The register says how many there are today, so a file that shows less can’t hide it."],
  ["There is one story of it", "A field can go on in our register and never go back. A seal can’t have “buys” and “sells” stamped for the same day. Whoever wants both has to seal twice, and then there are two seals."],
  ["Our clock is in it", "Every order carries the time at which this site first saw it, and that is part of what was signed."],
  ["The account is worked out here", "The file claims no results. Your browser starts an account in cash and lets it do, at each opening, what had been stamped before that moment. An order that came late counts from when it came. A coin never closes, so there an order counts from the next midnight UTC."],
];

export default async function SealPage() {
  const key = stampKey();
  return (
    <div className="page-aura flex min-h-screen flex-col overflow-x-clip bg-bg text-fg">
      <Nav />
      <main className="flex-1">
        <Checker keys={key ? [key.pub] : []} face={key ? await face() : FIRST} />
        <section className="shell grid gap-x-16 gap-y-14 border-t border-border-soft pb-28 pt-16 lg:grid-cols-[1.35fr_1fr]">
          <div>
            <h2 className="font-display text-[clamp(1.75rem,3vw,2.5rem)] leading-[1.05] tracking-[-0.03em]">What your browser works out, in this order</h2>
            <ol className="mt-8 space-y-6">
              {STEPS.map(([name, text], i) => (
                <li key={name} className="grid grid-cols-[2.25rem_1fr] text-[1rem] leading-[1.6]">
                  <span aria-hidden className="t-data pt-[0.1em] text-[0.875rem] text-brand-ink">{i + 1}</span>
                  <span className="max-w-[54ch] text-fg-dim"><b className="font-semibold text-fg">{name}.</b> {text}</span>
                </li>
              ))}
            </ol>
          </div>
          <div>
            <h2 className="font-display text-[clamp(1.75rem,3vw,2.5rem)] leading-[1.05] tracking-[-0.03em]">What no seal can show</h2>
            <div className="mt-8 max-w-[44ch] space-y-5 text-[1rem] leading-[1.6] text-fg-dim">
              <p>What you are not shown. Somebody may have tried a thousand strategies and sealed one, or keep other fields that this one says nothing about.</p>
              <p>Whether its promise was honest. Its name, what it promised and how many tries it took were written by its owner’s Studio, and a changed Studio can write anything. That it was written by then is all we know.</p>
              <p>Where its orders came from. When they were given is checked, and what came of them. That the sealed rules gave them can only be checked by somebody who gets to see the rules.</p>
              <p>Anything about days to come. A seal says what was written and what happened next, and stops there.</p>
              <p>A trade. Nothing here was bought or sold. The accounts are worked out from prices, with costs. Whether anyone could have had those prices, they can’t say.</p>
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}
