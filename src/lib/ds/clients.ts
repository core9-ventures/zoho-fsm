/**
 * What differs between Core9's clients (old portal: config/clients.json). Safe in the browser. The clients a person may
 * open come from the database; this only holds each one's names and choices. A client not listed here still works, with
 * the general choices.
 */
type ClientInfo = {
  name: string;
  shortName: string;
  /** Short word for "this client's own", next to "Core9". */
  tag: string;
  /** How the client's own devices are marked in the register. */
  ownDevices: string;
  fleetTypes: string[];
  /** Fleet type of a vehicle added from a visit, when the client has an obvious one. */
  newVehicleFleet: string;
};

const GENERAL = { ownDevices: "Client-owned", fleetTypes: ["Primary", "Secondary", "Pool Car"], newVehicleFleet: "" };

export const KNOWN_CLIENTS: Record<string, ClientInfo> = {
  ul: {
    ...GENERAL,
    name: "Unilever Pakistan",
    shortName: "Unilever",
    tag: "UL",
    ownDevices: "Unilever-owned",
    fleetTypes: ["Primary", "Secondary", "Pool Car", "UPFL"],
    newVehicleFleet: "Primary",
  },
  mg: {
    ...GENERAL,
    name: "Magnum (Wall's) Pakistan",
    shortName: "Magnum (Wall's)",
    tag: "Magnum",
  },
  /** The new installation project (Hetu's POC group): a client of its own until each vehicle moves to its fleet. */
  poc: { ...GENERAL, name: "POC", shortName: "POC", tag: "POC" },
  ne: {
    ...GENERAL,
    name: "Nestlé Pakistan",
    shortName: "Nestlé",
    tag: "Nestlé",
    fleetTypes: ["Dedicated", "Non-Dedicated"],
  },
  al: { ...GENERAL, name: "Allied Logistics", shortName: "Allied Logistics", tag: "Allied" },
  kkc: { ...GENERAL, name: "KKC Pvt. Ltd.", shortName: "KKC", tag: "KKC" },
  haq: { ...GENERAL, name: "Haq Transport Network", shortName: "Haq Transport", tag: "Haq" },
};

export const CORE9_OWNED = "Core9-owned";

/** A client as the helpers accept it: a ref with its legacy key, a legacy key, or a registered Customer id. */
export type ClientKey = string | { id: string; key?: string | null };

/** Customer id -> legacy key, filled by lib/ds/auth.ts when it loads the clients (server side). */
const legacyKeys = new Map<string, string>();
export const registerClientKey = (customerId: string, key: string) => void legacyKeys.set(customerId, key);

/** The ds-job client id of a client ("ul"); a client with no legacy id resolves to its own id. */
export const keyOf = (c: ClientKey): string => {
  if (typeof c !== "string") return c.key || legacyKeys.get(c.id) || c.id;
  return KNOWN_CLIENTS[c] ? c : (legacyKeys.get(c) ?? c);
};
const infoOf = (c: ClientKey) => KNOWN_CLIENTS[keyOf(c)];

export const clientTag = (c: { id: string; name: string; key?: string | null }) => infoOf(c)?.tag ?? c.name;
export const clientShortName = (c: { id: string; name: string; key?: string | null }) => infoOf(c)?.shortName ?? c.name;
/** FSM had some clients as customers before ("Magnum" for Magnum (Wall's) Pakistan): the same name, short name or tag. */
export const isSameClient = (c: { id: string; name: string; shortName?: string | null; key?: string | null }, name: string) => {
  const plain = (s: string) => s.normalize("NFD").replace(/[^a-z0-9]/gi, "").toLowerCase();
  return !!plain(name) && [c.name, c.shortName ?? "", clientShortName(c), clientTag(c)].some((n) => plain(n) === plain(name));
};
export const ownDevices = (c: ClientKey) => infoOf(c)?.ownDevices ?? GENERAL.ownDevices;
/** The same on a device that is in use at another client: "Client-owned" would name the wrong client there. */
export const ownDevicesElsewhere = (c: { id: string; name: string; key?: string | null }) =>
  ownDevices(c) === GENERAL.ownDevices ? `${clientShortName(c)}-owned` : ownDevices(c);
export const fleetTypes = (c: ClientKey) => infoOf(c)?.fleetTypes ?? GENERAL.fleetTypes;
export const newVehicleFleet = (c: ClientKey) => infoOf(c)?.newVehicleFleet ?? GENERAL.newVehicleFleet;

/** Ownership choices on a device of this client. */
export const ownershipOptions = (c: ClientKey) => [ownDevices(c), CORE9_OWNED, "Leased", "Transporter-owned"];

/** Who can own a device being fitted at a visit: the client's inventory or Core9's own stock. */
export const deviceOwnerOptions = (c: { id: string; name: string; key?: string | null }) => [
  { value: ownDevices(c), label: `${clientTag(c)} inventory` },
  { value: CORE9_OWNED, label: "Core9" },
];
