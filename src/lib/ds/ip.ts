/**
 * IP allow-list (legacy server.js:50-55 ipAllowed): exact IPs or IPv4 CIDR ranges. Edge-safe (used by middleware).
 */
const toInt = (ip: string) => ip.split(".").reduce((a, o) => (a << 8) + (Number(o) & 255), 0) >>> 0;
const isV4 = (ip: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(ip);

export function ipAllowed(raw: string, allowed: readonly string[]): boolean {
  if (!allowed.length) return true;
  const ip = raw.replace(/^::ffff:/, "");
  return allowed.some((r) => {
    const [base, bits] = r.split("/");
    if (bits === undefined) return base === ip || (base === "127.0.0.1" && ip === "::1");
    if (!isV4(base) || !isV4(ip)) return false;
    const n = Number(bits);
    if (!(n >= 0 && n <= 32)) return false;
    const mask = n === 0 ? 0 : (~0 << (32 - n)) >>> 0;
    return (toInt(ip) & mask) === (toInt(base) & mask);
  });
}

export const parseList = (v: string | undefined) =>
  (v ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

/** The caller's IP: first X-Forwarded-For hop (set by the reverse proxy), else X-Real-IP. */
export const clientIp = (headers: Headers) =>
  headers.get("x-forwarded-for")?.split(",")[0]?.trim() || headers.get("x-real-ip") || "unknown";
