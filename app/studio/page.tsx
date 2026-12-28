import type { Metadata } from "next";
import Image, { type StaticImageData } from "next/image";
import type { CSSProperties } from "react";
import { Nav } from "@/components/Nav";
import { Footer } from "@/components/Footer";
import { Coins } from "@/components/studio/Coins";
import { Download } from "@/components/studio/Download";
import css from "@/components/studio/studio.module.css";
import { release } from "@/lib/studio/release";
import app from "@/assets/studio/app.webp";
import changes from "@/assets/studio/changes.webp";
import coins from "@/assets/studio/coins.jpg";
import field from "@/assets/studio/field.webp";
import gauntlet from "@/assets/studio/gauntlet.webp";

export const metadata: Metadata = {
  // Per-route canonical, as on every route: the root layout sets none.
  alternates: { canonical: "/studio" },
  title: "Studio for Mac — lazybull",
  description:
    "Say a trading idea in plain words. An AI writes the strategy, your Mac tests it on past prices and then tries to break it, and you see how much of it was luck. Free, on paper only.",
  openGraph: {
    type: "website",
    siteName: "lazybull",
    url: "/studio",
    title: "LazyBull Studio for Mac",
    description: "Say your trading idea. See how much is luck.",
  },
  twitter: {
    card: "summary_large_image",
    title: "LazyBull Studio for Mac",
    description: "Say your trading idea. See how much is luck.",
  },
};

// /studio has one job: get the app onto a Mac. The hero makes the app's point
// before the app does, with coins flipped in the visitor's own browser; the
// parts below show it, one picture each; then what it is not, and how to open
// it. The pictures lie in assets/studio, the facts of the release in
// lib/studio/release.json (scripts/studio-release.mjs writes both that and the
// file). No picture here shows a real market: they are the app on made-up ones,
// and each one that shows a result says so.

const APPLE = "https://support.apple.com/guide/mac-help/open-a-mac-app-from-an-unidentified-developer-mh40616/mac";

function Shot({ src, alt, sizes, look, tall, eager }: { src: StaticImageData; alt: string; sizes: string; look?: string; tall?: string; eager?: boolean }) {
  return (
    <div className={css.window} style={{ "--look": look, "--tall": tall } as CSSProperties}>
      <Image src={src} alt={alt} sizes={sizes} loading={eager ? "eager" : "lazy"} />
    </div>
  );
}

const NOT = [
  ["It places no trades.", "There is no broker in it and no way to connect one. Everything happens on paper, on your Mac."],
  ["It gives no advice.", "It tells you how a rule did on past prices, and how easily luck could have done the same. What you do with that is yours."],
  ["It cannot see ahead.", "A high score means a rule was hard to break, not that it goes on working. And so far we have tested the score itself only on made-up markets."],
] as const;

export default function StudioPage() {
  return (
    <main className="deck tap-floor flex min-h-screen flex-col bg-bg text-fg">
      <Nav />

      <Coins
        still={<Image src={coins} alt="" sizes="100vw" />}
        what={
          <p>
            <b>This light is 20,000 coins</b>, flipped in your browser just now. Heads, hold a made-up market for three weeks. Tails, stay
            out. After ten years the luckiest looks like a genius.
          </p>
        }
      >
        <div className={`shell ${css.say}`}>
          <p className="deck-eyebrow deck-rise">LazyBull Studio for Mac</p>
          <h1 id="studio-title" className="deck-h1 deck-rise mt-5" style={{ "--i": 1 } as CSSProperties}>
            <span>Say your trading idea.</span> <span className="deck-accent">See how much is luck.</span>
          </h1>
          <p className={`deck-lede deck-rise ${css.lede}`} style={{ "--i": 2 } as CSSProperties}>
            Type it in plain words and an AI writes the strategy. Your Mac tests it on past prices, then does its best to break it.
          </p>
          <div className="deck-rise mt-7" style={{ "--i": 3 } as CSSProperties}>
            <Download />
          </div>
        </div>
      </Coins>

      <section aria-labelledby="studio-words" className={css.night}>
        <div className="shell pb-[clamp(2.5rem,6vw,4.5rem)] pt-[clamp(1rem,2.5vw,2rem)]">
          <Shot src={app} sizes="(max-width: 767px) 640px, (max-width: 1400px) 97vw, 1360px" look="-11.25rem" tall="22.5rem" eager alt="The chat in LazyBull Studio. Somebody writes: Stay in while the price is above its 200-day average, and get out below it. The AI says in two sentences what it built, and a card shows what came of it: $10,000 became $18,481. It made less than just holding, but fell much less on the way. Below are buttons: Is it just luck? What could next year bring? Make it better. Try other markets." />
          <p className={css.note}>One strategy on a made-up market, 2015 to 2024. No real trades.</p>
          <div className="mt-10 grid gap-x-16 gap-y-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
            <h2 id="studio-words" className="deck-h2">
              No code, <span className="deck-accent">unless you want it.</span>
            </h2>
            <p className="deck-lede max-w-[38rem]">
              Say what the strategy should do. The AI writes it, your Mac tries it on years of daily prices, and you see what your money would
              have become. Ask why, change it, try it on gold: all in plain words. The code is one click away, with every instrument a quant
              could want, or it stays out of your sight.
            </p>
          </div>
        </div>
      </section>

      <section aria-labelledby="studio-coin" className="section-y">
        <div className="shell">
          <div className="grid gap-x-16 gap-y-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
            <h2 id="studio-coin" className="deck-h2">
              The white line up there <span className="deck-accent">is a coin.</span>
            </h2>
            <p className="deck-lede max-w-[38rem]">
              It knew nothing, and still made five times its money. So Studio tries to break every strategy before a market does: costs
              doubled, each trade a day late, the best trades gone, a crash, 200 other markets, 1,000 monkeys beside it. The coin gets 20
              out of 100.
            </p>
          </div>
          <div className="mt-10">
            <Shot src={gauntlet} sizes="(max-width: 767px) 980px, (max-width: 1400px) 97vw, 1360px" look="0%" tall="25rem" alt="The Gauntlet in LazyBull Studio. A beam of light passes eight panes, one for each trial, and grows thin at the sixth, 200 other markets. The verdict: 20 out of 100, much of this could be luck." />
          </div>
          <p className={css.note}>The best of the first 20,000 coins, number 6,008, in the app&rsquo;s Gauntlet. A made-up market, no real trades.</p>
        </div>
      </section>

      <section aria-labelledby="studio-evolve" className="pb-[clamp(4rem,9vw,6rem)]">
        <div className="shell grid items-center gap-x-16 gap-y-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <div className="lg:order-2">
            <h2 id="studio-evolve" className="deck-h2">
              Let it evolve. <span className="deck-accent">Read every change.</span>
            </h2>
            <p className="deck-lede mt-5">
              Studio breeds twenty children from a strategy, one change in each, and tries them all in 200 made-up markets. Keep one, and you
              see every line that went, every line that came, and what it did to the score.
            </p>
          </div>
          <div>
            <Shot src={changes} sizes="(max-width: 767px) 790px, (max-width: 1023px) 96vw, (max-width: 1400px) 62vw, 860px" look="44%" tall="25rem" alt="What changed: one line of code taken out in red, three put in, in green, and the scores before and after. Proof went from 17.4 to 60.9." />
            <p className={css.note}>Three generations of one strategy, on a made-up market.</p>
          </div>
        </div>
      </section>

      <section aria-labelledby="studio-seal" className={`${css.night} ${css.field}`}>
        <div className="shell pt-[clamp(3rem,7vw,5.5rem)] lg:grid lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
          <div className="lg:col-start-2">
            <h2 id="studio-seal" className="deck-h2">
              Then let days nobody has seen <span className="deck-accent">be the judge.</span>
            </h2>
            <p className="deck-lede mt-5">
              Seal a strategy, and its code and its promise can no longer change. Every new day it keeps its word, it grows. When it falls too
              far behind, it gets a stone, and the stone stays.
            </p>
            <p className={css.note}>Strategies on five made-up markets. In yours, the days are real.</p>
          </div>
        </div>
        <Image src={field} alt="The Field in LazyBull Studio: sealed strategies as flowers of green light in rows, one of them orange and drooping, a seedling on its first day, and three gravestones that say what was promised and what was kept." sizes="(max-width: 1023px) max(775px, 100vw), max(1610px, 106vw)" />
      </section>

      <section aria-labelledby="studio-not" className="section-y">
        <div className="shell grid gap-x-16 gap-y-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
          <h2 id="studio-not" className="deck-h2">
            What it is <span className="deck-accent">not.</span>
          </h2>
          <div>
            <dl>
              {NOT.map(([what, why]) => (
                <div key={what} className="border-t border-border py-5 first:border-t-0 first:pt-0">
                  <dt className="deck-h3">{what}</dt>
                  <dd className="mt-2 max-w-[38rem] text-[0.9375rem] leading-relaxed text-fg-dim">{why}</dd>
                </div>
              ))}
              <div className="border-t border-border pt-5">
                <dt className="deck-h3">The AI is by invitation.</dt>
                <dd className="mt-2 max-w-[38rem] text-[0.9375rem] leading-relaxed text-fg-dim">
                  If we have let your account in, sign in and it works: Claude answers, through our server. Or connect your own
                  key, from xAI, which bills you itself, or from Groq, which has a free plan. It is kept in your Mac&rsquo;s
                  Keychain, and what you type goes to them, not to us. Without either, everything else still works.
                </dd>
              </div>
            </dl>
          </div>
        </div>
      </section>

      <section id="get" aria-labelledby="studio-get" className="scroll-mt-16 border-t border-border">
        <div className="shell section-y grid gap-x-16 gap-y-14 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
          <div>
            <h2 id="studio-get" className="deck-h1">
              Break an idea <span className="deck-accent">today.</span>
            </h2>
            <div className="mt-8">
              <Download />
            </div>
          </div>
          {!release.signed && (
            <div id="open" className="scroll-mt-20">
              <h3 className="deck-h2">Opening it the first time</h3>
              <p className="mt-4 max-w-[38rem] text-[0.9375rem] leading-relaxed text-fg-dim">
                Studio is not registered with Apple yet, so your Mac stops it once. It is right to: Apple has not looked at this app. You can
                wait until it has, or open it yourself.
              </p>
              <ol className="mt-7 max-w-[38rem]">
                {[
                  ["Open it once.", "Drag LazyBull Studio into Applications and open it there. Your Mac says it cannot check it. Click Done, not Move to Trash."],
                  ["Allow it.", "Within the hour, go to System Settings, Privacy & Security. Scroll down to Security and click Open Anyway."],
                  ["Confirm it.", "Enter your password. From then on it opens like any other app."],
                ].map(([what, how], i) => (
                  <li key={what} className="grid grid-cols-[2.25rem_minmax(0,1fr)] border-t border-border py-4">
                    <span aria-hidden className="deck-figure text-[1.5rem] text-brand-ink">
                      {i + 1}
                    </span>
                    <span className="text-[0.9375rem] leading-relaxed text-fg-dim">
                      <b className="font-medium text-fg">{what}</b> {how}
                    </span>
                  </li>
                ))}
              </ol>
              <p className={css.facts}>
                <a href={APPLE} target="_blank" rel="noopener noreferrer">
                  What Apple says about this
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              </p>
              <p className={css.facts}>
                Do it only for a copy from this page. Its checksum (SHA&#8209;256):
                <br />
                <span className={css.sum}>{release.sha256}</span>
              </p>
            </div>
          )}
        </div>
      </section>
      <Footer />
    </main>
  );
}
