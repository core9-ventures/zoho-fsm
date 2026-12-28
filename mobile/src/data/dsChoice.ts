/**
 * Which DriveSense client and fleets the phone is looking at (the website keeps these in cookies). Sent with every
 * /ds/ call as X-Ds-Client and X-Ds-Fleet; the server ignores a client or fleet this person may not see.
 */
const CLIENT = "fs.ds.client";
const FLEET = "fs.ds.fleet";

const read = (k: string) => {
  try {
    return localStorage.getItem(k) ?? "";
  } catch {
    return "";
  }
};
const write = (k: string, v: string) => {
  try {
    if (v) localStorage.setItem(k, v);
    else localStorage.removeItem(k);
  } catch {
    /* private mode: the choice lasts until the app closes */
  }
};

export const dsChoice = {
  client: () => read(CLIENT),
  /** Fleet ticks joined with "|" (the server's FLEET_SEP); empty = all fleets. */
  fleets: () => read(FLEET),
  setClient: (id: string) => {
    write(CLIENT, id);
    // Another client opens on all of its fleets.
    write(FLEET, "");
  },
  setFleets: (ticks: string[]) => write(FLEET, ticks.join("|")),
  headers(): Record<string, string> {
    const h: Record<string, string> = {};
    const c = read(CLIENT);
    if (c) h["X-Ds-Client"] = c;
    h["X-Ds-Fleet"] = read(FLEET);
    return h;
  },
};
