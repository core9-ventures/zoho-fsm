/**
 * DriveSense "Vehicle Information" export → which vehicle carries which device now. Pure (no database, no files), so it
 * is unit-tested; scripts/import-fleet-export.ts reads the file and runs the plan.
 *
 * The export is the current state, not the history: it sets the device, SIM and active status of a vehicle, and adds
 * vehicles the portal does not have. What the portal already knows (transporter, fleet type, first install date) stays.
 * Nothing is taken out because it is missing from the export; those vehicles are only listed.
 */

/** The DriveSense (ADMS) account a row comes from: each one names its groups its own way. An uploaded file is "ul". */
export type Account = "ul" | "mg" | "ne";

export type ExportVehicle = {
  account?: Account;
  plate: string;
  group: string;
  device: string;
  sim: string;
  /** "YYYY-MM-DD" or "". */
  installedOn: string;
  /** When this vehicle was last online, "YYYY-MM-DD HH:mm:ss". Not in an uploaded file. */
  lastAt?: string;
  /** Hetu itself has this device on this vehicle. */
  bound?: boolean;
  /** An old entry: its device is on this other vehicle of the same client now (see newestPerDevice). */
  movedTo?: string;
};

/** DriveSense's own group for what was taken out. */
export const isRemovedGroup = (g: string) => /^remo\w*ed[_ ]devices/i.test(g.trim());

export type GroupTarget = { customerId: string; fleet: string; transporter: string };

/** Groups whose name in DriveSense differs from the transporter's name in the portal. */
const TRANSPORTER: Record<string, string> = { P_NLC: "NLC", Emirates_ESCS: "P_ESCS_LH" };

/**
 * Groups of other clients' DriveSense accounts that look like ours. "Allied_Transport" is a Nestlé ND transporter (in
 * the Nestlé ND account), not Allied Logistics, whose groups are named by city (Allied_Islamabad, Allied_Karachi).
 */
const NOT_OURS = new Set(["allied_transport"]);

/** The client and fleet a DriveSense group belongs to; null for demo, prospect, "Removed_Devices" and others' groups. */
export function groupTarget(group: string, account: Account = "ul"): GroupTarget | null {
  const g = group.trim();
  if (g.toUpperCase() === "POC") return { customerId: "poc", fleet: "", transporter: "" };
  // Magnum fleets that are still kept in the Unilever account.
  if (account === "ul" && /^((MS|MFG|TSD)_|Walls-Pool$|Celerity_Primary$)/i.test(g)) account = "mg";
  if (account !== "ul") {
    if (!g || isRemovedGroup(g) || /demo/i.test(g)) return null;
    if (account === "ne") return { customerId: "ne", fleet: "Dedicated", transporter: g };
    // Magnum: its groups are "TSD_Primary", "Walls-Pool", "Magnum_PC_KHI"; every other one is a distributor.
    const fleet = /primary/i.test(g) ? "Primary" : /pool|(^|_)PC(_|$)/i.test(g) ? "Pool Car" : "Secondary";
    return { customerId: "mg", fleet, transporter: g };
  }
  if (NOT_OURS.has(g.toLowerCase())) return null;
  if (/^Allied_/i.test(g)) return { customerId: "al", fleet: "", transporter: g };
  if (g === "KKC") return { customerId: "kkc", fleet: "", transporter: "" };
  if (g === "Haq_Transport_Network") return { customerId: "haq", fleet: "", transporter: "" };
  if (g === "PC_UPFL") return { customerId: "ul", fleet: "UPFL", transporter: "Pool Cars" };
  if (g.startsWith("PC_")) return { customerId: "ul", fleet: "Pool Car", transporter: "Pool Cars" };
  if (g.startsWith("P_") || g === "Emirates_ESCS")
    return { customerId: "ul", fleet: "Primary", transporter: TRANSPORTER[g] ?? g };
  if (g.startsWith("S_")) return { customerId: "ul", fleet: "Secondary", transporter: g };
  return null;
}

/**
 * A device is on one vehicle only, but an account can still list it where it was before. Of the entries at different
 * clients the newest one counts (same day: the client's own account before Unilever's). The newest rows come first.
 * Of two vehicles of one client, the device is on the one Hetu has it on, else on the one that was online or fitted last;
 * the other is marked `movedTo`.
 */
export function newestPerDevice(rows: ExportVehicle[]): ExportVehicle[] {
  const own = (r: ExportVehicle) => (r.account && r.account !== "ul" ? 1 : 0);
  const sorted = [...rows].sort((a, b) => b.installedOn.localeCompare(a.installedOn) || own(b) - own(a) || a.plate.localeCompare(b.plate));
  const at = new Map<string, string>();
  const left = sorted.filter((r) => {
    const client = groupTarget(r.group, r.account)?.customerId;
    if (!client || !r.device) return true;
    if (!at.has(r.device)) at.set(r.device, client);
    return at.get(r.device) === client;
  });
  const proof = (r: ExportVehicle) => Date.parse(`${(r.lastAt && r.lastAt > r.installedOn ? r.lastAt : r.installedOn || "1970-01-01").replace(" ", "T").padEnd(19, "T00:00:00")}Z`) || 0;
  const now = new Map<string, ExportVehicle>();
  for (const r of left) {
    if (!r.device || !groupTarget(r.group, r.account)) continue;
    const had = now.get(r.device);
    // Within an hour of each other both are still reporting: the first stays, so that the device does not go to and fro.
    if (!had || (!!r.bound !== !!had.bound ? r.bound : proof(r) - proof(had) > 3_600_000)) now.set(r.device, r);
  }
  return left.map((r) => {
    const on = now.get(r.device);
    return on && groupTarget(r.group, r.account) && plateId(on.plate) !== plateId(r.plate) ? { ...r, movedTo: on.plate } : r;
  });
}

/** "TBC-<plate>" stands for a device whose serial number was not known yet; it is not a device of its own. */
const isPlaceholder = (serial: string) => /^TBC-/i.test(serial);

/** Archived by the old register itself because it showed no device, not by a person. */
const archivedByRegister = (reason: string | null) =>
  /^(Permanently uninstalled: kept as history|No active installation in the deployment history)/i.test(reason ?? "");

const plateId = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

export type KnownVehicle = {
  code: string;
  fleet: string | null;
  transporter: string | null;
  installDate: string | null;
  status: string | null;
  inRegister: boolean;
  archived: boolean;
  archivedReason: string | null;
  /** Someone chose its fleet in the portal (modules/ds/moves): the import leaves it. */
  fleetMoved?: boolean;
};
export type KnownDevice = { serial: string; vid: string | null; stage: string | null };

export type VehicleChange = {
  code: string;
  plate: string;
  isNew: boolean;
  /** Was marked as uninstalled or outside the register, and the export shows it working. */
  reactivated: boolean;
  /** Take it out of the archive (only when the old register put it there). */
  restore: boolean;
  fleet: string | null;
  transporter: string | null;
  device: string;
  sim: string | null;
  installDate: string | null;
  group: string;
};
export type DeviceChange = {
  serial: string;
  isNew: boolean;
  vid: string;
  sim: string | null;
  /** null = keep what the register says (the device was already on this vehicle). */
  installedOn: string | null;
};

/** What one client's rows change. `rows` must already be that client's (see groupTarget). */
export function planFleetExport(
  rows: ExportVehicle[],
  vehicles: KnownVehicle[],
  devices: KnownDevice[],
): {
  vehicles: VehicleChange[];
  devices: DeviceChange[];
  /** Devices the register has on a vehicle that now carries another one. */
  takenOut: { serial: string; vid: string; replacedBy: string }[];
  /** "TBC-…" placeholders whose real serial number the export gives. */
  placeholders: { serial: string; became: string }[];
  /** Same device, other plate: taken as the vehicle the portal knows, not added as a second one. */
  plateDiffers: { inFile: string; code: string }[];
  activeNotInFile: string[];
  /** Active vehicles whose device is on another vehicle now, and that have no other device. */
  left: { code: string; serial: string; movedTo: string }[];
  /** In the export, but a person archived it: left archived for someone to decide. */
  keptArchived: string[];
} {
  const vmap = new Map(vehicles.map((v) => [v.code, v]));
  const dmap = new Map(devices.map((d) => [d.serial, d]));
  const inFile = new Set(rows.map((r) => plateId(r.plate)));
  const out: ReturnType<typeof planFleetExport> = {
    vehicles: [],
    devices: [],
    takenOut: [],
    placeholders: [],
    plateDiffers: [],
    activeNotInFile: [],
    left: [],
    keptArchived: [],
  };
  const done = new Set<string>();
  const fitted = new Map<string, string>(); // vehicle → device in the export
  for (const r of rows) {
    const target = groupTarget(r.group, r.account);
    let code = plateId(r.plate);
    if (!target || !code || !r.device || r.movedTo) continue;
    if (!vmap.has(code)) {
      const on = dmap.get(r.device)?.vid;
      if (on && vmap.has(on) && !inFile.has(on)) {
        out.plateDiffers.push({ inFile: r.plate, code: on });
        code = on;
      }
    }
    if (done.has(code)) continue;
    done.add(code);
    fitted.set(code, r.device);
    const v = vmap.get(code);
    const was = dmap.get(r.device);
    const restore = !!v?.archived && archivedByRegister(v.archivedReason);
    if (v?.archived && !restore) out.keptArchived.push(code);
    out.vehicles.push({
      code,
      plate: r.plate.trim().toUpperCase(),
      isNew: !v,
      reactivated: !!v && (v.status !== "Active" || !v.inRegister || restore),
      restore,
      fleet: v?.fleetMoved ? v.fleet : target.fleet === "UPFL" ? "UPFL" : v?.fleet || target.fleet || null,
      transporter: v?.transporter || target.transporter || null,
      device: r.device,
      sim: r.sim || null,
      installDate: v?.installDate || r.installedOn || null,
      group: r.group,
    });
    out.devices.push({
      serial: r.device,
      isNew: !was,
      vid: code,
      sim: r.sim || null,
      installedOn: was?.vid === code && was.stage === "Installed" ? null : r.installedOn || null,
    });
  }
  const current = new Set(fitted.values());
  for (const d of devices) {
    const now = d.vid ? fitted.get(d.vid) : undefined;
    if (!d.vid || !now || now === d.serial || d.stage !== "Installed" || current.has(d.serial)) continue;
    if (isPlaceholder(d.serial)) out.placeholders.push({ serial: d.serial, became: now });
    else out.takenOut.push({ serial: d.serial, vid: d.vid, replacedBy: now });
  }
  for (const r of rows) {
    const code = plateId(r.plate);
    const v = vmap.get(code);
    if (!r.movedTo || !v?.inRegister || v.archived || v.status !== "Active" || done.has(code)) continue;
    if (devices.some((d) => d.vid === code && d.stage === "Installed" && !current.has(d.serial))) continue;
    done.add(code);
    out.left.push({ code, serial: r.device, movedTo: r.movedTo });
  }
  out.activeNotInFile = vehicles
    .filter((v) => v.inRegister && v.status === "Active" && !done.has(v.code))
    .map((v) => v.code);
  return out;
}
