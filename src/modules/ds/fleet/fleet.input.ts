/**
 * Database rows → the plain shapes derive() works on (ISO date strings, old ids). Pure, so the round trip
 * "old data → importer rows → derive input" is unit-tested against derive() on the old data itself.
 */
import type { DeriveInput, DeviceIn, HwMap, MoveIn, RecordIn, TicketIn, VehicleIn } from "./derive";

/* eslint-disable @typescript-eslint/no-explicit-any -- Json columns */
type Json = any;

const iso = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : "");

export type VehicleRowIn = {
  code: string;
  plate: string;
  fleet: string | null;
  transporter: string | null;
  region: string | null;
  city: string | null;
  status: string | null;
  hw: Json;
  hwSet: Json;
  backRedo: string | null;
  installDate: Date | null;
  inRegister: boolean;
  created: boolean;
  archived: boolean;
  extra?: Json;
  /** Display-only fields, passed through untouched. */
  vehicleType?: string | null;
  make?: string | null;
  model?: string | null;
  year?: string | null;
  remarks?: string | null;
  sim?: string | null;
  archivedReason?: string | null;
};

export function vehicleIn(v: VehicleRowIn): VehicleIn {
  return {
    vehicleType: v.vehicleType ?? "",
    make: v.make ?? "",
    model: v.model ?? "",
    year: v.year ?? "",
    remarks: v.remarks ?? "",
    sim: v.sim ?? "",
    archivedReason: v.archivedReason ?? "",
    id: v.code,
    plate: v.plate,
    fleet: v.fleet ?? "",
    transporter: v.transporter ?? "",
    region: v.region ?? "",
    city: v.city ?? "",
    status: v.status ?? "",
    hw: (v.hw ?? {}) as HwMap,
    hwSet: (v.hwSet ?? {}) as HwMap,
    backRedo: v.backRedo ?? "",
    installDate: iso(v.installDate),
    inRegister: v.inRegister,
    created: v.created,
    archived: v.archived,
    svcExempt: !!v.extra?.svcExempt,
  };
}

export type DeviceRowIn = {
  serial: string;
  type: string;
  stage: string | null;
  vid: string | null;
  location: string | null;
  store: string | null;
  fromStore: string | null;
  archived: boolean;
  unconfirmed: boolean;
  /** Display-only fields, passed through untouched. */
  model?: string | null;
  ownership?: string | null;
  supplier?: string | null;
  notes?: string | null;
  imei?: string | null;
  sim?: string | null;
  installedOn?: string | null;
  repairVendor?: string | null;
  hw?: Json;
  purchaseDate?: Date | null;
  warrantyUntil?: Date | null;
};

export function deviceIn(d: DeviceRowIn): DeviceIn {
  return {
    model: d.model ?? "",
    ownership: d.ownership ?? "",
    supplier: d.supplier ?? "",
    notes: d.notes ?? "",
    imei: d.imei ?? "",
    sim: d.sim ?? "",
    installedOn: d.installedOn ?? "",
    repairVendor: d.repairVendor ?? "",
    hw: d.hw ?? {},
    purchaseDate: iso(d.purchaseDate),
    warrantyUntil: iso(d.warrantyUntil),
    serial: d.serial,
    type: d.type,
    stage: d.stage ?? "",
    vid: d.vid ?? "",
    location: d.location ?? "",
    store: d.store ?? "",
    fromStore: d.fromStore ?? "",
    archived: d.archived,
    unconfirmed: d.unconfirmed,
  };
}

export type RecordRowIn = {
  code: string;
  type: string;
  vid: string | null;
  plate: string | null;
  date: Date | null;
  status: string;
  techName: string | null;
  device: string | null;
  newDevice: string | null;
  tampering: string[];
  links: Json;
  locked: boolean;
  archived: boolean;
  voided: boolean;
  invoiceId: string | null;
  billing: Json;
  extra?: Json;
  /** The back-camera install rule reads these. */
  notes?: string | null;
  hwCheck?: Json;
  checks?: Json;
  updatedAt?: Date;
  updatedById?: string | null;
};

/**
 * `evidenceCount`: files attached to the record. Order among records on the same date follows the old portal: a
 * record's last edit time, which imported history does not have (0).
 */
export function recordIn(r: RecordRowIn, evidenceCount = 0): RecordIn {
  const missing: unknown[] = Array.isArray(r.extra?.evidenceMissing) ? r.extra.evidenceMissing : [];
  const updatedAt =
    r.updatedById && r.updatedAt
      ? r.updatedAt.getTime()
      : typeof r.extra?.legacyUpdatedAt === "number"
        ? r.extra.legacyUpdatedAt
        : 0;
  return {
    id: r.code,
    type: r.type,
    vid: r.vid ?? undefined,
    plate: r.plate ?? undefined,
    date: r.date ? iso(r.date) : undefined,
    status: r.status,
    techName: r.techName ?? undefined,
    device: r.device ?? undefined,
    newDevice: r.newDevice ?? undefined,
    tampering: r.tampering,
    evidence: [...missing, ...Array.from({ length: evidenceCount }, () => ({}))],
    links: (r.links ?? {}) as Record<string, string>,
    locked: r.locked,
    archived: r.archived,
    voided: r.voided,
    invoiceId: r.invoiceId,
    billing: r.billing ?? null,
    notes: r.notes ?? null,
    hwCheck: (r.hwCheck ?? null) as Record<string, unknown> | null,
    checks: (r.checks ?? null) as Record<string, unknown> | null,
    updatedAt,
    history: r.extra?.history === true,
  };
}

export type TicketRowIn = {
  code: string;
  date: Date;
  closed?: Date | null;
  status: string;
  plate: string | null;
  vid: string | null;
  tampering: string[];
  kind: string;
  parent: string | null;
};

export function ticketIn(t: TicketRowIn): TicketIn {
  return {
    id: t.code,
    date: iso(t.date),
    closed: t.closed ? iso(t.closed) : "",
    status: t.status,
    plate: t.plate ?? undefined,
    vid: t.vid ?? undefined,
    tampering: t.tampering,
    kind: t.kind,
    parent: t.parent ?? undefined,
  };
}

export const moveIn = (m: { serial: string; at: Date }): MoveIn => ({ serial: m.serial, at: m.at.getTime() });

export function buildDeriveInput(rows: {
  vehicles: VehicleRowIn[];
  devices: DeviceRowIn[];
  records: RecordRowIn[];
  tickets: TicketRowIn[];
  moves: { serial: string; at: Date }[];
  evidenceByRecord?: Map<string, number>;
  staffNames?: Record<string, string>;
  today: string;
  withBilling?: boolean;
}): DeriveInput {
  return {
    vehicles: rows.vehicles.map(vehicleIn),
    devices: rows.devices.map(deviceIn),
    records: rows.records.map((r) => recordIn(r, rows.evidenceByRecord?.get(r.code) ?? 0)),
    tickets: rows.tickets.map(ticketIn),
    moves: rows.moves.map(moveIn),
    staffNames: rows.staffNames,
    today: rows.today,
    withBilling: rows.withBilling,
  };
}
