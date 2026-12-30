/**
 * Deleting is for the company's Super Admin and the people they allow. Goes through the real API routes with bearer
 * tokens. Runs in the seeded Demo company with its own users and customers, and removes what it creates.
 */
import { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DELETE as deleteCustomer } from "@/app/api/v1/customers/[id]/route";
import { PUT as setRights } from "@/app/api/v1/users/[id]/delete-rights/route";
import { DELETE as deleteUser } from "@/app/api/v1/users/[id]/route";
import { POST as resetPassword } from "@/app/api/v1/users/[id]/reset-password/route";
import { prismaBase } from "@/lib/db";
import { authService, hashPassword } from "@/modules/auth";

const owner = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });
const stamp = Date.now().toString(36);
const PW = "Delete1@Pass";
const ids: Record<string, string> = {};
const tokens: Record<string, string> = {};
const customers: string[] = [];
let companyId: string;

type Handler = (req: NextRequest, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;
const call = async (h: Handler, who: string, method: string, url: string, id: string, body?: unknown) => {
  const req = new NextRequest(`http://localhost/api/v1/${url}`, {
    method,
    headers: { authorization: `Bearer ${tokens[who]}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return (await h(req, { params: Promise.resolve({ id }) })).status;
};
const newCustomer = async () => {
  const c = await owner.customer.create({ data: { companyId, name: `Del ${stamp} ${customers.length}` } });
  customers.push(c.id);
  return c.id;
};
const tryDelete = async (who: string) => {
  const id = await newCustomer();
  return call(deleteCustomer, who, "DELETE", `customers/${id}`, id);
};
const give = (by: string, to: string, superAdmin: boolean, canDelete: boolean) =>
  call(setRights, by, "PUT", `users/${ids[to]}/delete-rights`, ids[to], { superAdmin, canDelete });

beforeAll(async () => {
  companyId = (await owner.user.findFirstOrThrow({ where: { email: "admin@demo.local" } })).companyId!;
  const passwordHash = await hashPassword(PW);
  for (const [name, role, superAdmin] of [
    ["super", "ADMIN", true],
    ["admin", "ADMIN", false],
    ["disp", "DISPATCHER", false],
    ["tech", "TECHNICIAN", false],
  ] as const) {
    const email = `del-${name}-${stamp}@demo.local`;
    ids[name] = (await owner.user.create({ data: { companyId, email, fullName: `Del ${name}`, role, superAdmin, passwordHash } })).id;
    tokens[name] = (await authService.loginForTokens(email, PW, null)).accessToken;
  }
});

afterAll(async () => {
  const users = Object.values(ids);
  await owner.refreshToken.deleteMany({ where: { userId: { in: users } } });
  await owner.auditLog.deleteMany({ where: { entityId: { in: [...users, ...customers] } } });
  await owner.customer.deleteMany({ where: { id: { in: customers } } });
  await owner.user.deleteMany({ where: { id: { in: users } } });
  await owner.$disconnect();
  await prismaBase.$disconnect();
});

describe("delete rights", () => {
  it("an Admin and a Dispatcher cannot delete; the Super Admin can", async () => {
    expect(await tryDelete("admin")).toBe(403);
    expect(await tryDelete("disp")).toBe(403);
    expect(await tryDelete("super")).toBe(200);
  });

  it("the Super Admin turns it on and off per user, and it applies at once", async () => {
    expect(await give("super", "disp", false, true)).toBe(200);
    expect(await tryDelete("disp")).toBe(200);
    expect(await tryDelete("admin")).toBe(403);
    expect(await give("super", "disp", false, false)).toBe(200);
    expect(await tryDelete("disp")).toBe(403);
  });

  it("nobody else can give the right, also not to themselves", async () => {
    expect(await give("admin", "admin", true, true)).toBe(403);
    expect(await give("admin", "disp", false, true)).toBe(403);
    expect(await give("disp", "disp", false, true)).toBe(403);
  });

  it("only office staff can get it, only an Admin can be Super Admin, and a Super Admin cannot step down alone", async () => {
    expect(await give("super", "tech", false, true)).toBe(400);
    expect(await give("super", "disp", true, true)).toBe(400);
    expect(await give("super", "super", false, false)).toBe(400);
  });

  it("an Admin cannot take over the Super Admin's account, even when allowed to delete", async () => {
    expect(await give("super", "admin", false, true)).toBe(200);
    const pw = { password: "Another1@Pass" };
    expect(await call(resetPassword, "admin", "POST", `users/${ids.super}/reset-password`, ids.super, pw)).toBe(403);
    expect(await call(deleteUser, "admin", "DELETE", `users/${ids.super}`, ids.super)).toBe(403);
  });
});
