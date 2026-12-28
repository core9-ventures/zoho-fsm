/** Clients are added, closed and reopened by a Super Admin only, and the last one cannot be closed. */
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CurrentUser } from "@/lib/ds/auth";
import { prismaBase } from "@/lib/db";
import { clientsService } from "@/modules/ds/clients";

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
  await owner.customer.deleteMany({ where: { legacyId: key } });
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

  it("is refused to anyone else", async () => {
    const staff = { ...admin, role: "ADMIN" } as unknown as CurrentUser;
    await expect(clientsService.create(staff, { id: `${key}x`, name: "No", shortName: "" })).rejects.toThrow("Super Admin");
  });
});
