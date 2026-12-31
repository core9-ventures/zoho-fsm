/** Which screens a person opens most. Pure, so it can be tested; components/layout/use-often.ts keeps it in the browser. */
export type Visits = Record<string, { n: number; at: number }>;

/** After two weeks a visit counts for half, so the list follows the work of today. */
const HALF_MS = 14 * 86_400_000;
/** One look is not "often". */
const FROM = 1.5;
const KEEP = 60;

const worth = (v: { n: number; at: number }, now: number) => v.n * 0.5 ** (Math.max(0, now - v.at) / HALF_MS);

/** One more visit to `href`. The least used are forgotten, so it stays small. */
export function visited(visits: Visits, href: string, now: number): Visits {
  const had = visits[href];
  const next = { ...visits, [href]: { n: (had ? worth(had, now) : 0) + 1, at: now } };
  const entries = Object.entries(next);
  if (entries.length <= KEEP) return next;
  return Object.fromEntries(entries.sort((a, b) => worth(b[1], now) - worth(a[1], now)).slice(0, KEEP));
}

/** The most used of `allowed` (the menu of this person now), best first. */
export function mostUsed(visits: Visits, allowed: readonly string[], now: number, max = 5): string[] {
  return allowed
    .flatMap((href) => (visits[href] ? [{ href, w: worth(visits[href], now) }] : []))
    .filter((x) => x.w >= FROM)
    .sort((a, b) => b.w - a.w)
    .slice(0, max)
    .map((x) => x.href);
}

/** What was kept, or nothing when it is not readable. */
export function readVisits(text: string | null): Visits {
  try {
    const raw: unknown = JSON.parse(text ?? "{}");
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    return Object.fromEntries(
      Object.entries(raw).filter(([, v]) => Number.isFinite((v as Visits[string] | null)?.n) && Number.isFinite((v as Visits[string] | null)?.at)),
    ) as Visits;
  } catch {
    return {};
  }
}
