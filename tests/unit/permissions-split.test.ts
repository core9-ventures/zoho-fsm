import { describe, expect, it } from "vitest";
import { PERMISSIONS, permissionForApi, permissionForPage } from "@/lib/permissions";

describe("user rights for every module", () => {
  it("installations, device stock and the live map have their own rights", () => {
    for (const p of ["installations:view", "installations:delete", "devices:view", "devices:delete", "liveMap:view"])
      expect(PERMISSIONS).toContain(p);
    expect(permissionForPage("/installations/abc")).toBe("installations:view");
    expect(permissionForPage("/devices")).toBe("devices:view");
    expect(permissionForPage("/live-map")).toBe("liveMap:view");
  });

  it("deleting a record needs the module's delete right", () => {
    expect(permissionForApi("/api/v1/installations/abc", "DELETE")).toBe("installations:delete");
    expect(permissionForApi("/api/v1/devices/abc", "DELETE")).toBe("devices:delete");
    expect(permissionForApi("/api/v1/requests/abc", "DELETE")).toBe("requests:delete");
    expect(permissionForApi("/api/v1/invoices/abc", "DELETE")).toBe("invoices:delete");
    expect(permissionForApi("/api/v1/maintenance/abc", "DELETE")).toBe("maintenance:delete");
  });

  it("the office can open installation photos with only the installations right", () => {
    expect(permissionForApi("/api/v1/attachments/abc", "GET")).toContain("installations:view");
  });
});
