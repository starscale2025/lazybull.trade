// What the download page says about the app that lies in public/studio/. The
// facts themselves are in release.json, which scripts/studio-release.mjs writes
// from the disk image: never by hand, so the page cannot name a version, a size
// or a checksum that the file does not have.

import facts from "./release.json";

export const release = {
  ...facts,
  href: `/studio/${facts.file}`,
  /** As the Finder shows it. */
  size: `${(facts.bytes / 1e6).toFixed(1)} MB`,
  needs: `Mac with an Apple chip, macOS ${facts.macos} or later`,
};
