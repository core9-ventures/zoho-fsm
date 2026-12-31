/** Clients are added, archived, deleted and restored by a Super Admin only, and the last open one stays. */
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CurrentUser } from "@/lib/ds/auth";
import { prismaBase } from "@/lib/db";
import { systemTx } from "@/lib/ds/db";
import { clientsService } from "@/modules/ds/clients";
import { applyFleetExport } from "@/modules/ds/importer/vehicle-info";

const owner = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });
const key = `t${Date.now().toString(36)}`;
let admin: CurrentUser;
let was: string[] = [];

beforeAll(async () => {
  const u = await owner.user.findFirstOrThrow({ where: { email: "admin@demo.local" } });
  admin = { id: u.id, fullName: u.fullName, role: "SUPER_ADMIN", client: { id: "none", companyId: u.companyId } } as unknown as CurrentUser;
  was = (await clientsService.list(admin)).filter((c) => c.isActive).map((c) => c.id);
});

afterAll(async () => {
  await owner.customer.updateMany({ where: { id: { in: was } }, data: { isActive: true } });
  await owner.customer.deleteMany({ where: { legacyId: { startsWith: key } } });
  await owner.$disconnect();
  await prismaBase.$disconnect();
});

describe("clients", () => {
  it("adds one, also closes the one opened last, and reopens it", async () => {
    const { id } = await clientsService.create(admin, { id: key, name: "New client", shortName: "" });
    await expect(clientsService.create(admin, { id: key, name: "Again", shortName: "" })).rejects.toThrow("already exists");
    if (!was.length) await expect(clientsService.setActive(admin, id, false)).rejects.toThrow("last open client");
    else {
      const here = { ...admin, client: { ...admin.client, id } } as CurrentUser;
      await clientsService.setActive(here, id, false);
      expect((await clientsService.list(admin)).find((c) => c.id === id)?.isActive).toBe(false);
      await clientsService.setActive(admin, id, true);
    }
    for (const other of was) await clientsService.setActive(admin, other, false);
    await expect(clientsService.setActive(admin, id, false)).rejects.toThrow("last open client");
  });

  it("deletes one without losing anything, keeps its id, and restores it", async () => {
    await clientsService.create(admin, { id: `${key}b`, name: "Second client", shortName: "" });
    const id = (await clientsService.list(admin)).find((c) => c.key === key)!.id;
    const v = await owner.vehicle.create({ data: { companyId: admin.client.companyId, customerId: id, code: `V-${key}`, plate: `V-${key}` } });
    const mine = async () => (await clientsService.list(admin)).find((c) => c.id === id);
    await clientsService.remove(admin, id);
    expect(await mine()).toMatchObject({ isActive: false, deleted: true, vehicles: 1 });
    expect((await owner.vehicle.findUniqueOrThrow({ where: { id: v.id } })).deletedAt).toBeNull();
    await expect(clientsService.create(admin, { id: key, name: "Again", shortName: "" })).rejects.toThrow("was deleted");
    await expect(clientsService.setActive(admin, id, true)).rejects.toThrow();
    await expect(clientsService.undelete({ ...admin, role: "ADMIN" } as unknown as CurrentUser, id)).rejects.toThrow("Super Admin");
    await clientsService.undelete(admin, id);
    expect(await mine()).toMatchObject({ isActive: true, deleted: false, vehicles: 1 });
    await expect(clientsService.remove({ ...admin, role: "ADMIN" } as unknown as CurrentUser, id)).rejects.toThrow("Super Admin");
    await owner.vehicle.delete({ where: { id: v.id } });
  });

  it("keeps one open when two people close the last two at the same moment", async () => {
    const mine = (await clientsService.list(admin)).filter((c) => c.key.startsWith(key));
    expect(mine).toHaveLength(2);
    const done = await Promise.allSettled([clientsService.remove(admin, mine[0].id), clientsService.setActive(admin, mine[1].id, false)]);
    expect(done.map((d) => d.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((await clientsService.list(admin)).filter((c) => c.isActive)).toHaveLength(1);
  });

  it("does not make a deleted client again when DriveSense still lists its vehicles", async () => {
    const { companyId } = admin.client;
    const undo = new Error("undo");
    let result: Awaited<ReturnType<typeof applyFleetExport>> | undefined;
    let clients = 0;
    await systemTx("test", null, async (tx) => {
      await tx.customer.updateMany({ where: { companyId, legacyId: "haq" }, data: { deletedAt: new Date() } });
      if (!(await tx.customer.count({ where: { companyId, legacyId: "haq" } })))
        await tx.customer.create({ data: { companyId, type: "BUSINESS", legacyId: "haq", name: "Deleted", isActive: false, deletedAt: new Date() } });
      result = await applyFleetExport(tx, companyId, [{ plate: `P-${key}`, group: "Haq_Transport_Network", device: `D-${key}`, sim: "", installedOn: "" }], false);
      clients = await tx.customer.count({ where: { companyId, legacyId: "haq" } });
      throw undo;
    }).catch((e) => {
      if (e !== undo) throw e;
    });
    expect(clients).toBe(1);
    expect(JSON.stringify(result)).toContain('"Haq_Transport_Network":1');
    expect(JSON.stringify(result)).not.toContain('"customerId":"haq"');
  });

  it("is refused to anyone else", async () => {
    const staff = { ...admin, role: "ADMIN" } as unknown as CurrentUser;
    await expect(clientsService.create(staff, { id: `${key}x`, name: "No", shortName: "" })).rejects.toThrow("Super Admin");
  });
});
