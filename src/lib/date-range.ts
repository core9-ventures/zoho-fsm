import { z } from "zod";
import type { AppDb } from "@/lib/db";
import { dayRangeUtc } from "@/lib/tz";

/** A calendar day in the URL, like 2026-12-01. A bad value is ignored instead of failing the page. */
const urlDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)))
  .optional()
  .catch(undefined);

/** `?from=` and `?to=` of a list: both optional, both inclusive. Spread into a list's query schema. */
export const dateRangeFields = { from: urlDay, to: urlDay };
export type DateRange = { from?: string; to?: string };

/**
 * The filter on one date column for `?from=&to=` (both days included).
 * - A timestamp column (created at) is cut at midnight in the company's time zone, so a job made at 2 am local time
 *   counts on that local day.
 * - A date-only column (`dateOnly`) is compared as plain days.
 * Returns `{}` when no date is set, so it can always be spread into a `where`.
 */
export async function dateRangeWhere<F extends string>(
  db: AppDb,
  q: DateRange,
  field: F,
  opts: { dateOnly?: boolean } = {},
): Promise<Record<F, { gte?: Date; lt?: Date }> | Record<string, never>> {
  if (!q.from && !q.to) return {};
  let gte: Date | undefined;
  let lt: Date | undefined;
  if (opts.dateOnly) {
    if (q.from) gte = new Date(`${q.from}T00:00:00Z`);
    if (q.to) {
      lt = new Date(`${q.to}T00:00:00Z`);
      lt.setUTCDate(lt.getUTCDate() + 1);
    }
  } else {
    // Row-level security shows only the caller's own company.
    const company = await db.company.findFirst({ select: { timeZone: true } });
    const zone = company?.timeZone || "UTC";
    if (q.from) gte = dayRangeUtc(q.from, zone).start;
    if (q.to) lt = dayRangeUtc(q.to, zone).end;
  }
  return { [field]: { ...(gte ? { gte } : {}), ...(lt ? { lt } : {}) } } as Record<F, { gte?: Date; lt?: Date }>;
}
