import { describe, expect, it } from "vitest";
import { DEFAULT_DESIGN, isDesign, plainFor } from "@/lib/ds/design";

describe("design", () => {
  it("is futuristic for the office unless someone chose another", () => {
    expect(DEFAULT_DESIGN).toBe("future");
    expect(isDesign("classic")).toBe(true);
    expect(isDesign("neon")).toBe(false);
    for (const role of ["SUPER_ADMIN", "ADMIN", "DISPATCHER", "MASTER_ADMIN", "VIEWER", "CUSTOMER"]) expect(plainFor(role, null)).toBe(false);
  });

  it("is plain for people in the field, and for an admin in the Tech view", () => {
    for (const role of ["TECHNICIAN", "GATE_STAFF", "STANDARD_USER"]) expect(plainFor(role, null)).toBe(true);
    expect(plainFor("ADMIN", "tech")).toBe(true);
    expect(plainFor("ADMIN", "admin")).toBe(false);
  });
});
