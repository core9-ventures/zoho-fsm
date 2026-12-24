/**
 * The repair checklist (issue 16). One simple list per device instead of separate repair stages to juggle:
 * ☐ Removed from vehicle ☐ Sent for repair ☐ Repaired ☐ Back in stock (or ☐ Scrapped).
 * Ticking a box moves the device to the matching stage and records who and when (the move log); the last ticked box is the
 * device's stage, so Inventory and the Dashboard counters change on the same tick. Pure.
 */
export const REPAIR_STEPS = [
  { key: "removed", label: "Removed from vehicle", stage: "Awaiting Repair" },
  { key: "sent", label: "Sent for repair", stage: "Under Repair" },
  { key: "repaired", label: "Repaired", stage: "Repaired" },
  { key: "stock", label: "Back in stock", stage: "Available" },
] as const;
export const SCRAP_STEP = { key: "scrap", label: "Scrapped", stage: "Scrap" } as const;
export type RepairKey = (typeof REPAIR_STEPS)[number]["key"] | typeof SCRAP_STEP.key;

/** Stages that are one step of the checklist ("Removed" is the old name for Awaiting Repair). */
const CHAIN = ["Awaiting Repair", "Under Repair", "Repaired", "Available"];
const chainIndex = (stage: string | null | undefined) => (stage === "Removed" ? 0 : CHAIN.indexOf(stage ?? ""));
export const IN_REPAIR = ["Removed", "Awaiting Repair", "Under Repair", "Repaired"];

export type RepairMove = { to: string | null; from: string | null; byName: string | null; at: Date | string };
export type RepairStep = {
  key: RepairKey;
  label: string;
  stage: string;
  done: boolean;
  by: string | null;
  at: Date | string | null;
  /** The next box to tick. */
  canTick: boolean;
  /** The last ticked box can be taken back. */
  canUntick: boolean;
};

/**
 * What the checklist shows for a device: null when it is not in repair. `moves` are its stage moves, newest first.
 * A tick is only allowed in order (the next box), except Scrapped, which is open to any device that is in repair.
 */
export function repairChecklist(stage: string | null | undefined, moves: RepairMove[]) {
  const scrapped = stage === "Scrap";
  const idx = chainIndex(stage);
  const justFixed = stage === "Available" && moves[0]?.to === "Available" && moves[0]?.from === "Repaired";
  if (!scrapped && !IN_REPAIR.includes(stage ?? "") && !justFixed) return null;
  const last = (st: string) => moves.find((m) => m.to === st) ?? null;
  const steps: RepairStep[] = REPAIR_STEPS.map((s, i) => {
    const done = !scrapped && idx >= i;
    const m = done ? last(s.stage) : null;
    return {
      key: s.key,
      label: s.label,
      stage: s.stage,
      done,
      by: m?.byName ?? null,
      at: m?.at ?? null,
      canTick: !scrapped && idx === i - 1,
      canUntick: !scrapped && idx === i && i > 0,
    };
  });
  const sm = scrapped ? last("Scrap") : null;
  steps.push({
    key: SCRAP_STEP.key,
    label: SCRAP_STEP.label,
    stage: SCRAP_STEP.stage,
    done: scrapped,
    by: sm?.byName ?? null,
    at: sm?.at ?? null,
    canTick: !scrapped && IN_REPAIR.includes(stage ?? ""),
    canUntick: scrapped,
  });
  return { steps };
}

/** Stages a device fitted on a vehicle can be sent to with a Core9 device fitted in its place. */
export const SWAP_STAGES = ["Awaiting Repair", "Under Repair"] as const;

/** The Core9 device someone named when sending a vehicle's device for repair: "Core9 - 67151502", "Core 9 67151502". */
export function loanSerialOf(reason: string | null | undefined) {
  const m = /core\s*-?\s*9\D{0,30}?(\d{6,})/i.exec(String(reason ?? ""));
  return m ? m[1] : null;
}

export type LoanFit = { vid: string; oldSerial: string; newSerial: string; at: Date | string; reason: string };

/**
 * Vehicles whose device went for repair with a Core9 device named in the reason, where that device was never fitted:
 * the vehicle has no device now and the named one is not fitted anywhere. `moves` newest first. Pure.
 */
export function pendingLoanFits(
  moves: { serial: string; to: string | null; vid: string | null; reason: string | null; at: Date | string }[],
  devices: Record<string, { stage?: string | null; vid?: string | null } | undefined>,
  vehicleHasDevice: (vid: string) => boolean,
): LoanFit[] {
  const out: LoanFit[] = [];
  const seenOld = new Set<string>();
  const seenVid = new Set<string>();
  for (const m of moves) {
    if (seenOld.has(m.serial)) continue; // only the device's latest move counts
    seenOld.add(m.serial);
    if (!m.vid || !(SWAP_STAGES as readonly string[]).includes(m.to ?? "")) continue;
    const newSerial = loanSerialOf(m.reason);
    if (!newSerial || newSerial === m.serial || seenVid.has(m.vid)) continue;
    if (!IN_REPAIR.includes(devices[m.serial]?.stage ?? "")) continue; // back on a vehicle or in stock since
    if (vehicleHasDevice(m.vid) || devices[newSerial]?.stage === "Installed") continue;
    seenVid.add(m.vid);
    out.push({ vid: m.vid, oldSerial: m.serial, newSerial, at: m.at, reason: m.reason ?? "" });
  }
  return out;
}

/** The stage a device goes back to when its last tick is taken back. */
export function untickTarget(stage: string | null | undefined, lastFrom: string | null | undefined) {
  if (stage === "Scrap") return lastFrom && lastFrom !== "Scrap" ? lastFrom : "Awaiting Repair";
  const i = chainIndex(stage);
  return i > 0 ? CHAIN[i - 1] : null;
}
