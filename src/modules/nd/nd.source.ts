/**
 * Non Dedicated (ND): where the dropdown data comes from (plants, vehicles, transporters).
 *
 * Holds the shared types and the DUMMY data. The live data comes from DriveSense (nd.drivesense.ts); nd.data.ts picks
 * one of the two. Plain TypeScript with no server imports, so a form can also use the types.
 */

import type { NdDeviceReading } from "./nd.fixed";

/** One trip that really started. */
export type NdTripStart = { vehicleNo: string; deviceId: string; site: string | null; at: Date };

export type NdSite = { code: string; name: string };

export type NdVehicle = {
  vehicleNo: string;
  site: string;
  transporter: string;
  deviceId: string;
  /** Live only: the DriveSense trip the vehicle is on. */
  trip?: {
    id: number;
    poNo: string | null;
    status: string | null;
    dispatchDate: string | null;
    /** When the trip started (In Progress), or was dispatched: Pakistan time "YYYY-MM-DD HH:mm:ss". */
    startedAt?: string | null;
  };
  /** Dummy only: how the dummy vehicle test goes (see nd.bot.ts). */
  dummy?: {
    /** The check that fails. */
    fails: NdCheckKey;
    reason: string;
    fix: string;
    /** The try on which the problem is fixed (2 = passes on "check again"); none = never, so it is escalated. */
    fixedOnTry?: number;
  };
};

export type NdCheckKey = "ACCOUNT" | "ONLINE" | "DSM" | "ADAS" | "ANGLE";

/** The plants (also used by the Users form to give gate staff their plant). */
export const ND_SITES: NdSite[] = [
  { code: "SKP", name: "Sheikhupura (SKP)" },
  { code: "KBF", name: "Kabirwala (KBF)" },
  { code: "ISB/PSW", name: "Islamabad / Peshawar (ISB/PSW)" },
];

const VEHICLES: NdVehicle[] = [
  { vehicleNo: "GLTE-512", site: "SKP", transporter: "Al-Madina Goods", deviceId: "MDVR-10421" },
  {
    vehicleNo: "COR-2601",
    site: "SKP",
    transporter: "Faisal Movers Logistics",
    deviceId: "MDVR-10422",
    dummy: {
      fails: "DSM",
      reason: "The DSM alert came with 2 of 4 attachments",
      fix: "Check the DSM camera cable and SD card.",
      fixedOnTry: 2,
    },
  },
  {
    vehicleNo: "JW-3541",
    site: "SKP",
    transporter: "Faisal Movers Logistics",
    deviceId: "MDVR-10423",
    dummy: {
      fails: "ANGLE",
      reason: "The road camera points too low",
      fix: "Turn the road camera up so the road and the horizon are both in view.",
    },
  },
  { vehicleNo: "LES-7788", site: "SKP", transporter: "Daewoo Logistics", deviceId: "MDVR-10424" },
  { vehicleNo: "TLC-145", site: "KBF", transporter: "Bismillah Transport", deviceId: "MDVR-20111" },
  {
    vehicleNo: "MNA-902",
    site: "KBF",
    transporter: "Bismillah Transport",
    deviceId: "MDVR-20112",
    dummy: {
      fails: "ONLINE",
      reason: "The vehicle has been offline for 3 hours",
      fix: "Turn the ignition on and check the SIM has balance.",
      fixedOnTry: 2,
    },
  },
  {
    vehicleNo: "KHI-4410",
    site: "KBF",
    transporter: "Shah Carriers",
    deviceId: "MDVR-20113",
    dummy: {
      fails: "ADAS",
      reason: "No Forward Collision alert in the test window",
      fix: "Drive slowly towards a vehicle or wall to make a Forward Collision alert.",
      fixedOnTry: 3,
    },
  },
  { vehicleNo: "RIK-330", site: "ISB/PSW", transporter: "Khyber Freight", deviceId: "MDVR-30201" },
  {
    vehicleNo: "PSH-1207",
    site: "ISB/PSW",
    transporter: "Khyber Freight",
    deviceId: "MDVR-30202",
    dummy: {
      fails: "DSM",
      reason: "The newest DSM alert has 2 of 4 videos",
      fix: "Wait a few minutes for the videos to upload, then check again.",
      fixedOnTry: 2,
    },
  },
  { vehicleNo: "IDS-561", site: "ISB/PSW", transporter: "Margalla Logistics", deviceId: "MDVR-30203" },
];

/** "glte 512" and "GLTE-512" are the same vehicle. */
export const vehicleKey = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** The dummy data source (used when DriveSense is not set up, and by the tests and the demo seed). */
export const dummySource = {
  async sites(): Promise<NdSite[]> {
    return ND_SITES;
  },
  async vehicles(site?: string): Promise<NdVehicle[]> {
    return site ? VEHICLES.filter((v) => v.site === site) : VEHICLES;
  },
  async vehicle(vehicleNo: string): Promise<NdVehicle | undefined> {
    const key = vehicleKey(vehicleNo);
    return VEHICLES.find((v) => vehicleKey(v.vehicleNo) === key);
  },
  async transporters(): Promise<string[]> {
    return [...new Set(VEHICLES.map((v) => v.transporter))].sort();
  },
  /** Dummy trips on the road: every other vehicle, started 2 to 9 hours ago. */
  async runningVehicles(site?: string): Promise<NdVehicle[]> {
    return RUNNING.filter((v) => !site || v.site === site).map((v, i) => ({
      ...v,
      trip: { id: 900 + i, poNo: `PO-D${i + 1}`, status: "In Progress", dispatchDate: null, startedAt: pkAgo((2 + i) * 60) },
    }));
  },
  /** Dummy tamper alerts for the dummy trips on the road. */
  async tamperAlerts(vehicleNos: string[], alarmTypes: string[]): Promise<DummyAlert[]> {
    const plan: { vehicleNo: string; alarmType: string; name: string; minutesAgo: number; marked: boolean }[] = [
      { vehicleNo: "JW-3541", alarmType: "probeOcclusionAlarm", name: "Probe occlusion", minutesAgo: 25, marked: true },
      { vehicleNo: "JW-3541", alarmType: "probeOcclusionAlarm", name: "Probe occlusion", minutesAgo: 70, marked: false },
      { vehicleNo: "JW-3541", alarmType: "driverAnomaly", name: "Driver anomaly", minutesAgo: 95, marked: false },
      { vehicleNo: "MNA-902", alarmType: "driverAnomaly", name: "Driver anomaly", minutesAgo: 40, marked: false },
    ];
    return plan
      .filter((p) => vehicleNos.includes(p.vehicleNo) && alarmTypes.includes(p.alarmType))
      .map((p, i) => ({
        alarmNo: `D-${1000 + i}`,
        vehicleNo: p.vehicleNo,
        alarmType: p.alarmType,
        name: p.name,
        at: pkAgo(p.minutesAgo),
        subType: p.marked ? "Tampered" : null,
        location: "Lahore–Islamabad Motorway (M-2)",
      }));
  },
  /** Dummy newest alert per vehicle (any type): only the two vehicles with dummy tamper alerts have any. */
  async latestAlerts(vehicleNos: string[]): Promise<Map<string, string | null>> {
    const asked = new Set(vehicleNos.map(vehicleKey));
    const out = new Map<string, string | null>();
    for (const [v, minutesAgo] of [["JW-3541", 25], ["MNA-902", 40]] as const)
      if (asked.has(vehicleKey(v))) out.set(vehicleKey(v), pkAgo(minutesAgo));
    return out;
  },
  /** Dummy last positions: every vehicle reported 3 minutes ago, except PSH-1207 (3 hours ago, offline). */
  async lastPositions(vehicleNos: string[]): Promise<Map<string, Date | null>> {
    return new Map(
      vehicleNos.map((v) => [vehicleKey(v), new Date(Date.now() - (vehicleKey(v) === "PSH1207" ? 180 : 3) * 60_000)]),
    );
  },
  /** Dummy readings: COR-2601 offline 14 days, PSH-1207 45 days, TLC-145 never online, the others 3 minutes ago. */
  async deviceReadings(vehicleNos: string[]): Promise<Map<string, NdDeviceReading>> {
    const daysOff: Record<string, number> = { COR2601: 14, PSH1207: 45 };
    return new Map(
      vehicleNos.map((no): [string, NdDeviceReading] => {
        const key = vehicleKey(no);
        const v = VEHICLES.find((x) => vehicleKey(x.vehicleNo) === key);
        if (!v) return [key, { state: "not-found" }];
        if (key === "TLC145") return [key, { state: "never", deviceId: v.deviceId }];
        return [key, { state: "seen", at: new Date(Date.now() - (daysOff[key] ?? 0) * 86_400_000 - 3 * 60_000), deviceId: v.deviceId }];
      }),
    );
  },
  /** Dummy trips: every vehicle started one yesterday, except COR-2601 (14 days ago), PSH-1207 (45 days) and TLC-145 (none). */
  async tripsStarted(from: Date, to: Date): Promise<NdTripStart[]> {
    const daysAgo: Record<string, number> = { COR2601: 14, PSH1207: 45 };
    return VEHICLES.filter((v) => v.vehicleNo !== "TLC-145")
      .map((v) => ({ ...v, at: new Date(Date.now() - (daysAgo[vehicleKey(v.vehicleNo)] ?? 1) * 86_400_000) }))
      .filter((t) => t.at >= from && t.at <= to);
  },
  async plateOfDevice(deviceId: string): Promise<string | null> {
    return VEHICLES.find((v) => vehicleKey(v.deviceId) === vehicleKey(deviceId))?.vehicleNo ?? null;
  },};

type DummyAlert = { alarmNo: string; vehicleNo: string; alarmType: string; name: string; at: string; subType: string | null; location: string };

const RUNNING = VEHICLES.filter((_, i) => i % 2 === 0 || i === 5);

/** Pakistan time `minutes` ago, "YYYY-MM-DD HH:mm:ss". */
function pkAgo(minutes: number) {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Karachi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(new Date(Date.now() - minutes * 60_000));
}

/** Pakistan time now minus `minutes`, "YYYY-MM-DD HH:mm:ss" (also for the live source). */
export const pkTimeAgo = pkAgo;

/** Plant names seen from the live source, so labels can be found without waiting for it. */
const knownSites = new Map<string, string>();
export function rememberSites(sites: NdSite[]) {
  for (const s of sites) knownSites.set(s.code, s.name);
}

/** The plant name for a code (the code itself when unknown). Synchronous, for labels. */
export const siteName = (code: string) =>
  knownSites.get(code) ?? ND_SITES.find((s) => s.code === code)?.name ?? code;
