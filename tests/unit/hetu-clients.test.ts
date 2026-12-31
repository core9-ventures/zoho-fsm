/** Each client's own Hetu: its token comes from that client's DriveSense database, never from another one. */
import { describe, expect, it } from "vitest";
import { CONNECTIONS } from "@/modules/connections/connections.defs";
import { clientHetuSettings } from "@/modules/ds/integrations/hetu-clients";

const magnumDb = { HETU_SQL_SERVER: "s", HETU_SQL_MAGNUM_USER: "u", HETU_SQL_MAGNUM_PASSWORD: "p", HETU_SQL_MAGNUM_DATABASE: "d" };

describe("Hetu per client", () => {
  it("needs the address and the client's own database, or an account of its own", () => {
    expect(clientHetuSettings("mg", magnumDb)).toBeNull();
    const url = { HETU_MG_API_URL: "https://h.test", HETU_UL_API_URL: "https://h.test" };
    expect(clientHetuSettings("mg", { ...magnumDb, ...url })?.token.kind).toBe("borrow");
    expect(clientHetuSettings("ul", { ...magnumDb, ...url })).toBeNull();
    expect(clientHetuSettings("ul", { ...url, HETU_UL_APP_CID: "id", HETU_UL_APP_SECRET: "s" })?.token.kind).toBe("login");
  });

  it("has a card for every client", () => {
    expect(CONNECTIONS.filter((c) => c.tokenOf).map((c) => [c.name, c.tokenOf])).toEqual([
      ["Hetu Nestlé Non Dedicated", "DriveSense Non Dedicated"],
      ["Hetu Unilever", "DriveSense Unilever"],
      ["Hetu Magnum", "DriveSense Magnum"],
      ["Hetu Nestlé Dedicated", "DriveSense Nestlé Dedicated"],
    ]);
  });
});
