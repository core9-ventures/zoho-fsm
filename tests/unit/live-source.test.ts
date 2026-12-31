/** Each client's vehicles are asked for at that client's own Hetu, never at another one. */
import { describe, expect, it, vi } from "vitest";

const clientHetu = vi.hoisted(() => vi.fn((key: string) => (key === "mg" ? null : { name: key })));
vi.mock("@/modules/ds/integrations/hetu-clients", () => ({ clientHetu }));
vi.mock("@/modules/nd/nd.drivesense", () => ({ hetuNow: () => ({ name: "nd" }) }));

import { hetuOf } from "@/modules/tower/live.source";

describe("the Hetu of a client", () => {
  it("is its own one, and none when that is not connected", () => {
    const of = (legacyId: string | null, id = "x") => (hetuOf({ id, legacyId }) as unknown as { name: string } | null)?.name ?? null;
    expect(["ul", "al", "kkc", "haq"].map((c) => of(c))).toEqual(["ul", "ul", "ul", "ul"]);
    expect(of("ne")).toBe("ne");
    expect(of(null, "ne")).toBe("ne");
    expect(of("mg")).toBeNull();
    expect(of("nd")).toBe("nd");
    expect(of("poc")).toBeNull();
    expect(of(null, "new-client")).toBeNull();
  });
});
