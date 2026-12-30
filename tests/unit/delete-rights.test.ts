import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/lib/auth";

vi.mock("@/auth", () => ({ auth: async () => null }));

import { requirePermission } from "@/lib/auth";
import { isDelete, may, permissionForApi, type AppPermission } from "@/lib/permissions";

const user = (over: Partial<CurrentUser>) =>
  ({ role: "ADMIN", customRoleId: null, permissions: [], ...over }) as unknown as CurrentUser;

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? files(path.join(dir, d.name)) : [path.join(dir, d.name)],
  );

describe("who may delete", () => {
  const p: AppPermission = "customers:delete";

  it("nobody without the right, not even an Admin", () => {
    for (const role of ["ADMIN", "DISPATCHER"] as const) {
      expect(may(user({ role }), p)).toBe(false);
      expect(() => requirePermission(user({ role }), p)).toThrow(/Super Admin/);
    }
    // Everything else an Admin does is untouched.
    expect(() => requirePermission(user({}), "customers:edit")).not.toThrow();
  });

  it("the Super Admin, and the people they allow", () => {
    expect(() => requirePermission(user({ superAdmin: true }), p)).not.toThrow();
    expect(() => requirePermission(user({ role: "DISPATCHER", canDelete: true }), p)).not.toThrow();
  });

  it("a custom role needs both the right and its Delete tick", () => {
    const role = (permissions: AppPermission[], canDelete: boolean) => user({ customRoleId: "r1", permissions, canDelete });
    expect(may(role([p], false), p)).toBe(false);
    expect(may(role(["customers:view"], true), p)).toBe(false);
    expect(may(role([p], true), p)).toBe(true);
    expect(may(role([p], true), "assets:delete")).toBe(false);
  });

  it("a technician still takes a wrong photo off their own open job", () => {
    expect(() => requirePermission(user({ role: "TECHNICIAN" }), "field:delete")).not.toThrow();
  });
});

describe("no delete is left open", () => {
  it("every DELETE route of the office asks for the delete right", () => {
    const api = path.resolve("src/app/api/v1");
    const open = files(api)
      .filter((f) => f.endsWith("route.ts") && /export const DELETE\b/.test(readFileSync(f, "utf8")))
      .map((f) => `/api/v1/${path.relative(api, path.dirname(f)).split(path.sep).join("/")}`)
      .filter((url) => {
        const rule = permissionForApi(url.replace(/\[\w+\]/g, "x1"), "DELETE");
        return ![rule].flat().some((x) => x && isDelete(x as AppPermission));
      });
    expect(open.sort()).toEqual([
      "/api/v1/app/releases", // the platform's own page, not company data
      "/api/v1/field/installations/[id]", // a technician's own record that is still on hold
      "/api/v1/field/installations/[id]/files/[attachmentId]",
      "/api/v1/field/jobs/[id]/files/[attachmentId]",
      "/api/v1/nd/messages/[id]", // your own fresh message; the service checks the right for the rest
      "/api/v1/work-orders/[id]/schedule", // takes a job off the calendar, deletes nothing
    ]);
  });

  it("every delete action of the office asks for the delete right", () => {
    const open: string[] = [];
    for (const f of files(path.resolve("src/modules")).filter((x) => x.endsWith(".actions.ts"))) {
      const text = readFileSync(f, "utf8");
      for (const m of text.matchAll(/export async function ((?:delete|remove|discard)\w+)[\s\S]*?permission: "([^"]+)"/g))
        if (!isDelete(m[2] as AppPermission)) open.push(m[1]);
      const named = [...text.matchAll(/export async function (?:delete|remove|discard)\w+/g)].length;
      const checked = [...text.matchAll(/export async function (?:delete|remove|discard)\w+[^}]*?\{[\s\S]*?permission: "/g)].length;
      expect(checked, f).toBe(named);
    }
    expect(open.sort()).toEqual([
      "deleteJobFileAction",
      "deleteJobIssueAction",
      "deleteMyInstallationFileAction",
      "discardHeldInstallationAction",
    ]);
  });
});
