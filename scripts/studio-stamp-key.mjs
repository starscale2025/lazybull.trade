// Makes the key LazyBull Studio's seals are stamped with (lib/studio/register.ts).
//
//   node scripts/studio-stamp-key.mjs
//
// Run it ONCE, put the line it prints into the server's environment
// (STUDIO_STAMP_KEY), and keep a copy where the other secrets are. Whoever has
// it can write stamps that look like ours. If it is lost or changed, the
// checking page can no longer read the stamps given before.

import { createPublicKey, generateKeyPairSync } from "node:crypto";

const { privateKey } = generateKeyPairSync("ed25519");
const seed = privateKey.export({ format: "jwk" }).d;
const pub = createPublicKey(privateKey).export({ format: "jwk" }).x;

console.log(`STUDIO_STAMP_KEY=${seed}`);
console.error(`\nThe line above is a secret. The public half, which anyone may see, is ${pub}`);
