// Whose turn it is, for the limits on Studio's stamps.
//
// Whoever has one IPv6 address has at least 2^64 of them: a home line gets a
// whole network, and every machine in it can take a new address for each
// request. Counted one by one they would never reach any limit, and use up the
// one that all share. So a network is counted as one.
//
// That isn't enough. A home line often gets 256 such networks, and some get
// 65,536. So the wider network around it is counted too, with more room,
// because it can also be a street full of people.

const hex = (groups: readonly string[]) => groups.map((g) => (parseInt(g, 16) || 0).toString(16)).join(":");

/** Whom an address stands for: an IPv4 one for itself. An IPv6 one for the /64 it is in, and for the /48 around that. */
export function networks(ip: string): [own: string, around: string | null] {
  const v4 = /^(?:::ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
  if (v4) return [v4[1], null];
  if (!ip.includes(":")) return [ip, null];
  const [head, tail] = ip.split("%")[0].split("::").map((s) => (s ? s.split(":") : []));
  // "::" stands for as many zeros as are missing.
  const all = tail ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill("0"), ...tail] : head;
  return [`${hex(all.slice(0, 4))}::/64`, `${hex(all.slice(0, 3))}::/48`];
}
