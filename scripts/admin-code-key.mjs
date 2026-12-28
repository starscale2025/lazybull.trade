// Makes the secret behind the six-digit code that /admin/access asks for (lib/ai/admin-code.ts).
//
//   node scripts/admin-code-key.mjs
//
// Run it once, in your own terminal. Put the line into the server's environment (ADMIN_CODE_SECRET),
// and type the same secret into an authenticator app on your phone. Whoever has it can make your codes:
// don't send it to anybody and don't put it into the code. To replace it, run this again and change both.

import { randomBytes } from "node:crypto";

// Only into a real terminal window. Anywhere else (a chat, a log, a file) the secret would be kept.
if (!process.stdout.isTTY || !process.stderr.isTTY) {
  console.error("Nothing was made. Run this in the Terminal app: here the secret would be written down.");
  process.exit(1);
}

const ABC = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
let bits = "";
for (const b of randomBytes(20)) bits += b.toString(2).padStart(8, "0");
const secret = bits.match(/.{5}/g).map((five) => ABC[parseInt(five, 2)]).join("");

console.log(`ADMIN_CODE_SECRET=${secret}`);
console.error(`
1. Put the line above into Vercel: Settings, Environment Variables.
2. In your phone's authenticator app (Apple Passwords, Google Authenticator) add an account by hand:
   name   LazyBull admin
   key    ${secret.match(/.{4}/g).join(" ")}
   It is time-based, with 6 digits.
3. Clear this window. The secret isn't kept anywhere else.`);
