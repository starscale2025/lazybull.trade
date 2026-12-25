// /seal/17 when the register has no entry 17. A typing mistake most of the
// time, and otherwise a number somebody made up: the page has to say so.

import { Footer } from "@/components/Footer";
import { Nav } from "@/components/Nav";
import { CalmLink } from "@/components/calm/kit";
import { newest } from "@/lib/studio/register";

export default async function NoEntry() {
  const last = await newest().catch(() => null);
  return (
    <div className="page-aura flex min-h-screen flex-col overflow-x-clip bg-bg text-fg">
      <Nav />
      <main className="shell grid flex-1 content-center py-28">
        <div className="t-eyebrow text-brand-ink">The register of seals</div>
        <h1 className="mt-3 font-display text-[clamp(2.75rem,6vw,5rem)] leading-[0.96] tracking-[-0.04em] text-balance">No such entry.</h1>
        <p className="mt-5 max-w-[46ch] text-[1.1875rem] leading-[1.5] text-fg-dim">
          {last ? (last.no === 1 ? "The register has one entry so far, and it is number 1." : `The register goes from 1 to ${last.no.toLocaleString("en-US")} today.`) : "Nothing has been entered in the register yet."} If a picture or a message gave you this
          number, this site didn’t.
        </p>
        <div className="mt-9">
          <CalmLink href="/seal">Look up another number</CalmLink>
        </div>
      </main>
      <Footer />
    </div>
  );
}
