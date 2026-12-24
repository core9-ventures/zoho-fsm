/**
 * The 12 executive reports (legacy admin.js:54-97 REPORTS / reportData). Pure: the page and the export route give it
 * the loaded fleet plus a few per-record facts derive() does not carry (evidence categories, checklist, signatures).
 */
import {
  CHECKS,
  prevQ,
  qBounds,
  quarterOf,
  type DerivedDevice,
  type DerivedRecord,
  type DerivedVehicle,
  type TamperCase,
} from "@/modules/ds/fleet/derive";
import { recordsPerMonth } from "@/modules/ds/fleet/records-filter";
import { reqEvidence } from "@/modules/ds/records/records.rules";

export const REPORTS = [
  ["installation", "Installation performance"],
  ["compliance", "Service compliance"],
  ["quarterly", "Quarterly service completion"],
  ["movement", "Inventory movement"],
  ["utilization", "Device utilization"],
  ["failure", "Device failure analysis"],
  ["turnaround", "Repair turnaround time"],
  ["tampering", "Tampering trends"],
  ["ownership", "Hardware ownership"],
  ["health", "Fleet health"],
  ["vendor", "Vendor performance"],
  ["technician", "Technician performance"],
] as const;
export type ReportKey = (typeof REPORTS)[number][0];

export type Move = {
  serial: string;
  at: number;
  from: string | null;
  to: string | null;
  vid: string | null;
  vendor: string | null;
};
export type RecordFacts = { cats: string[]; checks: number; signed: boolean; hwCheck: Record<string, string> };

export type ReportInput = {
  today: string;
  vehicles: DerivedVehicle[]; // in-fleet, scoped
  records: DerivedRecord[]; // live, scoped
  devices: DerivedDevice[]; // scoped
  cases: TamperCase[];
  moves: Move[];
  dmap: Record<string, DerivedDevice>;
  vmap: Record<string, DerivedVehicle>;
  facts: Map<string, RecordFacts>;
};

export type Chart =
  | { kind: "cols" | "bars"; data: [string, number][] }
  | { kind: "rag"; g: number; a: number; r: number };
export type Cell = string | number;
export type Report = {
  title: string;
  chartTitle: string;
  chart: Chart;
  head: string[];
  rows: Cell[][];
  drill?: (row: Cell[]) => string;
  empty?: string;
};

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
const by = <T>(arr: readonly T[], key: (x: T) => string) => {
  const o: Record<string, T[]> = {};
  for (const x of arr) (o[key(x)] ??= []).push(x);
  return o;
};
const countBy = <T>(arr: readonly T[], key: (x: T) => string) => {
  const o: Record<string, number> = {};
  for (const x of arr) o[key(x)] = (o[key(x)] ?? 0) + 1;
  return o;
};
const sortEntries = (o: Record<string, number>) => Object.entries(o).sort((a, b) => b[1] - a[1]);
const lastMonths = (today: string, n: number) => {
  const [y, m] = today.split("-").map(Number);
  return Array.from({ length: n }, (_, i) => new Date(Date.UTC(y, m - 1 - (n - 1 - i), 1)).toISOString().slice(0, 7));
};
const mLabel = (ym: string) =>
  new Date(`${ym}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" });
/** Evidence categories a record's picture links stand for ("Before images" → Before). */
const linkCats = (links: Record<string, string> | null | undefined) =>
  Object.keys(links ?? {}).flatMap((k) =>
    /before/i.test(k) ? ["Before"] : /after/i.test(k) ? ["After"] : /tamper|temper/i.test(k) ? ["Tampering Evidence"] : [],
  );
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const ownOf = (d: DerivedDevice) => (d.ownership as string) || "Not recorded";
const warrantyOf = (d: DerivedDevice, today: string) => {
  const w = d.warrantyUntil as string;
  return !w ? "Not recorded" : w >= today ? "In warranty" : "Expired";
};
const q = (path: string, p: Record<string, string>) => `${path}?${new URLSearchParams(p).toString()}`;

/** Under Repair → Repaired pairs per device (legacy admin.js:97 turnarounds). */
export function turnarounds(moves: Move[], dmap: Record<string, DerivedDevice>) {
  const out: { serial: string; vendor: string; from: string; to: string; days: number }[] = [];
  for (const [s, a] of Object.entries(
    by(
      [...moves].sort((x, y) => x.at - y.at),
      (m) => m.serial,
    ),
  )) {
    let open: Move | null = null;
    for (const m of a) {
      if (m.to === "Under Repair") open = m;
      else if (m.to === "Repaired" && open) {
        out.push({
          serial: s,
          vendor: open.vendor || (dmap[s]?.repairVendor as string) || "Unspecified",
          from: iso(open.at),
          to: iso(m.at),
          days: Math.max(0, Math.round((m.at - open.at) / 864e5)),
        });
        open = null;
      }
    }
  }
  return out;
}

export function reportData(k: ReportKey, x: ReportInput): Report {
  const title = REPORTS.find((r) => r[0] === k)![1];
  const vs = x.vehicles;
  const rs = x.records.filter((r) => r.status === "Submitted");
  const ds = x.devices;
  const mv = x.moves;
  const months = lastMonths(x.today, 12);
  const tOf = (r: DerivedRecord) => (r.vid && x.vmap[r.vid]?.transporter) || "(none)";
  const facts = (r: DerivedRecord) => x.facts.get(r.id) ?? { cats: [], checks: 0, signed: false, hwCheck: {} };
  // The pictures a record needs are attached, or linked (Job Tracker records keep their pictures as links).
  const evidenceComplete = (r: DerivedRecord) => {
    const have = [...facts(r).cats, ...linkCats(r.links)];
    return reqEvidence({ tampering: r.tampering }).every((c) => have.includes(c));
  };

  switch (k) {
    case "installation": {
      const ins = rs.filter((r) => r.module === "Installation");
      return {
        title,
        chartTitle: "New installations per month",
        chart: {
          kind: "cols",
          data: recordsPerMonth(ins, ["New Installation"], months).map(([m, n]) => [mLabel(m), n]),
        },
        head: [
          "Transporter",
          "New installations",
          "Reinstallations",
          "Replacements",
          "Removals",
          "Evidence complete %",
        ],
        rows: Object.entries(by(ins, tOf))
          .map(([t, a]) => [
            t,
            a.filter((r) => r.type === "New Installation").length,
            a.filter((r) => r.type === "Reinstallation").length,
            a.filter((r) => r.type === "Device Replacement").length,
            a.filter((r) => r.type === "Device Removal").length,
            pct(a.filter(evidenceComplete).length, a.length),
          ])
          .sort((a, b) => (b[1] as number) - (a[1] as number)),
        drill: (row) => q("/ds/fleet", { transporter: String(row[0]) }),
      };
    }
    case "compliance": {
      const act = vs.filter((v) => v.dueQ);
      return {
        title,
        chartTitle: "Vehicles due this quarter by service status",
        chart: {
          kind: "rag",
          g: act.filter((v) => v.rag === "g").length,
          a: act.filter((v) => v.rag === "a").length,
          r: act.filter((v) => v.rag === "r").length,
        },
        head: [
          "Transporter",
          "Due this quarter",
          "Serviced (green)",
          "To do (amber)",
          "Missed (red)",
          "Compliance %",
        ],
        rows: Object.entries(by(act, (v) => v.transporter || "(none)"))
          .map(([t, a]) => {
            const g = a.filter((v) => v.rag === "g").length;
            const am = a.filter((v) => v.rag === "a").length;
            return [t, a.length, g, am, a.filter((v) => v.rag === "r").length, pct(g, a.length)];
          })
          .sort((a, b) => (b[4] as number) - (a[4] as number)),
        drill: (row) => q("/ds/fleet", { transporter: String(row[0]), rag: "r" }),
      };
    }
    case "quarterly": {
      const qs = [3, 2, 1, 0].map((n) => prevQ(quarterOf(x.today), n));
      const act = vs.filter((v) => v.fleetStatus === "Active");
      const rows = qs.map((qq) => {
        const [a, b] = qBounds(qq);
        const done = new Set(
          rs.filter((r) => r.module === "Service" && r.date && r.date >= a && r.date <= b).map((r) => r.vid),
        );
        const n = act.filter((v) => done.has(v.id)).length;
        return [qq.replace("-", " "), act.length, n, act.length - n, pct(n, act.length)];
      });
      return {
        title,
        chartTitle: "Vehicles serviced per quarter",
        chart: { kind: "cols", data: rows.map((r) => [String(r[0]), r[2] as number]) },
        head: ["Quarter", "Active fleet", "Serviced", "Not serviced", "Completion %"],
        rows,
      };
    }
    case "movement":
      return {
        title,
        chartTitle: "Inventory movements per month",
        chart: { kind: "cols", data: months.map((m) => [mLabel(m), mv.filter((v) => iso(v.at).startsWith(m)).length]) },
        head: ["Movement", "Count"],
        rows: sortEntries(countBy(mv, (m) => `${m.from} → ${m.to}`)),
        empty: "Inventory movements recorded in the portal appear here.",
      };
    case "utilization": {
      const g = by(ds, (d) => d.type ?? "Device");
      return {
        title,
        chartTitle: "Installed devices by type",
        chart: {
          kind: "bars",
          data: Object.entries(g).map(([t, a]) => [t, a.filter((d) => d.stage === "Installed").length]),
        },
        head: ["Device type", "Total", "Installed", "In stock", "Repair", "Scrap", "Utilization %"],
        rows: Object.entries(g).map(([t, a]) => [
          t,
          a.length,
          a.filter((d) => d.stage === "Installed").length,
          a.filter((d) => ["Available", "Allocated", "Repaired"].includes(d.stage ?? "")).length,
          a.filter((d) => ["Removed", "Awaiting Repair", "Under Repair"].includes(d.stage ?? "")).length,
          a.filter((d) => d.stage === "Scrap").length,
          pct(a.filter((d) => d.stage === "Installed").length, a.length),
        ]),
        drill: (row) => q("/ds/devices", { type: String(row[0]) }),
      };
    }
    case "failure": {
      const rep = mv.filter((m) => m.to === "Awaiting Repair" || m.to === "Under Repair");
      const byModel = countBy(rep, (m) =>
        `${x.dmap[m.serial]?.type || "Device"} ${(x.dmap[m.serial]?.model as string) || ""}`.trim(),
      );
      const repl = rs.filter((r) => r.type === "Device Replacement");
      const tc: Record<string, number> = {};
      for (const r of rs)
        for (const [hk, v] of Object.entries(facts(r).hwCheck))
          if (v === "Faulty" || v === "Missing") tc[hk] = (tc[hk] ?? 0) + 1;
      const rows: Cell[][] = Object.entries(byModel).map(([kk, n]) => [
        kk,
        n,
        repl.filter((r) => (x.dmap[r.device ?? ""]?.type || "Device") === kk.split(" ")[0]).length,
      ]);
      return {
        title,
        chartTitle: "Hardware reported faulty or missing",
        chart: { kind: "bars", data: sortEntries(tc) },
        head: ["Device type / model", "Sent to repair", "Replacements"],
        rows: rows.length ? rows : [["All devices", 0, repl.length]],
        empty: "Failures are counted from repairs and hardware checks recorded in the portal.",
      };
    }
    case "turnaround": {
      const pairs = turnarounds(mv, x.dmap);
      return {
        title,
        chartTitle: "Average repair days by vendor",
        chart: {
          kind: "bars",
          data: Object.entries(by(pairs, (p) => p.vendor)).map(([v, a]) => [
            v,
            Math.round(a.reduce((s, p) => s + p.days, 0) / a.length),
          ]),
        },
        head: ["Device", "Vendor", "Sent for repair", "Repaired", "Days"],
        rows: pairs.map((p) => [p.serial, p.vendor, p.from, p.to, p.days]),
        empty: "Turnaround is measured from Under Repair to Repaired moves.",
      };
    }
    case "tampering": {
      const t = x.cases.map((c) => ({ ...c, parts: c.tampering.length ? c.tampering : ["Not stated"] }));
      const comps = [...new Set(t.flatMap((c) => c.parts))];
      return {
        title,
        chartTitle: "Tampering cases per month",
        chart: {
          kind: "cols",
          data: months.map((m) => [mLabel(m), t.filter((c) => (c.date ?? "").startsWith(m)).length]),
        },
        head: ["Component", "Cases", "Vehicles affected", "Last case"],
        rows: comps
          .map((c) => {
            const a = t.filter((r) => r.parts.includes(c));
            return [c, a.length, new Set(a.map((r) => r.vid)).size, a[0]?.date ?? ""];
          })
          .sort((a, b) => (b[1] as number) - (a[1] as number)),
        drill: (row) => q("/ds/service", { tab: "tampering", comp: String(row[0]) }),
      };
    }
    case "ownership": {
      const g = by(ds, ownOf);
      return {
        title,
        chartTitle: "Hardware by ownership",
        chart: { kind: "bars", data: Object.entries(g).map(([kk, a]) => [kk, a.length]) },
        head: [
          "Ownership",
          "Devices",
          "Installed",
          "In warranty",
          "Warranty expired",
          "Warranty unknown",
          "Missing purchase date",
        ],
        rows: Object.entries(g).map(([kk, a]) => [
          kk,
          a.length,
          a.filter((d) => d.stage === "Installed").length,
          a.filter((d) => warrantyOf(d, x.today) === "In warranty").length,
          a.filter((d) => warrantyOf(d, x.today) === "Expired").length,
          a.filter((d) => warrantyOf(d, x.today) === "Not recorded").length,
          a.filter((d) => !d.purchaseDate).length,
        ]),
        drill: (row) => q("/ds/devices", { own: String(row[0]) }),
      };
    }
    case "health":
      return {
        title,
        chartTitle: "Fleet status",
        chart: { kind: "bars", data: sortEntries(countBy(vs, (v) => v.fleetStatus)) },
        head: [
          "Transporter",
          "Vehicles",
          "Active",
          "Pending installation",
          "Hardware gaps",
          "Missed last quarter",
          "Tampering cases",
        ],
        rows: Object.entries(by(vs, (v) => v.transporter || "(none)"))
          .map(([t, a]) => [
            t,
            a.length,
            a.filter((v) => v.fleetStatus === "Active").length,
            a.filter((v) => v.fleetStatus === "Pending Installation").length,
            a.filter((v) => Object.values(v.hw ?? {}).some((h) => h === false)).length,
            a.filter((v) => v.rag === "r").length,
            a.reduce((s, v) => s + v.tamperCount, 0),
          ])
          .sort((a, b) => (b[1] as number) - (a[1] as number)),
        drill: (row) => q("/ds/fleet", { transporter: String(row[0]) }),
      };
    case "vendor": {
      const pairs = turnarounds(mv, x.dmap);
      const sent = countBy(
        mv.filter((m) => m.to === "Under Repair"),
        (m) => m.vendor || "Unspecified",
      );
      const scr = countBy(
        mv.filter((m) => m.to === "Scrap"),
        (m) => (x.dmap[m.serial]?.repairVendor as string) || "Unspecified",
      );
      const vendors = [...new Set([...Object.keys(sent), ...pairs.map((p) => p.vendor)])];
      return {
        title,
        chartTitle: "Devices sent to each vendor",
        chart: { kind: "bars", data: vendors.map((v) => [v, sent[v] ?? 0]) },
        head: ["Vendor", "Sent for repair", "Returned repaired", "Avg days", "Declared scrap"],
        rows: vendors.map((v) => {
          const p = pairs.filter((pp) => pp.vendor === v);
          return [
            v,
            sent[v] ?? 0,
            p.length,
            p.length ? Math.round(p.reduce((s, pp) => s + pp.days, 0) / p.length) : "—",
            scr[v] ?? 0,
          ];
        }),
        empty: "Record a repair vendor when moving devices to Under Repair.",
      };
    }
    case "technician": {
      const withTech = rs.filter((r) => r.techName);
      return {
        title,
        chartTitle: "Records submitted per technician",
        chart: { kind: "bars", data: sortEntries(countBy(withTech, (r) => r.techName!)).slice(0, 10) },
        head: [
          "Technician",
          "Records",
          "Installations",
          "Services",
          "Avg checklist %",
          "Evidence complete %",
          "Signed %",
        ],
        rows: Object.entries(by(withTech, (r) => r.techName!))
          .map(([t, a]) => [
            t,
            a.length,
            a.filter((r) => r.module === "Installation").length,
            a.filter((r) => r.module === "Service").length,
            pct(
              a.reduce((s, r) => s + facts(r).checks, 0),
              a.length * CHECKS.length,
            ),
            pct(a.filter(evidenceComplete).length, a.length),
            pct(a.filter((r) => facts(r).signed).length, a.length),
          ])
          .sort((a, b) => (b[1] as number) - (a[1] as number)),
        empty: "Technician names come from records submitted in the portal.",
      };
    }
  }
}
