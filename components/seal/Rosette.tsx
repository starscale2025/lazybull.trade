import { rosette } from "@/lib/studio/rosette";
import styles from "./seal.module.css";

/** A fingerprint's own rosette, in the colour of the text around it. `draws`: it is drawn line by line when it appears. */
export function Rosette({ hash, draws = false, heavy = 1, fine = 1, className = "" }: { hash: string; draws?: boolean; heavy?: number; fine?: number; className?: string }) {
  let n = 0;
  return (
    <svg viewBox="-100 -100 200 200" fill="none" stroke="currentColor" strokeLinejoin="round" aria-hidden className={`${styles.rosette} ${draws ? styles.draws : ""} ${className}`}>
      {rosette(hash, fine).map((r, i) => (
        <g key={i} strokeWidth={r.width * heavy} opacity={[0.6, 0.8, 0.95][i]}>
          {r.lines.map((d) => (
            <path key={d.slice(0, 40)} d={d} pathLength={1} style={draws ? { animationDelay: `${(n++ * 26).toFixed(0)}ms` } : undefined} />
          ))}
        </g>
      ))}
    </svg>
  );
}
