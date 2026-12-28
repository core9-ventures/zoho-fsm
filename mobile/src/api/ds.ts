import { http, requestBlob } from "./http";

/**
 * DriveSense (Office › DriveSense): the phone's calls to /api/v1/ds/m/... (server: src/modules/ds/mobile). The shapes
 * below mirror mobile.service.ts; the files (Excel, PDF) come from the website's own download routes.
 */

export type DsPaged<T> = { items: T[]; totalCount: number; page: number; pageSize: number };
type Q = Record<string, string | number | undefined>;

export type DsMe = {
  name: string;
  role: string;
  core9: boolean;
  clients: { id: string; key: string; name: string }[];
  client: { id: string; name: string; tag: string };
  fleets: { label: string; value: string; fleets: { label: string; value: string }[] }[];
  picked: string[];
  pages: string[];
  can: { write: boolean; export: boolean; billing: boolean; users: boolean };
};

export type DsTone = "" | "g" | "a" | "r";
export type DsTile = { key: string; label: string; value: string | number; hint: string; to: string | null; tone: DsTone };
export type DsDashboard = { quarter: string; main: DsTile[]; more: DsTile[] };

export type DsVehicleRow = {
  code: string;
  plate: string;
  client: string | null;
  fleet: string | null;
  transporter: string | null;
  region: string | null;
  city: string | null;
  fleetStatus: string;
  rag: "" | "g" | "a" | "r";
  lastService: string | null;
  nextDue: string | null;
  devices: string[];
  tamperCount: number;
  svcNote?: string | null;
};
export type DsFleetPage = DsPaged<DsVehicleRow> & { regions: string[]; fleetTypes: string[] };
export type DsVehicle = DsVehicleRow & {
  installDate: string | null;
  svcNote: string | null;
  profile: string | null;
  archived: boolean;
  hardware: { name: string; on: boolean | null }[];
  deviceList: { serial: string; type: string | null; stage: string | null }[];
  events: { date: string; kind: string; title: string; tags: string[]; note: string }[];
};

export type DsDeviceRow = {
  serial: string;
  type: string | null;
  stage: string | null;
  plate: string | null;
  vid: string | null;
  place: string | null;
  client: string | null;
};
export type DsDevicesPage = DsPaged<DsDeviceRow> & { types: string[]; stages: string[] };
export type DsDevice = {
  serial: string;
  type: string | null;
  stage: string | null;
  plate: string | null;
  vid: string | null;
  store: string | null;
  location: string | null;
  ownership: string | null;
  moves: {
    id: string;
    at: string;
    by: string | null;
    from: string | null;
    to: string | null;
    plate: string | null;
    reason: string | null;
    vendor: string | null;
    location: string | null;
  }[];
};
export type DsInventory = {
  total: number;
  cats: { label: string; count: number; to: string; byType: { type: string; count: number }[] }[];
  stores: { store: string; count: number }[];
};

export type DsServiceSummary = {
  quarter: string;
  due: number;
  serviced: number;
  toDo: number;
  missed: number;
  completionPct: number;
  redo: number;
  cases: number | null;
};
export type DsVisit = {
  code: string;
  vid: string | null;
  plate: string | null;
  date: string | null;
  type: string;
  status: string | null;
  tech: string | null;
  role: string | null;
  tampering: string[];
  photos: number;
};
export type DsCase = {
  id: string;
  vid: string | null;
  plate: string | null;
  date: string;
  source: string;
  status: string;
  tampering: string[];
  photos: number;
};

export type DsActivityItem = {
  id: string;
  at: string;
  who: string;
  area: string;
  action: string;
  label: string;
  reason: string | null;
  changes: { field: string; from: string; to: string }[];
  moreChanges: number;
};
export type DsActivityPage = DsPaged<DsActivityItem> & { today: number; week: number };

export type DsInvoicing = {
  acts: { value: string; label: string }[];
  act: string;
  quarters: { value: string; label: string }[];
  quarter: string;
  quarterLabel: string;
  total: number;
  withChallan: number;
  billed: number;
  shown: number;
  rows: {
    key: string;
    vid: string;
    plate: string;
    fleet: string | null;
    transporter: string | null;
    activity: string;
    visits: string;
    device: string | null;
    challan: boolean;
    billed: string | null;
  }[];
};

export type DsReport = { key: string; title: string; head: string[]; rows: (string | number | null)[][]; totalRows: number };

export type DsPerson = {
  id: string;
  name: string;
  email: string;
  role: string;
  roleTitle: string | null;
  active: boolean;
  mustChangePassword: boolean;
  lastLogin: string | null;
  clients: string[];
  fleets: string[];
  transporters: string[];
  perms: string[];
  manageable: boolean;
};

const m = (path: string) => `/ds/m${path}`;

export const dsApi = {
  /** null: signed in, but no DriveSense client ticked for this person. */
  me: () => http.get<DsMe | null>(m("/me")),
  dashboard: () => http.get<DsDashboard>(m("/dashboard")),
  fleet: (q: Q) => http.get<DsFleetPage>(m("/fleet"), q),
  vehicle: (code: string) => http.get<DsVehicle>(m(`/fleet/${encodeURIComponent(code)}`)),
  devices: (q: Q) => http.get<DsDevicesPage>(m("/devices"), q),
  device: (serial: string) => http.get<DsDevice>(m(`/devices/${encodeURIComponent(serial)}`)),
  inventory: () => http.get<DsInventory>(m("/inventory")),
  service: () => http.get<DsServiceSummary>(m("/service")),
  serviceVehicles: (q: Q) => http.get<DsPaged<DsVehicleRow>>(m("/service/vehicles"), q),
  serviceVisits: (q: Q) => http.get<DsPaged<DsVisit>>(m("/service/visits"), q),
  serviceCases: (q: Q) => http.get<DsPaged<DsCase> & { statuses?: string[] }>(m("/service/cases"), q),
  activity: (q: Q) => http.get<DsActivityPage>(m("/activity"), q),
  invoicing: (q: Q) => http.get<DsInvoicing>(m("/invoicing"), q),
  reports: () => http.get<{ key: string; title: string }[]>(m("/reports")),
  report: (key: string) => http.get<DsReport>(m(`/reports/${key}`)),
  users: (q: Q) => http.get<DsPaged<DsPerson>>(m("/users"), q),
  person: (id: string) => http.get<DsPerson>(m(`/users/${id}`)),
  setActive: (id: string, on: boolean) => http.post<DsPerson>(m(`/users/${id}/active`), { on }),
  resetPassword: (id: string) => http.post<{ email: string; password: string }>(m(`/users/${id}/password`)),

  // Files, from the website's own download routes.
  reportFile: (key: string) => requestBlob(`/ds/reports/${key}`, { format: "xlsx" }),
  billingList: (q: string, act: string, open: boolean) => requestBlob("/ds/billing/list", { q, act, open: open ? 1 : undefined }),
  billingChallans: (q: string, act: string, open: boolean) =>
    requestBlob("/ds/billing/challans", { q, act, open: open ? 1 : undefined }),
};
