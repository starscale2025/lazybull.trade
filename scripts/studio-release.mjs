// Put a new LazyBull Studio on the download page.
//
//   node scripts/studio-release.mjs /path/to/LazyBull-Studio-0.2.0.dmg
//
// It opens the disk image read-only, reads the version and the oldest macOS
// from the app inside, asks macOS whether it would open the app without a
// question (signed and notarized by Apple), copies the image to public/studio/,
// takes the one before it away, and writes everything the page says about the
// release to lib/studio/release.json. Nothing else holds those facts, and
// __tests__/studio-download.test.ts fails when the two drift apart.
//
// Runs on a Mac only: hdiutil, plutil, lipo, codesign and spctl come with macOS.

import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SHELF = join(ROOT, "public", "studio");
const FACTS = join(ROOT, "lib", "studio", "release.json");

// Thrown, not process.exit: whatever is wrong, the image still has to be put away.
const fail = (why) => {
  throw new Error(why);
};
process.on("uncaughtException", (e) => {
  console.error(`studio-release: ${e.message}`);
  process.exitCode = 1;
});

const image = process.argv[2] && resolve(process.argv[2]);
if (!image || !image.endsWith(".dmg")) fail("give it the path of a .dmg file");
if (!existsSync(image)) fail(`there is no ${image}`);
if (process.platform !== "darwin") fail("a disk image can only be read on a Mac");
execFileSync("hdiutil", ["verify", "-quiet", image]);

const at = mkdtempSync(join(tmpdir(), "studio-release-"));
let found;
try {
  execFileSync("hdiutil", ["attach", image, "-readonly", "-nobrowse", "-noautoopen", "-quiet", "-mountpoint", at]);
  const app = readdirSync(at).find((f) => f.endsWith(".app"));
  if (!app) fail("there is no app in this disk image");
  const inside = join(at, app, "Contents");
  const info = JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", join(inside, "Info.plist")], { encoding: "utf8" }));
  const chips = execFileSync("lipo", ["-archs", join(inside, "MacOS", info.CFBundleExecutable)], { encoding: "utf8" }).trim().split(/\s+/);
  if (chips.join() !== "arm64") fail(`this app is built for ${chips.join(" and ")}, and the page says “Mac with an Apple chip”: change its words first`);
  // Without any signature that holds, a downloaded app is called damaged, and there is no Open Anyway for it.
  if (spawnSync("codesign", ["--verify", "--deep", "--strict", join(at, app)]).status) fail("the app's signature does not hold: a visitor's Mac would call it damaged");
  found = {
    version: info.CFBundleShortVersionString,
    macos: info.LSMinimumSystemVersion,
    // "accepted" is what a visitor's Mac says to an app it opens without a word.
    signed: spawnSync("spctl", ["--assess", "--type", "execute", join(at, app)]).status === 0,
  };
} finally {
  spawnSync("hdiutil", ["detach", at, "-force", "-quiet"]);
  rmSync(at, { recursive: true, force: true });
}

const file = basename(image);
if (!/^[A-Za-z0-9._-]+$/.test(file)) fail(`${file}: a name without spaces, please, it becomes a link`);
mkdirSync(SHELF, { recursive: true });
const target = join(SHELF, file);
if (resolve(target) !== image) copyFileSync(image, target);
for (const old of readdirSync(SHELF)) if (old.endsWith(".dmg") && old !== file) rmSync(join(SHELF, old));

const bytes = statSync(target).size;
const sha256 = createHash("sha256").update(readFileSync(target)).digest("hex");
const facts = { version: found.version, file, bytes, sha256, macos: found.macos, signed: found.signed };
writeFileSync(FACTS, `${JSON.stringify(facts, null, 2)}\n`);

console.log(`LazyBull Studio ${facts.version}: public/studio/${file}, ${(bytes / 1e6).toFixed(1)} MB, macOS ${facts.macos} or later`);
console.log(`sha256 ${sha256}`);
console.log(facts.signed ? "macOS opens it without a question, so the page no longer explains how." : "macOS would block it, so the page explains how to open it the first time.");
