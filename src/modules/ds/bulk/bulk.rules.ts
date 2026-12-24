/**
 * Bulk import from a spreadsheet (legacy admin.js:141-198): six areas, required columns, row checks, duplicates.
 * Pure: the service gives it the parsed rows and what already exists.
 */
import { INSTALL_TYPES, REGIONS, SERVICE_TYPES, STAGES } from "@/modules/ds/fleet/derive";

export const IMPORT = {
  Fleet: [
    "Vehicle Number*",
    "Fleet Name",
    "Transporter*",
    "Region",
    "City",
    "Hardware Profile",
    "Vehicle Type",
    "Make",
    "Model",
    "Year",
  ],
  Devices: [
    "Serial Number*",
    "Device Type*",
    "Model",
    "Ownership Status",
    "Purchase Date",
    "Warranty Until",
    "Supplier",
    "Location",
    "Stage",
  ],
  Inventory: ["Serial Number*", "Move To Stage*", "Reason*", "Repair Vendor", "Location", "Allocate To Vehicle"],
  Installations: [
    "Vehicle Number*",
    "Activity Type*",
    "Date*",
    "Device Serial*",
    "New Device Serial",
    "Technician",
    "Notes",
  ],
  Services: ["Vehicle Number*", "Activity Type*", "Date*", "Technician", "Tampering", "Notes"],
  Transporters: ["Transporter*", "Region", "Contact Person", "Phone", "Email"],
} as const;
export type Area = keyof typeof IMPORT;
export const AREAS = Object.keys(IMPORT) as Area[];

const DEVICE_TYPES = ["DriveSense Device", "Front Camera", "Cabin Camera", "Third Camera", "Fourth Camera"];
const norm = (s: unknown) =>
  String(s ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");

export type ImportRow = Record<string, string> & { _row: string };
export type CheckedRow = { row: ImportRow; status: "Valid" | "Duplicate" | "Error"; issues: string[] };

export type Known = {
  vehicles: Set<string>; // plate ids
  devices: Set<string>; // serials
  transporters: Set<string>;
  profiles: Set<string>;
  /** "plateId|type|date" of existing records */
  records: Set<string>;
  /** Ownership choices of this client. */
  ownership: readonly string[];
};

/** legacy admin.js:175 toISO */
export function toISO(s: string) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10);
}

const keyOf = (area: Area, r: ImportRow) =>
  area === "Fleet"
    ? norm(r["Vehicle Number"])
    : area === "Devices" || area === "Inventory"
      ? String(r["Serial Number"] ?? "").trim()
      : area === "Transporters"
        ? String(r.Transporter ?? "").trim()
        : `${norm(r["Vehicle Number"])}|${r["Activity Type"]}|${r.Date}`;

/** Turn sheet rows (first row = headers, "*" stripped) into checked rows (legacy admin.js:157-173). */
export function checkRows(area: Area, table: unknown[][], known: Known): CheckedRow[] {
  const [head = [], ...body] = table;
  const keys = head.map((h) =>
    String(h ?? "")
      .replace("*", "")
      .trim(),
  );
  const cols = IMPORT[area];
  const seen = new Set<string>();
  return body.map((cells, i) => {
    const r = { _row: String(i + 2) } as ImportRow;
    keys.forEach((k, j) => (r[k] = String(cells[j] ?? "").trim()));
    const issues: string[] = [];
    for (const c of cols.filter((c) => c.endsWith("*")))
      if (!r[c.slice(0, -1)]) issues.push(`${c.slice(0, -1)} is required`);
    for (const dk of ["Date", "Purchase Date", "Warranty Until"])
      if (r[dk]) {
        const d = toISO(r[dk]);
        if (!d) issues.push(`${dk} is not a valid date`);
        else r[dk] = d;
      }
    // legacy validateImportRow
    const vid = norm(r["Vehicle Number"] || r["Allocate To Vehicle"]);
    if (area === "Fleet") {
      if (r.Region && !REGIONS.includes(r.Region)) issues.push(`Region must be one of ${REGIONS.join(", ")}`);
      if (r["Hardware Profile"] && !known.profiles.has(r["Hardware Profile"])) issues.push("Unknown hardware profile");
    }
    if (area === "Devices") {
      if (r["Device Type"] && !DEVICE_TYPES.includes(r["Device Type"])) issues.push("Unknown device type");
      if (r.Stage && !STAGES.filter((s) => s !== "Installed").includes(r.Stage))
        issues.push("Stage must be an inventory stage (not Installed)");
      if (r["Ownership Status"] && !known.ownership.includes(r["Ownership Status"]))
        issues.push("Unknown ownership status");
    }
    if (area === "Inventory") {
      if (!known.devices.has(r["Serial Number"])) issues.push("Device not found in registry");
      if (r["Move To Stage"] && !STAGES.filter((s) => s !== "Installed").includes(r["Move To Stage"]))
        issues.push("Invalid stage (installation needs an installation record)");
      if (r["Allocate To Vehicle"] && !known.vehicles.has(vid)) issues.push("Vehicle not found");
    }
    if (area === "Installations" || area === "Services") {
      if (r["Vehicle Number"] && !known.vehicles.has(vid)) issues.push("Vehicle not found in fleet");
      const types = area === "Installations" ? INSTALL_TYPES : SERVICE_TYPES;
      if (r["Activity Type"] && !types.includes(r["Activity Type"]))
        issues.push(`Activity type must be one of ${types.join(", ")}`);
      if (area === "Installations" && r["Activity Type"] === "Device Replacement" && !r["New Device Serial"])
        issues.push("New Device Serial is required for a replacement");
    }
    const key = keyOf(area, r);
    let dup = false;
    if (key && seen.has(key)) {
      dup = true;
      issues.push("Duplicate of an earlier row in this file");
    }
    seen.add(key);
    // legacy existsAlready
    if (!dup) {
      const exists =
        area === "Fleet" && known.vehicles.has(norm(r["Vehicle Number"]))
          ? "Vehicle already exists"
          : area === "Devices" && known.devices.has(r["Serial Number"])
            ? "Serial number already registered"
            : area === "Transporters" && known.transporters.has(r.Transporter)
              ? "Transporter already exists"
              : (area === "Installations" || area === "Services") &&
                  known.records.has(`${vid}|${r["Activity Type"]}|${r.Date}`)
                ? "A record with the same vehicle, activity and date already exists"
                : "";
      if (exists) {
        dup = true;
        issues.push(exists);
      }
    }
    const status: CheckedRow["status"] =
      issues.length && !dup
        ? "Error"
        : dup
          ? issues.some((x) => !/Duplicate|already/.test(x))
            ? "Error"
            : "Duplicate"
          : "Valid";
    return { row: r, status, issues };
  });
}
