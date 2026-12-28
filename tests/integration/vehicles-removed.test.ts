/**
 * A removed vehicle keeps its records and leaves the counters; it can be added as removed and brought back.
 * Runs in its own temporary company and removes what it creates.
 */
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CurrentUser as FsmUser } from "@/lib/auth";
import type { CurrentUser } from "@/lib/ds/auth";
import type { AppDb as DsDb } from "@/lib/ds/db";
import { createDb, tenantContext, type AppDb } from "@/lib/db";
import { UNINSTALLED } from "@/modules/ds/vehicles/vehicles.rules";
import { vehiclesService } from "@/modules/ds/vehicles/vehicles.service";
import { towerService } from "@/modules/tower";

const owner = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });
const stamp = Date.now().toString(36);
let companyId: string;
let customerId: string;
let db: AppDb;
let dsDb: DsDb;
let user: CurrentUser;
let fsm: FsmUser;
const followed = async () => (await towerService.health(db, fsm)).map((v) => v.plate);
const row = (code: string) => owner.vehicle.findFirstOrThrow({ where: { companyId, code } });

beforeAll(async () => {
  companyId = (await owner.company.create({ data: { name: `Removed ${stamp}` } })).id;
  const u = await owner.user.create({ data: { companyId, fullName: "t", email: `r-${stamp}@test.local`, role: "ADMIN", passwordHash: "x" } });
  customerId = (await owner.customer.create({ data: { companyId, name: "Client", legacyId: `r${stamp}` } })).id;
  db = createDb(tenantContext(companyId, u.id));
  dsDb = db as unknown as DsDb;
  user = { id: u.id, fullName: "t", role: "SUPER_ADMIN", client: { id: customerId, companyId } } as unknown as CurrentUser;
  fsm = { id: u.id, role: "ADMIN", companyId, fullName: "t", email: u.email, customRoleId: null, permissions: [] } as unknown as FsmUser;
});
afterAll(async () => {
  await owner.serviceRecord.deleteMany({ where: { companyId } });
  await owner.vehicle.deleteMany({ where: { companyId } });
  await owner.customer.deleteMany({ where: { companyId } });
  await owner.auditLog.deleteMany({ where: { companyId } });
  await owner.user.deleteMany({ where: { companyId } });
  await owner.company.delete({ where: { id: companyId } });
  await owner.$disconnect();
});

describe("removed vehicles", () => {
  it("removes a vehicle from the counters and brings it back", async () => {
    await vehiclesService.create(dsDb, user, { plate: "ABC-1", city: "Lahore" });
    expect(await followed()).toEqual(["ABC-1"]);
    await vehiclesService.archive(dsDb, user, "ABC1", "Sold by the client");
    expect(await followed()).toEqual([]);
    expect(await row("ABC1")).toMatchObject({ archived: true, archivedReason: "Sold by the client", deletedAt: null });
    await expect(vehiclesService.create(dsDb, user, { plate: "ABC-1", city: "Lahore" })).rejects.toThrow("removed vehicle");
    await vehiclesService.restore(dsDb, user, "ABC1", "Client bought it back");
    expect(await followed()).toEqual(["ABC-1"]);
  });

  it("adds a vehicle that is already removed", async () => {
    await vehiclesService.create(dsDb, user, { plate: "OLD-9", city: "Lahore", reason: "Left before the portal" }, true);
    expect(await row("OLD9")).toMatchObject({ archived: true, archivedReason: "Left before the portal" });
    expect(await followed()).not.toContain("OLD-9");
  });

  it("also leaves out a vehicle marked uninstalled by a visit, and brings it back as active", async () => {
    await vehiclesService.change(dsDb, user, "ABC1", { status: UNINSTALLED }, { action: "Marked permanently uninstalled" });
    expect(await followed()).toEqual([]);
    await vehiclesService.restore(dsDb, user, "ABC1", "Installed again");
    expect(await row("ABC1")).toMatchObject({ archived: false, status: "Active" });
    expect(await followed()).toEqual(["ABC-1"]);
  });
});
