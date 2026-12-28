"use client";

// THE GUIDE: one helper in the corner of every page. It knows which page it is
// on, answers questions about the site, opens pages while the talk goes on, and
// walks a newcomer round (TOUR). Mounted once in the root layout, so it stays
// with the visitor from page to page.
//
// Claude answers people an admin has let in (/api/guide). Everybody else gets
// the ready-made answers of lib/guide/site.ts, worked out here: their words
// don't leave the page. The panel is its own chunk and loads when first opened.

import dynamic from "next/dynamic";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { BullMark } from "@/components/BullMark";
import { DockSlot } from "@/components/Dock";
import { registerCommands } from "@/lib/command-deck";
import { GUIDE_GO, OPEN_GUIDE } from "@/lib/guide/open";
import { placeOf } from "@/lib/guide/site";
import css from "./Guide.module.css";

const GuidePanel = dynamic(() => import("./GuidePanel"), { ssr: false });
const OPEN = "lb-guide-open";

export function Guide() {
  const path = usePathname(), router = useRouter();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const away = path.startsWith("/admin"); // the admin's own pages are nobody's tour

  const show = useCallback((next: boolean) => {
    setOpen(next);
    try { sessionStorage.setItem(OPEN, next ? "1" : ""); } catch { /* it just won't be remembered */ }
    if (!next) requestAnimationFrame(() => button.current?.focus({ preventScroll: true }));
  }, []);
  const go = useCallback((href: string) => { const to = placeOf(href); if (to) router.push(to.href); }, [router]);

  useEffect(() => { try { if (sessionStorage.getItem(OPEN)) setOpen(true); } catch { /* closed, then */ } }, []);
  useEffect(() => {
    const onOpen = () => show(true), onGo = (e: Event) => go(String((e as CustomEvent).detail));
    window.addEventListener(OPEN_GUIDE, onOpen);
    window.addEventListener(GUIDE_GO, onGo);
    const off = registerCommands("guide", [{ id: "guide", label: "Ask the guide", group: "help", run: onOpen }]);
    return () => { off(); window.removeEventListener(OPEN_GUIDE, onOpen); window.removeEventListener(GUIDE_GO, onGo); };
  }, [go, show]);

  const shown = open && !away;
  // The page's own floating helpers step aside while the window is open (Guide.module.css).
  useEffect(() => {
    if (!shown) return;
    document.documentElement.dataset.guide = "open";
    return () => { delete document.documentElement.dataset.guide; };
  }, [shown]);

  if (away) return null;
  return (
    // At the bottom of the corner, but above the microphone of /pro.
    <DockSlot order={path === "/pro" ? 20 : 40} stays>
      {shown && <GuidePanel path={path} short={path === "/pro"} go={go} close={() => show(false)} />}
      {/* On /pro the co-pilot's microphone has the corner; its window leads here, and so does ⌘K. */}
      {!shown && path !== "/pro" && (
        <button ref={button} type="button" onClick={() => show(true)} aria-label="Open the guide" className={`deck deck-opaque ${css.launch}`}>
          <BullMark className={css.mark} strokeWidth={2.6} />
          <span className={css.word}>Guide</span>
        </button>
      )}
    </DockSlot>
  );
}
