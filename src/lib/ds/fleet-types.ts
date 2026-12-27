import { keyOf, type ClientKey } from "./clients";

/**
 * The type of a fleet, read from its DriveSense group name: "P BSL LH" is Primary, "S BSL KHI" Secondary, "PC HO" Pool
 * Car, "PC UPFL" UPFL (the rule of modules/ds/importer/fleet-export.ts). Nothing is stored: the box in the header
 * groups the fleets with it, and a ticked type stands for all of its fleets, new ones included.
 */
const ORDER = [
  "Primary",
  "Secondary",
  "Pool Car",
  "UPFL",
  "Dedicated",
  "Non-Dedicated",
  "Shift Vans",
  "Water DC",
  "POC",
  "Other",
];

export function fleetTypeOf(client: ClientKey, fleet: string): string {
  const name = fleet.replace(/_/g, " ").trim();
  if (ORDER.includes(name)) return name;
  if (/\bupfl\b/i.test(name)) return "UPFL";
  if (/shift ?vans?\b/i.test(name)) return "Shift Vans";
  if (/water ?dc\b/i.test(name)) return "Water DC";
  if (/\b(PC|pool|pool ?car)\b/i.test(name)) return "Pool Car";
  if (/^P\b|\bprimary\b|^emirates\b/i.test(name)) return "Primary";
  // "MS": Magnum's distributors, still in Unilever's register. In Magnum's own, every distributor is secondary.
  if (/^M?S\b|\bsecondary\b/i.test(name)) return "Secondary";
  return keyOf(client) === "mg" && !/\b(demo|reserved)\b/i.test(name) ? "Secondary" : "Other";
}

/** One client's fleets by type. `value` is what a tick stands for (on "All clients" it names the client too). */
export type FleetTree = {
  client: string;
  types: { label: string; value: string; fleets: { label: string; value: string }[] }[];
}[];

export function fleetsByType(client: ClientKey, fleets: readonly string[], value: (name: string) => string) {
  const types = new Map<string, string[]>();
  for (const f of fleets) types.set(fleetTypeOf(client, f), [...(types.get(fleetTypeOf(client, f)) ?? []), f]);
  return [...types]
    .sort(([a], [b]) => ORDER.indexOf(a) - ORDER.indexOf(b))
    .map(([type, own]) => ({
      label: type,
      value: value(type),
      // A fleet named like its type is the type itself.
      fleets: own.filter((f) => f !== type).map((f) => ({ label: f, value: value(f) })),
    }));
}
