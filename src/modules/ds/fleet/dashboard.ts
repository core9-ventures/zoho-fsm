/**
 * The dashboard's ready-made numbers and panels (legacy builder.js:100-141 dctx() + LIB, views.js:3-49).
 * Pure: takes the loaded fleet (already scoped to the person's transporters) and returns plain numbers/lists.
 */
import {
  qBounds,
  STAGES,
  type DerivedDevice,
  type DerivedRecord,
  type DerivedVehicle,
  type TamperCase,
} from "./derive";

type Input = {
  fVehicles: DerivedVehicle[];
  fRecords: DerivedRecord[];
  fCases: TamperCase[];
  fDevices: DerivedDevice[];
  /** All non-archived devices of the client (old portal: S.idx.devices — stock counts ignore transporter scope). */
  devices: DerivedDevice[];
  /** All non-archived vehicles (for "not in register", which is outside the fleet by definition). */
  vehicles: DerivedVehicle[];
  scope: readonly string[];
  today: string;
  currentQuarter: string;
};

const countBy = <T>(arr: readonly T[], key: (x: T) => string) => {
  const o: Record<string, number> = {};
  for (const x of arr) o[key(x)] = (o[key(x)] ?? 0) + 1;
  return o;
};
export const sortEntries = (o: Record<string, number>) => Object.entries(o).sort((a, b) => b[1] - a[1]);

export function dashboardContext(f: Input) {
  const vs = f.fVehicles;
  const rs = f.fRecords;
  const act = vs.filter((v) => v.fleetStatus === "Active");
  const svc = act.filter((v) => !v.svcExempt);
  const outside = f.vehicles.filter(
    (v) => v.fleetStatus === "Not in register" && (!f.scope.length || f.scope.includes(v.transporter || "(none)")),
  );
  const pend = vs.filter((v) => v.fleetStatus === "Pending Installation");
  const st = countBy(f.devices, (d) => d.stage ?? "");
  const stock = (st.Available ?? 0) + (st.Allocated ?? 0) + (st.Repaired ?? 0);
  const month = f.today.slice(0, 7);
  const [qs, qe] = qBounds(f.currentQuarter);
  const subm = rs.filter((r) => r.status === "Submitted");
  const inQ = (r: DerivedRecord) => !!r.date && r.date >= qs && r.date <= qe;
  const tam = f.fCases;
  const tc: Record<string, number> = {};
  for (const c of tam) for (const t of c.tampering.length ? c.tampering : ["Not stated"]) tc[t] = (tc[t] ?? 0) + 1;
  const bc = vs.filter((v) => v.hw?.["Third Camera"]);
  // One source for every "serviced this quarter" number (dashboard, Service page, billing): vehicles, not visits.
  const due = svc.filter((v) => v.dueQ);
  const serviced = due.filter((v) => v.servicedQ).length;
  const dueLast = svc.filter((v) => v.dueLastQ);
  const missedLast = dueLast.filter((v) => !v.servicedLastQ);
  const stockByStore = countBy(
    f.devices.filter((d) => ["Available", "Allocated", "Repaired"].includes(d.stage ?? "")),
    (d) => d.store || d.location || "Store",
  );

  return {
    quarter: f.currentQuarter,
    month,
    totalFleet: vs.length,
    primary: vs.filter((v) => v.fleet === "Primary").length,
    secondary: vs.filter((v) => v.fleet === "Secondary").length,
    /** Vehicles per fleet type, whatever types this client uses. */
    byFleet: sortEntries(
      countBy(
        vs.filter((v) => v.fleet),
        (v) => v.fleet ?? "",
      ),
    ),
    active: act.length,
    outside: outside.length,
    pending: pend.length,
    installedDevices: f.fDevices.filter((d) => d.stage === "Installed").length,
    /** Installed devices by who owns them: Core9 stock, or the client's own. */
    installedCore9: f.fDevices.filter((d) => d.stage === "Installed" && /core9/i.test(String(d.ownership ?? "")))
      .length,
    coiling: { done: bc.filter((v) => v.backRedo === "Yes").length, total: bc.length },
    stock,
    stockByStore: sortEntries(stockByStore),
    underRepair: st["Under Repair"] ?? 0,
    awaitingRepair: (st["Awaiting Repair"] ?? 0) + (st.Removed ?? 0),
    removedUnchecked: st.Removed ?? 0,
    installsThisMonth: subm.filter((r) => r.type === "New Installation" && (r.date ?? "").startsWith(month)).length,
    servicedQ: serviced,
    notYetServiced: due.length - serviced,
    newThisQuarter: svc.filter((v) => v.newQ).length,
    completionPct: due.length ? Math.round((serviced / due.length) * 100) : 0,
    requiringService: due.length,
    /** Vehicles due last quarter with no visit in it (some may be serviced since). */
    missedLastQ: missedLast.length,
    redoThisQuarter: subm.filter((r) => r.svcRole === "Redo" && inQ(r)).length,
    /** Green / amber / red lists of the vehicles due this quarter: serviced, still to do, missed last quarter. */
    serviced: due.filter((v) => v.rag === "g"),
    toDo: due.filter((v) => v.rag === "a"),
    missed: due.filter((v) => v.rag === "r"),
    tamper: {
      total: tam.length,
      reported: tam.filter((c) => c.ticket).length,
      found: tam.filter((c) => !c.ticket).length,
      vehicles: new Set(tam.map((c) => c.vid)).size,
      open: tam.filter((c) => c.status !== "Closed").length,
    },
    scheduled: rs.filter((r) => r.module === "Service" && r.status === "Scheduled").length,
    backlog: rs.filter((r) => r.module === "Installation" && r.status !== "Submitted").length + pend.length,
    available: st.Available ?? 0,
    byStage: STAGES.map((s) => [s, st[s] ?? 0] as [string, number]),
    tamperByComponent: sortEntries(tc),
    byTransporter: sortEntries(countBy(vs, (v) => v.transporter || "Not recorded")).slice(0, 9),
  };
}

export type DashboardContext = ReturnType<typeof dashboardContext>;
