/**
 * Non Dedicated (ND): where the dropdown data comes from (plants, vehicles, transporters).
 *
 * Holds the shared types and the DUMMY data. The live data comes from DriveSense (nd.drivesense.ts); nd.data.ts picks
 * one of the two. Plain TypeScript with no server imports, so a form can also use the types.
 */

export type NdSite = { code: string; name: string };

export type NdVehicle = {
  vehicleNo: string;
  site: string;
  transporter: string;
  deviceId: string;
  /** Live only: the DriveSense trip the vehicle is on. */
  trip?: { id: number; poNo: string | null; status: string | null; dispatchDate: string | null };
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

export type NdCheckKey = "ACCOUNT" | "ONLINE" | "DSM" | "ADAS" | "ANGLE" | "TIME" | "FLEET";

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
      fails: "FLEET",
      reason: "In Hetu the vehicle is in the fleet of Bismillah Transport, but the TMS trip says Shah Carriers",
      fix: "The Core9 team will move the vehicle to the right fleet in Hetu.",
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
      fails: "TIME",
      reason: "The device clock is 47 minutes behind",
      fix: "Restart the device so it takes the time from GPS.",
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
};

/** Plant names seen from the live source, so labels can be found without waiting for it. */
const knownSites = new Map<string, string>();
export function rememberSites(sites: NdSite[]) {
  for (const s of sites) knownSites.set(s.code, s.name);
}

/** The plant name for a code (the code itself when unknown). Synchronous, for labels. */
export const siteName = (code: string) =>
  knownSites.get(code) ?? ND_SITES.find((s) => s.code === code)?.name ?? code;
