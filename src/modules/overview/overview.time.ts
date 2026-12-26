import { addDaysTo } from "@/modules/reports/reports.schema";

/** Pure day and month helpers for the dashboards. Days are "YYYY-MM-DD" in the company's time zone. */
export const lastDays = (today: string, n: number) => Array.from({ length: n }, (_, i) => addDaysTo(today, i - n + 1));
export const dayLabel = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/** How many of `dates` fall on each day, zero days included. */
export function perDay(dates: readonly string[], days: readonly string[]) {
  const n = new Map(days.map((d) => [d, 0]));
  for (const d of dates) if (n.has(d)) n.set(d, n.get(d)! + 1);
  return days.map((d) => ({ label: dayLabel(d), value: n.get(d)! }));
}

/** Counts by name, largest first; past `max` names the rest is one row, "Other". */
export function tally<T>(rows: readonly T[], name: (x: T) => string | null | undefined, max = 8) {
  const n = new Map<string, number>();
  for (const r of rows) {
    const k = name(r)?.trim() || "Not recorded";
    n.set(k, (n.get(k) ?? 0) + 1);
  }
  return top([...n].map(([label, value]) => ({ label, value })), max);
}

export function top<T extends { label: string; value: number }>(rows: readonly T[], max = 8): { label: string; value: number; href?: string }[] {
  const all = rows.filter((r) => r.value > 0).sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
  if (all.length <= max) return all;
  const rest = all.slice(max - 1).reduce((s, r) => s + r.value, 0);
  return [...all.slice(0, max - 1), { label: "Other", value: rest }];
}
