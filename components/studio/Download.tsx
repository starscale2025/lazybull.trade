"use client";

// The one thing /studio is for. On a Mac: the file, and what it is. Anywhere
// else there is nothing to download, so it says what it is for and hands over
// the link. Both are in the page before any script runs (studio.module.css
// shows phones the second one at once); what the browser says about itself
// settles the rest: a PC, an iPad that calls itself a Mac, a Mac too old.

import { ArrowDown, Check, Link2, Share } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { release } from "@/lib/studio/release";
import css from "./studio.module.css";

type Seen = { on: "mac" | "other"; hands: boolean; old: string | null };

type Hints = { architecture?: string; platformVersion?: string };
type Told = Navigator & { userAgentData?: { getHighEntropyValues?: (of: string[]) => Promise<Hints> } };

/** Only some browsers tell the chip and the system. Where nothing is told, nothing is claimed. */
async function tooOld(): Promise<string | null> {
  const told = await (navigator as Told).userAgentData?.getHighEntropyValues?.(["architecture", "platformVersion"]).catch(() => null);
  if (!told) return null;
  if (told.architecture === "x86") return "This Mac seems to have an Intel chip. Studio needs an Apple chip, M1 or later.";
  const [major = 0, minor = 0] = (told.platformVersion ?? "").split(".").map(Number);
  const [least, small = 0] = release.macos.split(".").map(Number);
  return major && (major < least || (major === least && minor < small)) ? `This Mac seems to run macOS ${major}.${minor}. Studio needs ${release.macos} or later.` : null;
}

export function Download() {
  const [seen, setSeen] = useState<Seen | null>(null);
  const [begun, setBegun] = useState(false);
  const [copied, setCopied] = useState(false);
  const link = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const ua = navigator.userAgent;
    const mac = /Macintosh/.test(ua) && navigator.maxTouchPoints < 2;
    const next: Seen = { on: mac ? "mac" : "other", hands: typeof navigator.share === "function" && navigator.maxTouchPoints > 0, old: null };
    setSeen(next);
    if (mac) void tooOld().then((old) => old && setSeen({ ...next, old }));
  }, []);
  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 2400);
    return () => window.clearTimeout(t);
  }, [copied]);

  const url = () => `${window.location.origin}/studio`;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url());
      setCopied(true);
    } catch {
      // No leave to write: put the link there, chosen, for the visitor's own copy.
      const field = link.current!;
      field.hidden = false;
      field.value = url();
      field.focus();
      field.select();
    }
  };
  const share = () => void navigator.share({ title: "LazyBull Studio for Mac", url: url() }).catch(() => {});

  return (
    <div className={css.get} data-on={seen?.on}>
      <div className={css.mac}>
        <a href={release.href} download className="deck-btn deck-btn-primary deck-btn-lg" onClick={() => setBegun(true)}>
          Download for Mac
          <ArrowDown aria-hidden size={16} strokeWidth={2.25} />
        </a>
        <p role="status" className={css.facts}>
          {begun ? (
            <>
              It is on its way to your Downloads.
              <br />
              {release.signed ? "Open it, and drag Studio into Applications." : <>Your Mac will stop it once: <a href="#open">how to open it</a>.</>}
            </>
          ) : (
            <>
              Free while we build. Version {release.version}, {release.size}.
              <br />
              {release.needs}.
            </>
          )}
        </p>
        {seen?.old && (
          <p role="note" className="deck-note mt-4 max-w-[30rem] rounded-[10px] px-3.5 py-2.5 text-[0.875rem] leading-relaxed">
            {seen.old}
          </p>
        )}
      </div>

      <div className={css.other}>
        <div className="flex flex-wrap gap-2.5">
          <button type="button" className="deck-btn deck-btn-primary" onClick={() => void copy()}>
            {copied ? "Link copied" : "Copy the link"}
            {copied ? <Check aria-hidden size={16} strokeWidth={2.25} /> : <Link2 aria-hidden size={16} strokeWidth={2.25} />}
          </button>
          {seen?.hands && (
            <button type="button" className="deck-btn" onClick={share}>
              Send it
              <Share aria-hidden size={15} strokeWidth={2} />
            </button>
          )}
        </div>
        <input ref={link} hidden readOnly aria-label="The link of this page" className="mt-3 block w-full max-w-[22rem] rounded-[10px] border border-[var(--deck-rule)] bg-[var(--deck-sunk)] px-3 py-2 text-[0.875rem] text-fg" />
        <p className={css.facts}>
          Studio is a Mac app. Open this page on one with an Apple chip, and download it there.
        </p>
        <p role="status" className="sr-only">
          {copied ? "The link is copied." : ""}
        </p>
      </div>
    </div>
  );
}
