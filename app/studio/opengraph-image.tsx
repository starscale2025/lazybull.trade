import { ImageResponse } from "next/og";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bullMarkPoints } from "@/lib/bull-mark";

// The share card of /studio: the page's first words over the page's own light,
// the 20,000 coins of its hero as a still (assets/studio/coins.jpg). Type,
// colours and wordmark as on the site's card (app/opengraph-image.tsx). Read at
// build time only.

const asset = (...at: string[]) => readFileSync(join(process.cwd(), "assets", ...at));
const DISPLAY = "Fraunces";
const SANS = "Bricolage Grotesque";

export const alt = "LazyBull Studio for Mac. Say your trading idea. See how much is luck.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const FG = "#f5f5f0";
const DIM = "#bdbcb3";
const GREEN = "#00ff87";

export default function Image() {
  const coins = `data:image/jpeg;base64,${asset("studio", "coins.jpg").toString("base64")}`;
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: "#050505", padding: "52px 64px", position: "relative" }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={coins} alt="" width={1200} height={538} style={{ position: "absolute", left: 0, top: 118 }} />
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            <svg width={48} height={34} viewBox="0 0 28 20">
              <polyline points={bullMarkPoints(28, 20, 2)} stroke={GREEN} strokeWidth={2.2} fill="none" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <div style={{ display: "flex", fontFamily: DISPLAY, fontSize: 36, fontWeight: 600, letterSpacing: -1, color: FG }}>lazybull.</div>
          </div>
          <div style={{ display: "flex", fontFamily: SANS, fontSize: 26, color: DIM }}>Studio for Mac</div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", marginTop: 54, fontFamily: DISPLAY, fontWeight: 600, fontSize: 74, lineHeight: 1.06, letterSpacing: -2.4 }}>
          <div style={{ display: "flex", color: FG }}>Say your trading idea.</div>
          <div style={{ display: "flex", color: GREEN, fontStyle: "italic" }}>See how much is luck.</div>
        </div>
      </div>
    ),
    {
      ...size,
      fonts: [
        { name: DISPLAY, data: asset("og-fonts", "Fraunces-Display.ttf"), weight: 600, style: "normal" },
        { name: DISPLAY, data: asset("og-fonts", "Fraunces-Display-Italic.ttf"), weight: 600, style: "italic" },
        { name: SANS, data: asset("og-fonts", "BricolageGrotesque.ttf"), weight: 400, style: "normal" },
      ],
    },
  );
}
