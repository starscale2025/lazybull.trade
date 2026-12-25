// /seal/17: one entry of the register, as it was signed.
//
// For somebody who has only a number, from a picture or a message. It shows the
// text byte for byte with its signature, because that is all a stamp is, and
// how to check it with tools that aren't ours.

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Footer } from "@/components/Footer";
import { Nav } from "@/components/Nav";
import { CalmLink } from "@/components/calm/kit";
import { Rosette } from "@/components/seal/Rosette";
import styles from "@/components/seal/seal.module.css";
import { entryNo } from "@/lib/studio/register";
import { read } from "@/lib/studio/stamp";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ no: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { no } = await params;
  return { title: `Entry ${/^\d{1,12}$/.test(no) ? Number(no) : ""} in the register of seals — lazybull`, robots: { index: false } };
}

export default async function EntryPage({ params }: Params) {
  const { no } = await params;
  const entry = /^\d{1,12}$/.test(no) ? await entryNo(Number(no)).catch(() => null) : null;
  const said = entry && read(entry.text);
  if (!entry || !said) notFound();
  const at = new Date(said.at);
  const many = (n: number, one: string) => `${n.toLocaleString("en-US")} ${one}${n === 1 ? "" : "s"}`;
  return (
    <div className="page-aura flex min-h-screen flex-col overflow-x-clip bg-bg text-fg">
      <Nav />
      <main className="shell grid flex-1 grid-cols-[minmax(0,1fr)] items-start gap-x-16 gap-y-12 pb-28 pt-[clamp(2.5rem,6vw,5rem)] lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <div className={styles.rise}>
          <div>
            <div className="t-eyebrow text-brand-ink">Entry {said.no.toLocaleString("en-US")} in the register of seals</div>
            <h1 className="mt-3 font-display text-[clamp(2.5rem,5.4vw,4.5rem)] leading-[0.98] tracking-[-0.04em] text-balance">
              {at.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}, <span className="t-accent block">{said.at.slice(11, 19)} UTC</span>
            </h1>
            <p className="mt-6 max-w-[52ch] text-[1.0625rem] leading-[1.6] text-fg-dim">
              At that moment this site was given <b className="text-fg">{many(said.seals, "fingerprint")}</b>, the way LazyBull Studio sends one for each strategy that is sealed, and signed what you see below. It got nothing else, so it can’t say what stands
              behind them or how it did. Whoever sealed something can show it, with a seal file.{" "}
              {said.account ? `It came from an account that had ${many(said.account.fields, "field")} with ${many(said.account.seals, "seal")} in all.` : "It came without an account."}
            </p>
          </div>
          <div className="mt-9 flex flex-wrap gap-x-7 gap-y-3">
            <CalmLink href="/seal">Check a seal file</CalmLink>
            {said.no > 1 && <CalmLink href={`/seal/${said.no - 1}`}>The entry before it</CalmLink>}
          </div>
          <div className="mt-12">
            <h2 className="text-[0.9375rem] font-semibold">What was signed</h2>
            <pre className="t-data mt-3 overflow-x-auto rounded-2xl bg-surface p-5 text-[0.8125rem] leading-[1.75] text-fg-dim">{entry.text}</pre>
            <h2 className="mt-7 text-[0.9375rem] font-semibold">The signature, and the public key it fits</h2>
            <p className="t-data mt-3 break-all text-[0.8125rem] leading-[1.75] text-fg-dim">{entry.sig}</p>
            <p className="t-data mt-2 break-all text-[0.8125rem] leading-[1.75] text-fg-dim">{entry.key}</p>
            <p className="mt-4 max-w-[60ch] t-body-sm text-fg-faint">
              Ed25519 over the text exactly as it stands, without a line break at the end. Both are written in base64url. The last line is the SHA-256 of the entry before this one, so the register can’t be changed in
              the middle without everything after it changing too. The same as data: <Link className="calm-link" href={`/api/studio/stamp?no=${said.no}`} prefetch={false}>entry {said.no}</Link>.
            </p>
          </div>
        </div>
        <div className={`${styles.drop} ${styles.glow} lg:sticky lg:top-28`} style={{ color: "var(--brand-ink)" }}>
          <Rosette hash={said.chain} draws />
        </div>
      </main>
      <Footer />
    </div>
  );
}
