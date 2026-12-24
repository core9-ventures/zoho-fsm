/**
 * Dashboard builder engine (legacy builder.js:6-95): data sources and their fields, filters, periods, aggregation,
 * grouping by a field (dates by day/week/month/quarter/year), top-N with "Other". Pure — the page loads the rows.
 */
import {
  addDays,
  prevQ,
  qBounds,
  quarterOf,
  RAG_LABEL,
  type DerivedDevice,
  type DerivedRecord,
  type DerivedVehicle,
} from "@/modules/ds/fleet/derive";

export const VIZ = [
  ["kpi", "Number"],
  ["bar", "Bar"],
  ["column", "Column"],
  ["line", "Line"],
  ["donut", "Donut"],
  ["table", "Table"],
  ["pivot", "Matrix"],
] as const;
export const AGG = [
  ["count", "Count"],
  ["distinct", "Count of distinct"],
  ["sum", "Sum"],
  ["avg", "Average"],
  ["min", "Minimum"],
  ["max", "Maximum"],
] as const;
export const OPS = [
  ["is", "is"],
  ["not", "is not"],
  ["in", "is any of"],
  ["has", "contains"],
  ["gt", "greater than"],
  ["lt", "less than"],
  ["empty", "is blank"],
  ["filled", "is not blank"],
] as const;
export const GRAINS = [
  ["day", "Day"],
  ["week", "Week"],
  ["month", "Month"],
  ["quarter", "Quarter"],
  ["year", "Year"],
] as const;
export const PERIODS = [
  ["all", "All time"],
  ["m0", "This month"],
  ["m1", "Last month"],
  ["q0", "This quarter"],
  ["q1", "Last quarter"],
  ["d30", "Last 30 days"],
  ["d90", "Last 90 days"],
  ["d365", "Last 12 months"],
  ["y0", "This year"],
  ["custom", "Custom dates"],
] as const;

export type Filter = { f: string; op: string; v?: string };
export type Widget = {
  id: string;
  title?: string;
  src: string;
  viz: string;
  dim?: string;
  dim2?: string;
  grain?: string;
  agg?: string;
  mf?: string;
  filters?: Filter[];
  period?: string;
  from?: string;
  to?: string;
  sort?: string;
  top?: number;
  w?: number;
};

type Row = Record<string, unknown>;
type Field = { k: string; l: string; t: "text" | "date" | "num"; g: (r: Row) => unknown };
export type Source = {
  label: string;
  noun: string;
  rows: Row[];
  key: string;
  dateField?: string;
  fields: Record<string, Field>;
};

const yn = (b: unknown) => (b ? "Yes" : "No");
function mk(list: [string, string, ("text" | "date" | "num")?, ((r: Row) => unknown)?][]) {
  const o: Record<string, Field> = {};
  for (const [k, l, t, g] of list) o[k] = { k, l, t: t ?? "text", g: g ?? ((r) => r[k]) };
  return o;
}

export type BuilderData = {
  today: string;
  fleet: DerivedVehicle[];
  allVehicles: DerivedVehicle[];
  records: DerivedRecord[];
  devices: DerivedDevice[];
  vmap: Record<string, DerivedVehicle>;
  checks: { category: string; severity: string; plate: string | null; detail: string | null; vid: string | null }[];
  moves: {
    at: Date;
    serial: string;
    from: string | null;
    to: string | null;
    reason: string | null;
    vendor: string | null;
    byName: string | null;
  }[];
  audit: {
    createdAt: Date;
    byName: string | null;
    entityType: string;
    action: string;
    label: string | null;
    entityId: string;
  }[];
  datasets: { id: string; name: string; cols: { n: string; t: string }[]; rows: unknown[][] }[];
};

/** All data sources (legacy builder.js:28-49 SOURCES + uploaded files). */
export function sources(d: BuilderData): Record<string, Source> {
  const V = (vid: unknown) => (vid ? d.vmap[String(vid)] : undefined);
  const vehFields = mk([
    ["plate", "Vehicle"],
    ["fleet", "Fleet type"],
    ["transporter", "Transporter"],
    ["region", "Region"],
    ["city", "City"],
    ["profile", "Hardware profile"],
    ["fleetStatus", "Fleet status"],
    [
      "service",
      "Service status",
      "text",
      (v) => ((v as DerivedVehicle).rag ? RAG_LABEL[(v as DerivedVehicle).rag as "g"] : "Not tracked"),
    ],
    ["servicedQ", "Serviced this quarter", "text", (v) => yn(v.servicedQ)],
    ["backcam", "Back camera", "text", (v) => yn((v as DerivedVehicle).hw?.["Third Camera"])],
    [
      "coiling",
      "Back camera coiling SOP",
      "text",
      (v) =>
        (v as DerivedVehicle).hw?.["Third Camera"] ? (v.backRedo === "Yes" ? "Done" : "Pending") : "No back camera",
    ],
    ["installDate", "Installation date", "date"],
    ["lastService", "Last service", "date"],
    ["nextDue", "Service due by", "date"],
    ["tamperCount", "Tampering cases", "num"],
    ["recCount", "Records", "num"],
    ["device", "Device", "text", (v) => (v as DerivedVehicle).devices.map((x) => x.serial).join(", ")],
  ]);
  const out: Record<string, Source> = {
    fleet: {
      label: "Active fleet",
      noun: "vehicles",
      rows: d.fleet as unknown as Row[],
      key: "plate",
      fields: vehFields,
    },
    allveh: {
      label: "All vehicles, including removed",
      noun: "vehicles",
      rows: d.allVehicles as unknown as Row[],
      key: "plate",
      fields: vehFields,
    },
    records: {
      label: "Service & installation activity",
      noun: "records",
      rows: d.records as unknown as Row[],
      key: "plate",
      dateField: "date",
      fields: mk([
        ["date", "Date", "date"],
        ["module", "Module"],
        ["type", "Activity type"],
        ["plate", "Vehicle", "text", (r) => V(r.vid)?.plate ?? r.plate],
        ["transporter", "Transporter", "text", (r) => V(r.vid)?.transporter ?? ""],
        ["fleet", "Fleet type", "text", (r) => V(r.vid)?.fleet ?? ""],
        ["region", "Region", "text", (r) => V(r.vid)?.region ?? ""],
        ["location", "Location"],
        ["counted", "Counts as", "text", (r) => r.svcRole || (r.module === "Installation" ? "Installation" : "")],
        ["status", "Status"],
        ["tampered", "Tampering found", "text", (r) => yn((r.tampering as string[]).length)],
        ["components", "Tampered components", "text", (r) => (r.tampering as string[]).join(", ")],
        [
          "evidence",
          "Evidence items",
          "num",
          (r) => (r.evidence as unknown[]).length + Object.keys((r.links as object) ?? {}).length,
        ],
        ["inFleet", "Vehicle in active fleet", "text", (r) => yn(V(r.vid)?.inFleet)],
        ["device", "Device"],
      ]),
    },
    devices: {
      label: "Devices & inventory",
      noun: "devices",
      rows: d.devices as unknown as Row[],
      key: "serial",
      fields: mk([
        ["serial", "Serial number"],
        ["type", "Device type"],
        ["model", "Model"],
        ["stage", "Where is it"],
        ["ownership", "Ownership", "text", (x) => x.ownership || "Not recorded"],
        ["location", "Location", "text", (x) => x.store || x.location || ""],
        ["plate", "Vehicle", "text", (x) => V(x.vid)?.plate ?? ""],
        ["transporter", "Transporter", "text", (x) => V(x.vid)?.transporter ?? ""],
        ["region", "Region", "text", (x) => V(x.vid)?.region ?? ""],
        ["fleet", "Fleet type", "text", (x) => V(x.vid)?.fleet ?? ""],
        ["imei", "IMEI recorded", "text", (x) => yn(x.imei)],
        ["sim", "SIM recorded", "text", (x) => yn(x.sim)],
      ]),
    },
    checks: {
      label: "Data checks",
      noun: "checks",
      rows: d.checks as unknown as Row[],
      key: "plate",
      fields: mk([
        ["category", "Check"],
        ["severity", "Severity"],
        ["plate", "Vehicle"],
        ["detail", "Detail"],
        ["transporter", "Transporter", "text", (c) => V(c.vid)?.transporter ?? ""],
      ]),
    },
    moves: {
      label: "Inventory movements",
      noun: "movements",
      rows: d.moves as unknown as Row[],
      key: "serial",
      dateField: "at",
      fields: mk([
        ["at", "Date", "date", (m) => (m.at as Date).toISOString().slice(0, 10)],
        ["serial", "Device"],
        ["from", "From stage"],
        ["to", "To stage"],
        ["reason", "Reason"],
        ["vendor", "Repair vendor"],
        ["byName", "By"],
      ]),
    },
    audit: {
      label: "Audit trail",
      noun: "changes",
      rows: d.audit as unknown as Row[],
      key: "label",
      dateField: "at",
      fields: mk([
        ["at", "Date", "date", (a) => (a.createdAt as Date).toISOString().slice(0, 10)],
        ["byName", "User"],
        ["entityType", "Entity"],
        ["action", "Action"],
        ["label", "Item", "text", (a) => a.label ?? a.entityId],
      ]),
    },
  };
  for (const ds of d.datasets) {
    const fields: Record<string, Field> = {};
    ds.cols.forEach(
      (c, i) =>
        (fields[`c${i}`] = {
          k: `c${i}`,
          l: c.n,
          t: (c.t as Field["t"]) ?? "text",
          g: (r) => (r as unknown as unknown[])[i],
        }),
    );
    const df = ds.cols.findIndex((c) => c.t === "date");
    out[`ds:${ds.id}`] = {
      label: `File · ${ds.name}`,
      noun: "rows",
      rows: ds.rows as unknown as Row[],
      key: "c0",
      dateField: df >= 0 ? `c${df}` : undefined,
      fields,
    };
  }
  return out;
}

/** legacy builder.js:53 periodRange */
export function periodRange(p: string, today: string, from?: string, to?: string): [string, string] {
  const [y, m] = today.split("-").map(Number);
  switch (p) {
    case "m0":
      return [`${today.slice(0, 8)}01`, today];
    case "m1": {
      const a = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10);
      const b = new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10);
      return [a, b];
    }
    case "q0":
      return qBounds(quarterOf(today));
    case "q1":
      return qBounds(prevQ(quarterOf(today)));
    case "d30":
      return [addDays(today, -30), today];
    case "d90":
      return [addDays(today, -90), today];
    case "d365":
      return [addDays(today, -365), today];
    case "y0":
      return [`${today.slice(0, 4)}-01-01`, today];
    case "custom":
      return [from || "0000", to || "9999"];
    default:
      return ["0000", "9999"];
  }
}

/** legacy builder.js:57 testF */
export function testF(val: unknown, fl: Filter, t: string) {
  const v = val == null ? "" : val;
  const s = String(v).toLowerCase();
  const x = String(fl.v ?? "").toLowerCase();
  switch (fl.op) {
    case "is":
      return s === x;
    case "not":
      return s !== x;
    case "in":
      return x
        .split(",")
        .map((y) => y.trim())
        .filter(Boolean)
        .includes(s);
    case "has":
      return s.includes(x);
    case "gt":
      return t === "date" ? String(v) > String(fl.v) : +v > +(fl.v ?? 0);
    case "lt":
      return t === "date" ? String(v) < String(fl.v) : +v < +(fl.v ?? 0);
    case "empty":
      return s === "";
    case "filled":
      return s !== "";
    default:
      return true;
  }
}

export function widgetRows(w: Widget, src: Source, today: string) {
  let rows = src.rows;
  for (const fl of w.filters ?? []) {
    const fd = src.fields[fl.f];
    if (fd) rows = rows.filter((r) => testF(fd.g(r), fl, fd.t));
  }
  const pf = src.dateField;
  if (w.period && w.period !== "all" && pf && src.fields[pf]) {
    const [a, b] = periodRange(w.period, today, w.from, w.to);
    const g = src.fields[pf].g;
    rows = rows.filter((r) => {
      const dd = String(g(r) ?? "").slice(0, 10);
      return dd && dd >= a && dd <= b;
    });
  }
  return rows;
}

/** legacy builder.js:69 measure */
export function measure(rows: Row[], w: Widget, src: Source): number {
  const m = w.agg || "count";
  if (m === "count") return rows.length;
  const fd = src.fields[w.mf ?? ""] ?? src.fields[src.key];
  if (!fd) return rows.length;
  if (m === "distinct") return new Set(rows.map(fd.g).filter((x) => x !== "" && x != null)).size;
  const vals = rows.map((r) => parseFloat(String(fd.g(r)))).filter((x) => !Number.isNaN(x));
  if (!vals.length) return 0;
  if (m === "sum") return vals.reduce((a, b) => a + b, 0);
  if (m === "avg") return vals.reduce((a, b) => a + b, 0) / vals.length;
  if (m === "min") return Math.min(...vals);
  return Math.max(...vals);
}

const weekStart = (iso: string) => {
  const x = new Date(`${iso}T00:00:00Z`);
  const dw = (x.getUTCDay() + 6) % 7;
  return new Date(x.getTime() - dw * 864e5).toISOString().slice(0, 10);
};
const mLabel = (ym: string) =>
  new Date(`${ym}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" });

function dimKey(fd: Field, r: Row, grain?: string) {
  let v = fd.g(r);
  if (fd.t === "date") {
    v = String(v ?? "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v as string)) return "(no date)";
    const s = v as string;
    return grain === "day"
      ? s
      : grain === "week"
        ? weekStart(s)
        : grain === "quarter"
          ? quarterOf(s)
          : grain === "year"
            ? s.slice(0, 4)
            : s.slice(0, 7);
  }
  return v === "" || v == null ? "(blank)" : String(v);
}
function dimLabel(fd: Field, k: string, grain?: string) {
  if (fd.t !== "date" || k === "(no date)") return k;
  return grain === "day"
    ? k
    : grain === "week"
      ? `w/c ${k}`
      : grain === "quarter"
        ? k.replace(/(\d{4})-Q(\d)/, "Q$2 $1")
        : grain === "year"
          ? k
          : mLabel(k);
}

export type Group = { k: string; label: string; v: number; rows: Row[]; other?: boolean };

/** legacy builder.js:81 groups + topN */
export function groups(rows: Row[], w: Widget, src: Source, dim: string, grain?: string): Group[] {
  const fd = src.fields[dim];
  if (!fd) return [];
  const g: Record<string, Row[]> = {};
  for (const r of rows) (g[dimKey(fd, r, grain)] ??= []).push(r);
  const out: Group[] = Object.entries(g).map(([k, a]) => ({
    k,
    label: dimLabel(fd, k, grain),
    v: measure(a, w, src),
    rows: a,
  }));
  if (fd.t === "date" && (!w.sort || w.sort === "auto")) out.sort((a, b) => a.k.localeCompare(b.k));
  else if (w.sort === "asc") out.sort((a, b) => a.v - b.v);
  else if (w.sort === "label") out.sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
  else out.sort((a, b) => b.v - a.v);
  const n = w.top;
  if (!n || out.length <= n) return out;
  const keep = out.slice(0, n);
  const rest = out.slice(n);
  const rr = rest.flatMap((x) => x.rows);
  return [...keep, { k: "__other", label: `Other (${rest.length})`, v: measure(rr, w, src), rows: rr, other: true }];
}

export function measureLabel(w: Widget, src: Source) {
  const fd = src.fields[w.mf ?? ""];
  const a = w.agg || "count";
  return a === "count"
    ? `Number of ${src.noun}`
    : a === "distinct"
      ? `Distinct ${fd ? fd.l.toLowerCase() : src.noun}`
      : `${AGG.find((x) => x[0] === a)?.[1]} of ${fd ? fd.l.toLowerCase() : "value"}`;
}
export function autoTitle(w: Widget, src: Source) {
  const d = src.fields[w.dim ?? ""];
  return `${measureLabel(w, src)}${d && w.viz !== "kpi" ? ` by ${d.l.toLowerCase()}` : ""}`;
}

export type WidgetResult =
  | { kind: "error"; title: string; message: string }
  | { kind: "kpi"; title: string; sub: string; value: number }
  | { kind: "series"; title: string; sub: string; viz: string; data: { k: string; label: string; v: number }[] }
  | { kind: "table"; title: string; sub: string; head: string[]; rows: (string | number)[][] }
  | {
      kind: "pivot";
      title: string;
      sub: string;
      cols: string[];
      colKeys: string[];
      rows: { k: string; label: string; cells: number[] }[];
    };

/** Everything a widget shows, computed on the server. */
export function computeWidget(w: Widget, all: Record<string, Source>, today: string): WidgetResult {
  const src = all[w.src];
  if (!src) return { kind: "error", title: w.title || "Widget", message: "This widget's data source was removed." };
  const rows = widgetRows(w, src, today);
  const title = w.title || autoTitle(w, src);
  const sub = src.label;
  if (w.viz === "kpi") return { kind: "kpi", title, sub, value: measure(rows, w, src) };
  if (w.viz === "table") {
    const keys = Object.keys(src.fields).slice(0, 8);
    return {
      kind: "table",
      title,
      sub,
      head: keys.map((k) => src.fields[k].l),
      rows: rows.slice(0, 200).map((r) => keys.map((k) => String(src.fields[k].g(r) ?? ""))),
    };
  }
  if (w.viz === "pivot" && w.dim && w.dim2) {
    const g1 = groups(rows, { ...w, top: w.top || 15 }, src, w.dim, w.grain);
    const cg = groups(rows, { ...w, top: 8 }, src, w.dim2);
    return {
      kind: "pivot",
      title,
      sub,
      cols: cg.map((x) => x.label),
      colKeys: cg.map((x) => x.k),
      rows: g1.map((g) => {
        const inner = groups(g.rows, { ...w, top: 0 }, src, w.dim2!);
        return { k: g.k, label: g.label, cells: cg.map((c) => inner.find((x) => x.label === c.label)?.v ?? 0) };
      }),
    };
  }
  if (!w.dim) return { kind: "kpi", title, sub, value: measure(rows, w, src) };
  return {
    kind: "series",
    title,
    sub,
    viz: w.viz,
    data: groups(rows, { ...w, top: w.top ?? (w.viz === "donut" ? 6 : 12) }, src, w.dim, w.grain).map((g) => ({
      k: g.k,
      label: g.label,
      v: g.v,
    })),
  };
}

/**
 * The rows behind a figure (legacy builder.js:287 drill-through): the whole widget, one group (`g`), or one pivot
 * cell (`g` + `g2`). Group keys are the same as in computeWidget, "Other" included.
 */
export function drillRows(w: Widget, all: Record<string, Source>, today: string, g?: string, g2?: string) {
  const src = all[w.src];
  if (!src) return null;
  let rows = widgetRows(w, src, today);
  const titleParts = [w.title || autoTitle(w, src)];
  const pick = (dim: string | undefined, key: string, grain: string | undefined, top: number) => {
    if (!dim) return;
    const gs = groups(rows, { ...w, top }, src, dim, grain);
    const hit = gs.find((x) => x.k === key);
    rows = hit?.rows ?? [];
    if (hit) titleParts.push(hit.label);
  };
  if (g != null && g !== "") {
    if (w.viz === "pivot") pick(w.dim, g, w.grain, w.top || 15);
    else pick(w.dim, g, w.grain, w.top ?? (w.viz === "donut" ? 6 : 12));
  }
  if (g2 != null && g2 !== "" && w.viz === "pivot") pick(w.dim2, g2, undefined, 8);
  const keys = Object.keys(src.fields);
  return {
    title: titleParts.join(" · "),
    noun: src.noun,
    head: keys.map((k) => src.fields[k].l),
    types: keys.map((k) => src.fields[k].t),
    rows: rows.map((r) => ({ row: r, cells: keys.map((k) => src.fields[k].g(r)) })),
  };
}
