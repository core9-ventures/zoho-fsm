/**
 * Record list filters shared by Installation, Service and Reports (legacy views.js:152-162 periodFilter/recRows).
 * Pure; all values come from the URL.
 */
import { quarterOf, type DerivedRecord, type DerivedVehicle, type TamperCase } from "./derive";
import { DEFAULT_PERIOD, inBounds, isPeriod, periodBounds, type PeriodKey } from "./period";

export type RecordFilter = {
  q: string;
  status: string;
  /** The period of the page (this quarter unless the address says otherwise); "all" = no limit. */
  period: PeriodKey;
  from: string;
  to: string;
  role: string;
  /** "inst": only New Installation + Reinstallation (legacy type2). */
  kind: string;
  type: string;
  qtr: string;
  bill: string;
  /** The vehicle's transporter; "(none)" = vehicles without one. */
  transporter: string;
};

const norm = (s: unknown) =>
  String(s ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");

export function readRecordFilter(get: (k: string) => string): RecordFilter {
  const period = get("period");
  return {
    q: norm(get("search")),
    status: get("status"),
    period: isPeriod(period) ? period : DEFAULT_PERIOD,
    from: get("from"),
    to: get("to"),
    role: get("role"),
    kind: get("kind"),
    type: get("type"),
    qtr: get("qtr"),
    bill: get("bill"),
    transporter: get("transporter"),
  };
}

/** legacy views.js:152 periodFilter, with the shared presets (this/last quarter, this/last month, range, all). */
export function inPeriod(
  date: string | null | undefined,
  f: Pick<RecordFilter, "period" | "from" | "to">,
  today: string,
) {
  const b = periodBounds(f.period, today, f.from, f.to);
  if (!b) return true;
  return !!date && inBounds(date, b);
}

export function filterRecords(
  rows: DerivedRecord[],
  types: string[],
  f: RecordFilter,
  vmap: Record<string, DerivedVehicle>,
  today: string,
) {
  return rows.filter((r) => {
    const v = r.vid ? vmap[r.vid] : undefined;
    const billed = !!(r.billing || r.invoiceId);
    return (
      types.includes(r.type) &&
      (!f.status || r.status === f.status) &&
      (!f.bill || (f.bill === "billed" ? billed : f.bill === "unbilled" ? !billed : !!r.dupQ)) &&
      (!f.qtr || (!!r.date && quarterOf(r.date) === f.qtr)) &&
      (!f.type || r.type === f.type) &&
      (!f.role || r.svcRole === f.role) &&
      (!f.kind || r.type === "New Installation" || r.type === "Reinstallation") &&
      (!f.transporter || (v?.transporter || "(none)") === f.transporter) &&
      (inPeriod(r.date, f, today) || (!r.date && r.status !== "Submitted")) &&
      (!f.q ||
        norm(
          `${r.plate}${v?.transporter ?? ""}${v?.fleet ?? ""}${v?.region ?? ""}${r.device ?? ""}${r.techName ?? ""}`,
        ).includes(f.q))
    );
  });
}

/** legacy cases.js:85 tamperTab filter */
export function filterCases(
  cases: TamperCase[],
  f: { src: string; comp: string; q: string; period: RecordFilter["period"]; from: string; to: string },
  vmap: Record<string, DerivedVehicle>,
  today: string,
) {
  const q = norm(f.q);
  return cases.filter(
    (c) =>
      (!f.src || c.src === f.src) &&
      (!f.comp || (f.comp === "Not stated" ? !c.tampering.length : c.tampering.includes(f.comp))) &&
      inPeriod(c.date, f, today) &&
      (!q || norm(`${c.plate}${(c.vid && vmap[c.vid]?.transporter) || ""}${c.tampering.join("")}`).includes(q)),
  );
}

/**
 * Submitted records of the given types per calendar month: the one query behind "installations per month" on the
 * Installation page, in Reports and on the dashboard (it counts New Installation records).
 */
export function recordsPerMonth(rows: DerivedRecord[], types: readonly string[], months: readonly string[]) {
  const n: Record<string, number> = Object.fromEntries(months.map((m) => [m, 0]));
  for (const r of rows)
    if (r.status === "Submitted" && r.date && types.includes(r.type) && r.date.slice(0, 7) in n)
      n[r.date.slice(0, 7)]++;
  return months.map((m) => [m, n[m]] as [string, number]);
}

/** The last n calendar months ending with today's month, "YYYY-MM". */
export function lastMonths(today: string, n: number) {
  const [y, m] = today.split("-").map(Number);
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    out.push(d.toISOString().slice(0, 7));
  }
  return out;
}
export const monthLabel = (ym: string) =>
  new Date(`${ym}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" });

/** One row per vehicle behind a list of records: "which vehicles were done in this period?" */
export function vehiclesDone(rows: DerivedRecord[], vmap: Record<string, DerivedVehicle>) {
  const by = new Map<string, DerivedRecord[]>();
  for (const r of rows)
    if (r.status === "Submitted" && r.vid && r.date) (by.get(r.vid) ?? by.set(r.vid, []).get(r.vid)!).push(r);
  return [...by.entries()]
    .map(([vid, rs]) => {
      const v = vmap[vid];
      const sorted = [...rs].sort((a, b) => a.date!.localeCompare(b.date!));
      return {
        plate: v?.plate ?? sorted[0].plate ?? vid,
        transporter: v?.transporter ?? "",
        region: v?.region ?? "",
        fleet: v?.fleet ?? "",
        dates: [...new Set(sorted.map((r) => r.date!))].join(", "),
        device: String(sorted[sorted.length - 1].device ?? v?.device ?? ""),
      };
    })
    .sort((a, b) => a.plate.localeCompare(b.plate));
}
