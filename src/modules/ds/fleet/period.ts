/**
 * The one period every module uses (issue 18): this quarter (the default), last quarter, this month, last month, a custom
 * From–To, or all dates. Pure; the choice lives in the page address (period, from, to) and is remembered in a cookie so
 * it carries over to the other modules.
 */
import { prevQ, qBounds, quarterOf } from "./derive";

export const PERIOD_OPTIONS = [
  { value: "quarter", label: "This quarter" },
  { value: "lastquarter", label: "Last quarter" },
  { value: "month", label: "This month" },
  { value: "lastmonth", label: "Last month" },
  { value: "custom", label: "Date range" },
  { value: "all", label: "All dates" },
] as const;
export type PeriodKey = (typeof PERIOD_OPTIONS)[number]["value"];
export const DEFAULT_PERIOD: PeriodKey = "quarter";
export const isPeriod = (v: string): v is PeriodKey => PERIOD_OPTIONS.some((o) => o.value === v);

const monthBounds = (ym: string): [string, string] => {
  const [y, m] = ym.split("-").map(Number);
  return [`${ym}-01`, `${ym}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`];
};
const shiftMonth = (ym: string, by: number) => {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
};

/** First and last day of the period; a missing end of a custom range is open. null = no limit (all dates). */
export function periodBounds(period: PeriodKey, today: string, from = "", to = ""): [string, string] | null {
  switch (period) {
    case "quarter":
      return qBounds(quarterOf(today));
    case "lastquarter":
      return qBounds(prevQ(quarterOf(today)));
    case "month":
      return monthBounds(today.slice(0, 7));
    case "lastmonth":
      return monthBounds(shiftMonth(today.slice(0, 7), -1));
    case "custom":
      return [from, to];
    default:
      return null;
  }
}

export const inBounds = (date: string, b: [string, string] | null) =>
  !b || ((!b[0] || date >= b[0]) && (!b[1] || date <= b[1]));

/** "This quarter · 01 Oct – 31 Dec 2026" for headings and exports. */
export function periodLabel(period: PeriodKey, today: string, from = "", to = "") {
  const name = PERIOD_OPTIONS.find((o) => o.value === period)?.label ?? "";
  const b = periodBounds(period, today, from, to);
  return b && period !== "custom"
    ? `${name} · ${b[0]} to ${b[1]}`
    : period === "custom"
      ? `${from || "…"} to ${to || "…"}`
      : name;
}

/** Cookie value ↔ URL params (the cookie is how the choice reaches the other modules). */
export const periodCookie = (p: PeriodKey, from = "", to = "") => (p === "custom" ? `custom,${from},${to}` : p);
export function readPeriodCookie(v: string | undefined | null): { period: PeriodKey; from: string; to: string } | null {
  if (!v) return null;
  const [p, from = "", to = ""] = v.split(",");
  return isPeriod(p) ? { period: p, from: p === "custom" ? from : "", to: p === "custom" ? to : "" } : null;
}
