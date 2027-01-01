/** From the picked client tab to what a page reads: the signed-in person, the client cookie, and the rows that come back. */
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const now = { userId: "", client: "" };
vi.mock("@/auth", () => ({ auth: async () => ({ user: { id: now.userId } }) }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: (n: string) => (n === "ds_client" && now.client ? { value: now.client } : undefined) }),
}));
import { dbFor, everyClient, getCurrentUser } from "@/lib/auth";
import { prismaBase } from "@/lib/db";
import { getCurrentUser as getDsUser } from "@/lib/ds/auth";

const owner = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });
const key = `cs${Date.now().toString(36)}`;
const ids: Record<string, string> = {};
let admin = "";
let technician = "";

beforeAll(async () => {
  const u = await owner.user.findFirstOrThrow({ where: { email: "admin@demo.local" } });
  const companyId = u.companyId!;
  admin = u.id;
  technician = (await owner.user.create({ data: { companyId, email: `${key}@test.local`, fullName: key, role: "TECHNICIAN", passwordHash: "x" } as never })).id;
  const make = async (k: string, name: string, legacyId: string | null) => {
    ids[k] = (await owner.customer.create({ data: { companyId, name, legacyId } })).id;
    await owner.installation.create({ data: { companyId, customerId: ids[k], vehicleNo: `${key}-${k}`, deviceId: "1", installDate: new Date(), location: "x", deviceType: "x" } });
  };
  await make("a", `${key} Alpha`, `${key}a`);
  await make("b", `${key} Beta`, `${key}b`);
  await make("older", `${key} ALPHA`, null);
});

afterAll(async () => {
  const mine = Object.values(ids);
  await owner.installation.deleteMany({ where: { customerId: { in: mine } } });
  await owner.customer.deleteMany({ where: { id: { in: mine } } });
  await owner.user.delete({ where: { id: technician } });
  await owner.$disconnect();
  await prismaBase.$disconnect();
});

const seen = async (every = false) => {
  const user = (await getCurrentUser())!;
  const rows = await dbFor(every ? everyClient(user) : user).installation.findMany({ where: { vehicleNo: { startsWith: key } }, orderBy: { vehicleNo: "asc" } });
  return rows.map((r) => r.vehicleNo.split("-")[1]);
};

describe("the client tab", () => {
  it("decides what an office page reads, with the client's older FSM customer", async () => {
    now.userId = admin;
    now.client = ids.a;
    expect(await seen()).toEqual(["a", "older"]);
    expect((await getDsUser())?.client.id).toBe(ids.a);
    now.client = ids.b;
    expect(await seen()).toEqual(["b"]);
  });

  it("limits to one client even when none was picked, or the picked one is gone", async () => {
    now.userId = admin;
    for (const c of ["", "gone"]) {
      now.client = c;
      expect((await getCurrentUser())?.openClient?.[0]).toBe((await getDsUser())?.client.id);
    }
  });

  it("does not limit a technician, or saving", async () => {
    now.client = ids.b;
    now.userId = admin;
    expect(await seen(true)).toEqual(["a", "b", "older"]);
    now.userId = technician;
    expect(await seen()).toEqual(["a", "b", "older"]);
  });
});