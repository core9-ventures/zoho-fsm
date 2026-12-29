/**
 * Inventory bot, the pure part (unit-tested): what to do with each device on an uploaded list of devices that were sold
 * to the client and are not in use, and which spare fits which vehicle that waits for a device.
 */
/** `inUse`: the list says it is on a vehicle (`car`). Without a place in the list: not in use. */
export type ListRow = { serial: string; soldOn: string; inUse?: boolean; car?: string };
export type SavedList = { file: string; at: string; by: string; rows: ListRow[] };
/** The client's setting the open list is kept in. The daily job reads it too. */
export const LIST_KEY = "inventory_bot_list";

/** What the register says now. `place`: this client's register, Core9's own installation stock, or another client's. */
export type KnownDevice = {
  place: "client" | "stock" | "other";
  stage: string | null;
  vid: string | null;
  plate: string | null;
  owner: string | null;
  location: string | null;
  /** Is the vehicle it is on online? null: not known. */
  online: boolean | null;
  /** The other client that has it. */
  client?: string;
};

/** OWNER: it stays where it is, only the owner changes. */
export type Step = "OWNER" | "ADD" | "TAKE" | "UPDATE" | "DONE" | "OFF" | "ASK" | "CHECK";
export type PlanRow = ListRow & { step: Step; why: string; plate: string | null };
/** Done together with one Approve. The rest is decided per device. */
export const READY: readonly Step[] = ["ADD", "TAKE", "UPDATE"];

export function planRow(row: ListRow, d: KnownDevice | undefined, own: string, store: string): PlanRow {
  const as = (step: Step, why: string): PlanRow => ({ ...row, step, why, plate: d?.plate ?? row.car ?? null });
  const same = (s: string | null | undefined) => (s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!d) return row.inUse ? as("CHECK", "On a vehicle in your list, but not in the records") : as("ADD", "New: will be registered");
  if (d.place === "other") {
    if (d.stage !== "Installed") return as("CHECK", `Registered for ${d.client ?? "another client"}`);
    return d.owner === own ? as("DONE", "Already right") : as("OWNER", `In use at ${d.client ?? "another client"}`);
  }
  if (row.inUse) {
    if (d.stage !== "Installed") return as("CHECK", "On a vehicle in your list, but not in the records");
    if (row.car && d.plate && same(row.car) !== same(d.plate)) return as("CHECK", `On ${row.car} in your list`);
    return d.owner === own ? as("DONE", "Already right") : as("OWNER", `Owner ${d.owner || "not recorded"} to ${own}`);
  }
  if (d.stage === "Scrap") return as("CHECK", "Marked as scrap");
  if (d.stage === "Installed" || (d.place === "stock" && d.vid)) {
    if (d.place === "stock") return as("CHECK", "In use on an FSM installation");
    if (d.online) return as("ASK", "Its vehicle is online, so it may be in use");
    return d.online === null ? as("ASK", "Shown on a vehicle, and not known if that is online") : as("OFF", "Shown on a vehicle that is offline");
  }
  if (d.stage === "Allocated") return as("ASK", "Reserved for a vehicle");
  if (d.place === "stock") return as("TAKE", "Leaves the Core9 stock");
  const change = [d.owner !== own && `owner ${d.owner || "not recorded"} to ${own}`, d.location !== store && `place ${d.location || "not recorded"} to ${store}`];
  const what = change.filter(Boolean).join(", ");
  return what ? as("UPDATE", what[0].toUpperCase() + what.slice(1)) : as("DONE", "Already right");
}

/** The rows of a file: without a number left out, each device once. */
export function cleanRows(rows: ListRow[]): ListRow[] {
  const seen = new Map<string, ListRow>();
  for (const r of rows) if (r.serial && !seen.has(r.serial)) seen.set(r.serial, r);
  return [...seen.values()];
}

/** "Device Location" of a list: "Installed in Vehicle" is in use, "UL Inventory" is not. Empty: not said. */
export const inUseAt = (place: string): boolean | undefined => (place.trim() ? /install|vehicle|in use/i.test(place) && !/\bnot\b|uninstall/i.test(place) : undefined);

/** Lists typed by hand hold numbers such as ",9671520000001". */
export const cleanSerial = (s: string) => s.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, "").slice(0, 60);

/** One spare for each waiting vehicle: the client's own first, then the others. */
export function matchSpares<V extends { id: string }, S extends { serial: string; owner: string | null }>(waiting: V[], spares: S[], own: string) {
  const order = [...spares].sort((a, b) => Number(b.owner === own) - Number(a.owner === own) || a.serial.localeCompare(b.serial));
  return waiting.slice(0, order.length).map((vehicle, i) => ({ vehicle, spare: order[i] }));
}
