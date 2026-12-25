"use client";

// The light behind the first words of /studio: twenty thousand coins, flipped
// in this browser while the page opens (lib/studio/coins.ts). Every account
// leaves its trace, and where many went it is bright. The white line is the
// best of them so far, so it leaps now and then as a luckier coin comes up.
//
// It rides the site's frame clock only while coins are being flipped, a few
// milliseconds of each frame. With reduced motion, or the site's motion paused,
// only the finished picture comes.

import { useEffect, useRef, type ReactNode } from "react";
import { subscribeFrame } from "@/lib/ambient-clock";
import { isMotionPaused, onMotionPausedChange } from "@/lib/motion/bus";
import { DEAL, Plume } from "@/lib/studio/coins";
import css from "./studio.module.css";

/** Seconds a deal takes: the first, and one that was asked for. */
const FIRST = 5.4;
const AGAIN = 3;
/** Milliseconds of flipping in one frame, at most: while the light moves, and while there is nothing to see yet. */
const BUDGET = 8;
const BUDGET_STILL = 28;
/** What an account made that stands on the sky line, and the least there is light for. */
const TOP = Math.log(5.6);
const LOW = Math.log(0.4);
/** More columns than this are not worth their work. */
const MOST = 1600;

/* ── light into colour ─────────────────────────────────────────────────────
   From ink over the brand's dark green to neon, and white where thousands lie
   on one another, as they do at the start. A cell's light is a float, and the
   upper bits of a float are its logarithm, in 256 steps to a doubling: they
   are the index, so a cell costs one look-up. */
const STOPS: [number, number, number, number][] = [
  [0, 5, 5, 5],
  [0.12, 3, 14, 10],
  [0.34, 0, 46, 29],
  [0.56, 0, 112, 64],
  [0.76, 0, 196, 107],
  [0.88, 20, 255, 145],
  [0.95, 130, 255, 195],
  [1, 240, 255, 248],
];
const RAMP = Uint32Array.from({ length: 1024 }, (_, i) => {
  const t = i / 1023;
  const k = Math.max(1, STOPS.findIndex((s) => s[0] >= t));
  const [a, b] = [STOPS[k - 1], STOPS[k]];
  const f = (t - a[0]) / (b[0] - a[0]);
  const c = (n: 1 | 2 | 3) => Math.round(a[n] + (b[n] - a[n]) * f);
  return (255 << 24) | (c(3) << 16) | (c(2) << 8) | c(1);
});
/** The doublings of light that are told apart: 1/64 of a trace to 65,536 of them. */
const FROM = -6;
const TO = 16;

function expose(lut: Uint32Array, count: number, fine: number) {
  // A finer cell holds less of the same light. The first few traces are drawn whole, down to where they
  // climb so fast that hardly any light falls on a cell; among thousands, that much is only haze.
  const many = Math.log2(count);
  const dark = Math.min(-1.6, -4.6 + many * 0.3) - Math.log2(fine);
  const bright = Math.max(2.4, many - 4.1) - Math.log2(fine);
  for (let e = FROM; e < TO; e++)
    for (let m = 0; m < 256; m++) {
      const t = (e + m / 256 - dark) / (bright - dark);
      lut[((e + 127) << 8) | m] = RAMP[t <= 0 ? 0 : t >= 1 ? 1023 : (t * 1023) | 0];
    }
}

/** The best line, and a little of its light: broad and faint to narrow and white. */
const PEN: [number, string, number][] = [
  [20, "125,255,192", 0.016],
  [15, "125,255,192", 0.02],
  [11, "125,255,192", 0.028],
  [7.5, "150,255,204", 0.04],
  [4.5, "168,255,212", 0.08],
  [1.75, "251,255,253", 1],
];

type Line = { rows: Float32Array; born: number };

export function Coins({ children, what, still }: { children: ReactNode; what: ReactNode; still: ReactNode }) {
  const stage = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const sky = useRef<HTMLSpanElement>(null);
  const ground = useRef<HTMLDivElement>(null);
  const mark = useRef<HTMLDivElement>(null);
  const grown = useRef<HTMLElement>(null);
  const many = useRef<HTMLSpanElement>(null);
  const said = useRef<HTMLParagraphElement>(null);
  const deal = useRef(() => {});

  useEffect(() => {
    const at = stage.current!;
    const view = canvas.current!;
    const ctx = view.getContext("2d");
    if (!ctx) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
    const lut = new Uint32Array(65536).fill(RAMP[0]);
    lut.fill(RAMP[1023], (TO + 127) << 8);
    const film = document.createElement("canvas");
    let first = 0;
    let size = "";
    let stop: (() => void) | null = null;
    const now = () => {
      const { width, height } = at.getBoundingClientRect();
      return `${Math.round(width)} ${Math.round(height)}`;
    };

    const run = (seconds: number, tell = false) => {
      stop?.();
      size = now();
      const box = at.getBoundingClientRect();
      const [W, H] = [box.width, box.height];
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      // In the page: the beam comes in from the left edge, and at `lead` the first coin falls.
      const roof = sky.current!.getBoundingClientRect();
      const lead = roof.left - box.left;
      const zero = ground.current!.getBoundingClientRect().top - box.top;
      const unit = (zero - (roof.top - box.top)) / TOP;
      const top = zero - unit * (TOP + 0.05);
      // On the film: one cell to a pixel across, two down where the screen can show it.
      const fine = dpr > 1 ? 2 : 1;
      const w = Math.min(MOST, Math.round(W - lead));
      const h = Math.round((zero - unit * LOW - top) * fine);
      const plume = new Plume(w, h, (zero - top) * fine, unit * fine, first);
      const cells = new Int32Array(plume.seen.buffer);
      // The light is counted column after column, so it is turned upright when it is drawn.
      film.width = h;
      film.height = w;
      const reel = film.getContext("2d")!;
      const image = reel.createImageData(h, w);
      const pixels = new Uint32Array(image.data.buffer);
      let time = 0;
      let line: Line | null = null;
      let old: Line | null = null;
      let coin = -1;

      const draw = ({ rows }: Line, alpha: number) => {
        ctx.beginPath();
        ctx.moveTo(0, zero);
        for (let c = 0; c < w; c++) ctx.lineTo(lead + (c * (W - lead)) / (w - 1), top + rows[c] / fine);
        ctx.lineJoin = "round";
        for (const [width, colour, share] of PEN) {
          ctx.lineWidth = width;
          ctx.strokeStyle = `rgba(${colour},${share * alpha})`;
          ctx.stroke();
        }
      };

      /** Everything, once. True while the line is still fading into a new one. */
      const paint = () => {
        if (view.width !== Math.round(W * dpr) || view.height !== Math.round(H * dpr)) {
          view.width = Math.round(W * dpr);
          view.height = Math.round(H * dpr);
        }
        expose(lut, plume.count, fine);
        for (let i = 0; i < cells.length; i++) pixels[i] = lut[cells[i] >> 15];
        reel.putImageData(image, 0, 0);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, W, H);
        ctx.imageSmoothingQuality = "high";
        ctx.setTransform(0, dpr / fine, ((W - lead) / w) * dpr, 0, lead * dpr, top * dpr);
        ctx.drawImage(film, 0, 0);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const age = seconds && line ? (time - line.born) / 0.35 : 1;
        if (old && age < 1) draw(old, 1 - age);
        if (line) draw(line, Math.min(1, 0.3 + age));
        return age < 1;
      };

      const label = () => {
        many.current!.textContent = `the best of ${plume.count.toLocaleString("en-US")} coin${plume.count === 1 ? "" : "s"}`;
        if (plume.best.coin === coin) return;
        coin = plume.best.coin;
        old = line;
        line = { rows: plume.trace(coin), born: time };
        grown.current!.textContent = `×${Math.exp(plume.best.sum).toFixed(1)}`;
        // Above the highest point the line has under these words.
        const m = mark.current!;
        const from = ((m.getBoundingClientRect().left - box.left - 24 - lead) / (W - lead)) * w;
        let high = Infinity;
        for (let c = Math.max(0, Math.floor(from)); c < w; c++) high = Math.min(high, line.rows[c]);
        m.style.transform = `translateY(${Math.round(Math.max(8, top + high / fine - m.offsetHeight - 18))}px)`;
      };

      let owed = false;
      stop = subscribeFrame((_, dt) => {
        time += dt;
        const due = seconds ? Math.min(DEAL, Math.ceil(DEAL ** Math.min(1, time / seconds))) : DEAL;
        const began = performance.now();
        while (plume.count < due && performance.now() - began < (seconds ? BUDGET : BUDGET_STILL)) plume.add(Math.min(40, due - plume.count));
        const over = plume.count === DEAL;
        // A frame that was busy flipping leaves the drawing to the next one.
        if (!over && (!seconds || (!owed && performance.now() - began > BUDGET / 2))) {
          owed = true;
          return;
        }
        owed = false;
        label();
        const moves = paint();
        at.dataset.lit = "";
        if (!over || moves) return;
        stop?.();
        stop = null;
        if (tell) said.current!.textContent = `Of these ${DEAL.toLocaleString("en-US")} coins, the best made ${Math.exp(plume.best.sum).toFixed(1)} times what it started with.`;
      });
    };

    const pace = (seconds: number) => (calm.matches || isMotionPaused() ? 0 : seconds);
    deal.current = () => {
      first += DEAL;
      run(pace(AGAIN), true);
    };

    // The words decide where the light goes, so their type comes first, if it comes soon.
    let gone = false;
    let wait = 0;
    const soon = new Promise<void>((r) => (wait = window.setTimeout(r, 700)));
    void Promise.race([document.fonts.ready, soon]).then(() => {
      if (!gone) run(pace(FIRST));
    });

    let settle = 0;
    const sized = new ResizeObserver(() => {
      window.clearTimeout(settle);
      settle = window.setTimeout(() => {
        if (size && size !== now()) run(0);
      }, 160);
    });
    sized.observe(at);
    const rest = () => {
      if (stop && pace(1) === 0) run(0);
    };
    const paused = onMotionPausedChange(rest);
    calm.addEventListener("change", rest);
    return () => {
      gone = true;
      window.clearTimeout(wait);
      window.clearTimeout(settle);
      stop?.();
      sized.disconnect();
      paused();
      calm.removeEventListener("change", rest);
    };
  }, []);

  return (
    <section ref={stage} aria-labelledby="studio-title" className={`${css.night} ${css.stage}`}>
      <canvas ref={canvas} aria-hidden className={css.canvas} />
      {children}
      <div className="shell">
        <span ref={sky} aria-hidden className={css.sky} />
      </div>
      <div ref={ground} className={css.ground}>
        <noscript>{still}</noscript>
      </div>
      <div className={css.over}>
        <div className="shell">
          <div ref={mark} aria-hidden className={css.mark}>
            <strong ref={grown} className="deck-figure">
              ×5.1
            </strong>
            <span ref={many}>the best of 20,000 coins</span>
          </div>
        </div>
      </div>
      <div className="shell">
        <div className={css.what}>
          {what}
          <button type="button" className="deck-btn deck-btn-sm mt-4" onClick={() => deal.current()}>
            Flip 20,000 more
          </button>
          <p ref={said} role="status" className="sr-only" />
        </div>
      </div>
    </section>
  );
}
