"use client";

// ⌘K — THE OPERATOR'S DECK. Every action on the current page, fuzzy-searched,
// each row showing its direct hotkey where one exists. Mounted once in the
// root layout; pages contribute commands through registerCommands (see
// lib/command-deck.ts). First Tab press on /pro surfaces a one-time coach
// mark, because the keyboard path is a feature, not a fallback.

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { usePathname, useRouter } from "next/navigation";
import { deckSnapshot, OPEN_DECK_EVENT, registerCommands, subscribeDeck, type DeckCommand } from "@/lib/command-deck";
import { isMotionPaused, setMotionPaused } from "@/lib/motion/bus";

function useDeckCommands(): DeckCommand[] {
  return useSyncExternalStore(subscribeDeck, deckSnapshot, deckSnapshot);
}

// The /learn chapters a visitor can jump to, as the footer names them.
const LESSONS: ReadonlyArray<readonly [string, string]> = [
  ["The three pieces", "three-pieces"],
  ["Greeks 101", "greeks"],
  ["The vol smile", "volsmile"],
  ["Probability, three ways", "probability"],
  ["The five families", "families"],
  ["Backtest in motion", "backtest"],
  ["Teacher mode", "teacher"],
  ["Bring your own bot", "byob"],
  ["The AI quants", "ai-quants"],
  ["Now go", "now-go"],
];

export function CommandDeck() {
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const [coach, setCoach] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  // The element that had focus when the deck opened; focus returns there.
  const returnTo = useRef<HTMLElement | null>(null);
  const commands = useDeckCommands();

  // Base commands: navigation + site-wide toggles, always present.
  useEffect(() => {
    const go = (href: string) => () => router.push(href);
    return registerCommands("global", [
      { id: "nav-trade", label: "Open the strategy builder", group: "navigate", run: go("/trade") },
      { id: "nav-chain", label: "Open the options chain", group: "navigate", run: go("/trade/chain") },
      { id: "nav-pro", label: "Open pro charts", group: "navigate", run: go("/pro") },
      { id: "nav-quant", label: "Open the quant workbench", group: "navigate", run: go("/quant") },
      { id: "nav-studio", label: "Get LazyBull Studio for Mac", group: "navigate", run: go("/studio") },
      { id: "nav-portfolio", label: "Open your portfolio", group: "navigate", run: go("/portfolio") },
      { id: "nav-greeks", label: "Open the Greeks lab", group: "navigate", run: go("/greeks") },
      { id: "nav-learn", label: "Open learn", group: "navigate", run: go("/learn") },
      { id: "nav-practice", label: "Open practice", group: "navigate", run: go("/practice") },
      {
        id: "toggle-contrast",
        label: "Toggle contrast mode (radar / stealth)",
        group: "view",
        run: () => {
          const root = document.documentElement;
          const stealth = root.dataset.contrast === "stealth";
          if (stealth) {
            delete root.dataset.contrast;
            try { localStorage.removeItem("lb-contrast"); } catch {}
          } else {
            root.dataset.contrast = "stealth";
            try { localStorage.setItem("lb-contrast", "stealth"); } catch {}
          }
        },
      },
      {
        id: "toggle-motion",
        label: "Pause or resume motion",
        group: "view",
        run: () => setMotionPaused(!isMotionPaused()),
      },
      // M8: every lesson by name, so "vol smile" or "byob" in the deck
      // lands on that chapter.
      ...LESSONS.map(([label, hash]) => ({
        id: `learn-${hash}`,
        label: `Lesson: ${label}`,
        group: "learn",
        run: go(`/learn#${hash}`),
      })),
      {
        id: "replay-film",
        label: "Replay the landing film",
        group: "view",
        run: () => {
          try { sessionStorage.setItem("lb-cinema-replay", "1"); } catch {}
          window.location.assign("/");
        },
      },
    ]);
  }, [router]);

  // ⌘K / Ctrl+K toggles; the palette owns its own keys while open. A bare `?`
  // also opens it as a cheat-sheet (the deck IS the shortcut list), but only
  // when you're not typing into a field — otherwise it would eat the character.
  useEffect(() => {
    const isTyping = (el: EventTarget | null) => {
      const n = el as HTMLElement | null;
      if (!n) return false;
      const tag = n.tagName;
      return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || n.isContentEditable;
    };
    const openDeck = () =>
      setOpen((v) => {
        if (!v) {
          setQ("");
          setActive(0);
        }
        return !v;
      });
    // Remember where focus was, so closing the deck can hand it back.
    const remember = () => {
      returnTo.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    };
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        remember();
        openDeck();
        return;
      }
      if (e.key === "?" && !e.metaKey && !e.ctrlKey && !e.altKey && !isTyping(e.target)) {
        e.preventDefault();
        remember();
        openDeck();
      }
    };
    // The navbar's search button (components/NavSearch.tsx) asks for the deck
    // by event, so the bar never has to import the palette's state.
    const onAsk = () => {
      remember();
      openDeck();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_DECK_EVENT, onAsk);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_DECK_EVENT, onAsk);
    };
  }, []);

  // One-time coach mark: the first Tab on /pro teaches the deck.
  useEffect(() => {
    if (pathname !== "/pro") return;
    const onTab = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      try {
        if (localStorage.getItem("lb-deck-coach") === "1") return;
        localStorage.setItem("lb-deck-coach", "1");
      } catch {}
      setCoach(true);
      window.setTimeout(() => setCoach(false), 4500);
      window.removeEventListener("keydown", onTab);
    };
    window.addEventListener("keydown", onTab);
    return () => window.removeEventListener("keydown", onTab);
  }, [pathname]);

  useEffect(() => {
    if (open) {
      requestAnimationFrame(() => inputRef.current?.focus());
      return;
    }
    // Closed: give focus back to where the deck was opened from — the
    // navbar's search button, say — but only if nothing else has taken it
    // (a command that moves focus on purpose keeps its target).
    const el = returnTo.current;
    returnTo.current = null;
    if (el?.isConnected && (document.activeElement === document.body || document.activeElement === null)) {
      el.focus({ preventScroll: true });
    }
  }, [open]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = needle
      ? commands.filter((c) => c.label.toLowerCase().includes(needle) || c.group.includes(needle))
      : commands;
    return list.slice(0, 12);
  }, [commands, q]);

  const runCmd = (cmd: DeckCommand | undefined) => {
    if (!cmd) return;
    setOpen(false);
    cmd.run();
  };

  return (
    <>
      {/* Coach mark anchors top-center under the nav — Dock.tsx's rule bans
          fixed bottom-* outside the Dock, and CommandDeck mounts outside the
          DockProvider so a DockSlot can't host it. --nav-h lives on <nav>
          itself, hence the 68px fallback here. */}
      {coach && (
        <div
          className="fixed left-1/2 z-[var(--z-toast)] -translate-x-1/2 border border-bull/50 bg-surface px-4 py-2 font-mono text-[0.6875rem] uppercase tracking-wider text-bull shadow-2xl"
          style={{ top: "calc(var(--nav-h, 68px) + 0.75rem)" }}
        >
          ⌘K — the whole desk, no mouse
        </div>
      )}
      {open && (
        <div
          className="fixed inset-0 z-[var(--z-palette)] flex items-start justify-center bg-black/60 pt-[14vh] backdrop-blur-sm"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Command deck"
            className="w-[30rem] max-w-[92vw] surface-card border border-border bg-surface shadow-2xl"
          >
            <div className="flex items-center gap-2 border-b border-border px-3 py-2.5">
              <span className="t-chrome text-fg-faint">command deck</span>
              <kbd className="ml-auto border border-border px-1.5 font-mono text-[0.625rem] text-fg-faint">esc</kbd>
            </div>
            <input
              ref={inputRef}
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setActive(0);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") setOpen(false);
                else if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setActive((i) => Math.min(filtered.length - 1, i + 1));
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setActive((i) => Math.max(0, i - 1));
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  runCmd(filtered[active]);
                }
              }}
              placeholder="Type a command…"
              aria-label="Search commands"
              className="w-full border-b border-border bg-surface px-3 py-3 font-mono text-[0.875rem] text-fg outline-none placeholder:text-fg-faint"
            />
            <div role="listbox" aria-label="Commands" className="max-h-[46vh] overflow-y-auto py-1">
              {filtered.length === 0 && (
                <div className="px-3 py-4 font-mono text-[0.6875rem] text-fg-faint">No matching commands.</div>
              )}
              {filtered.map((c, i) => (
                <button
                  key={c.id}
                  role="option"
                  aria-selected={i === active}
                  onClick={() => runCmd(c)}
                  onMouseEnter={() => setActive(i)}
                  className={`flex w-full items-center gap-2 px-3 py-2 text-left font-mono text-[0.75rem] ${
                    i === active ? "bg-surface-2 text-fg" : "text-fg-dim"
                  }`}
                >
                  <span className="w-16 shrink-0 border border-border-soft px-1 text-center t-chrome text-fg-faint">
                    {c.group}
                  </span>
                  <span className="flex-1 truncate">{c.label}</span>
                  {c.hotkey && (
                    <kbd className="shrink-0 border border-border px-1.5 font-mono text-[0.625rem] text-fg-faint">{c.hotkey}</kbd>
                  )}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-3 border-t border-border px-3 py-1.5 t-chrome text-fg-faint">
              <span className="flex items-center gap-1">
                <kbd className="border border-border px-1">↑</kbd>
                <kbd className="border border-border px-1">↓</kbd>
                move
              </span>
              <span className="flex items-center gap-1">
                <kbd className="border border-border px-1">↵</kbd>
                run
              </span>
              <span className="ml-auto flex items-center gap-1">
                <kbd className="border border-border px-1">?</kbd>
                opens this
              </span>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
