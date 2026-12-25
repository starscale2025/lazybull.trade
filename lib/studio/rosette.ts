// A fingerprint as a picture. 64 letters and digits all look alike, so each one
// also has its own rosette, drawn the way banknotes and share certificates are:
// a few waves laid over each other inside rings that swell and narrow. The same
// fingerprint gives the same rosette here and in LazyBull Studio
// (src/field/rosette.ts), so the two can be held side by side.
//
// PURE. The size is always 200 by 200 around the middle.

export type Ring = { lines: string[]; width: number };

/** The rings, outermost first. `fine`: how closely the curves are followed; a small picture needs less. */
export function rosette(hash: string, fine = 1): Ring[] {
  const b = Array.from({ length: 32 }, (_, i) => parseInt(hash.slice(2 * i, 2 * i + 2), 16) || 0);
  const pick = (i: number, from: number, to: number) => from + (b[i] % (to - from + 1));
  const part = (i: number) => b[i] / 255;
  const round = (v: number) => Math.round(v * 100) / 100;
  const inner = 27 + 11 * part(0);
  const outer = inner + 26 + 10 * part(1);
  const ring = (r: number, a: number, n: number, m: number, e: number, s: number, p: number, width: number): Ring => {
    const steps = Math.round(9 * fine) * (n + m);
    const lines: string[] = [];
    for (let k = 0; k < s; k++) {
      const at = (j: number) => {
        const t = (2 * Math.PI * (j % steps)) / steps;
        const q = r + a * (1 - e + e * Math.cos(m * t + 2 * Math.PI * p)) * Math.sin(n * t + (2 * Math.PI * k) / s);
        return [q * Math.sin(t), -q * Math.cos(t)];
      };
      let d = "";
      for (let j = 0; j < steps; j++) {
        const p0 = at(j + steps - 1), p1 = at(j), p2 = at(j + 1), p3 = at(j + 2);
        if (!j) d = `M${round(p1[0])} ${round(p1[1])}`;
        d += `C${[p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6, p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6, ...p2].map(round).join(" ")}`;
      }
      lines.push(d + "Z");
    }
    return { lines, width };
  };
  return [
    ring((outer + 99) / 2, (99 - outer) / 2, pick(2, 8, 19), pick(3, 3, 8), 0.12 + 0.3 * part(4), pick(5, 6, 9), part(6), 0.45),
    ring((inner + outer) / 2, (outer - inner) / 2 + 3, pick(7, 4, 12), pick(8, 2, 6), 0.12 + 0.33 * part(9), pick(10, 7, 11), part(11), 0.45),
    ring(inner * 0.54, inner * 0.48, pick(12, 3, 9), pick(13, 2, 5), 0.05 + 0.4 * part(14), pick(15, 4, 8), part(16), 0.55),
  ];
}
