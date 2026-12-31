/**
 * The record lifecycle rules (legacy forms.js:111, 183-219), pure so they are unit-tested:
 * - validate(): what must be filled before a record can be submitted and locked
 * - effectsPlan(): what a FIRST submission changes elsewhere (devices, vehicle), as a list of steps the service runs
 *   inside one transaction (the old portal ran them one by one from the browser).
 */
import { INSTALL_TYPES } from "@/modules/ds/fleet/derive";

export const moduleOf = (type: string) => (INSTALL_TYPES.includes(type) ? "Installation" : "Service");

/** Evidence categories a submission needs (legacy forms.js:111 reqEvidence). */
export function reqEvidence(d: { tampering: string[] }) {
  const r = ["Before", "After"];
  if (d.tampering.length) r.push("Tampering Evidence");
  return r;
}

/**
 * A record of the past only: it never changes where a device is today, and is not billed. Imported rows are not asked
 * for the pictures and signatures of a visit either.
 */
export const isHistory = (extra: unknown) => (extra as { history?: unknown } | null)?.history === true;
export const isFromList = (extra: unknown) => isHistory(extra) || !!(extra as { importBatch?: unknown } | null)?.importBatch;

export type RecordDraft = {
  /** Typed in or imported from an old list: there may be no pictures, owner or technician. */
  fromList?: boolean;
  type: string;
  vid: string | null;
  device: string | null;
  newDevice: string | null;
  techName: string | null;
  /** "" = not chosen yet. Undefined = not asked (old records). */
  deviceOwner?: string | null;
  tampering: string[];
  sig: { tech?: string | null; customer?: string | null } | null;
  correction: unknown;
  hasLinks: boolean;
  /** Evidence categories present on the record. */
  evidenceCats: string[];
};

/** legacy forms.js:183-192 validate() */
export function validate(d: RecordDraft, vehicleExists: boolean): string[] {
  const errs: string[] = [];
  if (!vehicleExists) errs.push("Select a vehicle from the fleet");
  if ((d.type === "New Installation" || d.type === "Reinstallation") && !d.device)
    errs.push("Choose the device to install");
  if (!d.fromList && d.deviceOwner === "" && ["New Installation", "Reinstallation", "Device Replacement"].includes(d.type))
    errs.push("Choose who owns the device (the client's inventory or Core9)");
  if ((d.type === "Device Removal" || d.type === "Device Replacement") && !d.device)
    errs.push("Choose the device being removed");
  if (d.type === "Device Replacement" && !d.newDevice) errs.push("Choose the replacement device");
  if (d.fromList) return errs;
  for (const c of reqEvidence(d))
    if (!d.evidenceCats.includes(c) && !(d.correction && d.hasLinks))
      errs.push(`Add at least one ${c.toLowerCase()} file`);
  // The signed delivery challan is photographed at the visit (a correction of an older record may not have one).
  if (!d.correction && !d.evidenceCats.includes("Delivery challan")) errs.push("Add a photo of the delivery challan");
  if (!d.sig?.tech && !d.correction) errs.push("Technician signature is required");
  if (!d.sig?.customer && !d.correction) errs.push("Customer signature is required");
  if (!d.techName) errs.push("Enter the technician name");
  return errs;
}

export type Step =
  | { kind: "ensureDevice"; serial: string; reason: string; ownership?: string }
  | { kind: "owner"; serial: string; ownership: string; reason: string }
  | { kind: "move"; serial: string; to: string; vid: string | null; reason: string; event: string }
  | { kind: "vehicle"; changes: Record<string, unknown>; action: string; reason: string };

export type EffectsContext = {
  vehicle: { id: string; inFleet: boolean; hw: Record<string, boolean | null | undefined> } | null;
  /** DriveSense devices installed on the vehicle now (derived). */
  installedOnVehicle: { serial: string; type: string }[];
  /** Device has history (lifecycle events, or a portal move to Installed) → a reinstall. */
  hasHistory: (serial: string) => boolean;
};

export type SubmittedRecord = {
  type: string;
  vid: string | null;
  plate: string | null;
  date: string | null;
  device: string | null;
  newDevice: string | null;
  removeTo: string | null;
  leaving: boolean;
  hwCheck: Record<string, string>;
  /** Ownership of the device being fitted (device on an installation, newDevice on a replacement). */
  deviceOwner?: string | null;
};

/** legacy forms.js:208-219 applyEffects(), as a plan. */
export function effectsPlan(d: SubmittedRecord, ctx: EffectsContext): Step[] {
  const why = `${d.type} on ${d.plate} (${d.date})`;
  const v = ctx.vehicle;
  const steps: Step[] = [];
  if (d.type === "New Installation" || d.type === "Reinstallation") {
    if (d.device) {
      steps.push({
        kind: "ensureDevice",
        serial: d.device,
        reason: `Registered during ${why}`,
        ...(d.deviceOwner ? { ownership: d.deviceOwner } : {}),
      });
      if (d.deviceOwner)
        steps.push({ kind: "owner", serial: d.device, ownership: d.deviceOwner, reason: `Owner set during ${why}` });
      for (const old of ctx.installedOnVehicle.filter((x) => x.serial !== d.device && x.type === "DriveSense Device"))
        steps.push({
          kind: "move",
          serial: old.serial,
          to: "Removed",
          vid: null,
          reason: `Replaced during ${why}`,
          event: "Removed",
        });
      const before = ctx.hasHistory(d.device);
      steps.push({
        kind: "move",
        serial: d.device,
        to: "Installed",
        vid: d.vid,
        reason: why,
        event: before || d.type === "Reinstallation" ? "Reinstalled" : "Installed",
      });
    }
    if (v && !v.inFleet)
      steps.push({
        kind: "vehicle",
        changes: { status: "Active", created: true },
        action: "Added vehicle to the fleet",
        reason: why,
      });
  } else if (d.type === "Device Removal") {
    if (d.device)
      steps.push({
        kind: "move",
        serial: d.device,
        to: d.removeTo || "Removed",
        vid: null,
        reason: why,
        event: d.removeTo || "Removed",
      });
    if (d.leaving && v)
      steps.push({
        kind: "vehicle",
        changes: { status: "Permanently Uninstalled" },
        action: "Marked permanently uninstalled",
        reason: why,
      });
  } else if (d.type === "Device Replacement") {
    if (d.newDevice) {
      steps.push({
        kind: "ensureDevice",
        serial: d.newDevice,
        reason: `Registered during ${why}`,
        ...(d.deviceOwner ? { ownership: d.deviceOwner } : {}),
      });
      if (d.deviceOwner)
        steps.push({ kind: "owner", serial: d.newDevice, ownership: d.deviceOwner, reason: `Owner set during ${why}` });
    }
    if (d.device)
      steps.push({
        kind: "move",
        serial: d.device,
        to: d.removeTo || "Awaiting Repair",
        vid: null,
        reason: why,
        event: d.removeTo || "Awaiting Repair",
      });
    if (d.newDevice)
      steps.push({
        kind: "move",
        serial: d.newDevice,
        to: "Installed",
        vid: d.vid,
        reason: why,
        event: "Installed (replacement)",
      });
  }
  if (v) {
    const hw: Record<string, boolean> = {};
    for (const [k, val] of Object.entries(d.hwCheck ?? {})) {
      const ok = val === "OK" || val === "Replaced";
      if (!!v.hw?.[k] !== ok) hw[k] = ok;
    }
    if (Object.keys(hw).length)
      steps.push({
        kind: "vehicle",
        changes: { hw },
        action: "Updated installed hardware",
        reason: `Hardware check during ${why}`,
      });
  }
  return steps;
}

/**
 * Where a device ends up when it moves (legacy core.js:232-236 moveDevice): fitted devices are "Installed in vehicle",
 * scrapped ones "Scrapped", and a device leaving a vehicle goes back to the Core9 store.
 */
export function moveTarget(
  current: { stage: string | null; vid: string | null; location: string | null },
  to: string,
  o: { vid?: string | null; location?: string | null },
) {
  const vid = o.vid !== undefined ? o.vid : to === "Installed" || to === "Allocated" ? current.vid : null;
  const location =
    o.location ||
    (to === "Installed"
      ? "Installed in vehicle"
      : to === "Scrap"
        ? "Scrapped"
        : current.location === "Installed in vehicle"
          ? "Core9 store"
          : current.location);
  return { stage: to, vid: vid || null, location: location ?? null };
}
