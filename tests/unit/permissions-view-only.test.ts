import { describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/lib/auth";

vi.mock("@/auth", () => ({ auth: async () => null }));

import { requirePermission } from "@/lib/auth";
import { may, permissionForApi, type AppPermission } from "@/lib/permissions";

const user = (customRoleId: string | null, permissions: AppPermission[]) =>
  ({ role: "DISPATCHER", customRoleId, permissions }) as unknown as CurrentUser;
const viewer = user("role1", ["installations:view"]);

describe("a custom role with only View on installations", () => {
  it("sees the records but gets no buttons that change them", () => {
    expect(may(viewer, "installations:view")).toBe(true);
    for (const p of ["installations:create", "installations:edit", "installations:delete"] as const)
      expect(may(viewer, p)).toBe(false);
  });

  it("is refused by the server for every change, even without a button", () => {
    const calls: [string, string][] = [
      ["/api/v1/installations/abc", "PUT"],
      ["/api/v1/installations/abc", "DELETE"],
      ["/api/v1/installations/abc/hold", "POST"],
      ["/api/v1/installations/abc/files", "POST"],
      ["/api/v1/installations/abc/files/f1", "DELETE"],
    ];
    for (const [path, method] of calls)
      expect(() => requirePermission(viewer, permissionForApi(path, method)), `${method} ${path}`).toThrow();
    expect(() => requirePermission(viewer, permissionForApi("/api/v1/installations/abc", "GET"))).not.toThrow();
  });

  it("the Edit right and the built-in roles keep the buttons", () => {
    expect(may(user("role2", ["installations:view", "installations:edit"]), "installations:edit")).toBe(true);
    expect(may(user(null, []), "installations:edit")).toBe(true);
  });
});
