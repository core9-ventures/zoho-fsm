/** Scheduled emails, with made-up mail: nothing is really sent. Runs in its own temporary company. */
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/lib/auth";
import { createDb, tenantContext, type AppDb } from "@/lib/db";
import { MailError, type Mail } from "@/lib/mail";

const out: Mail[] = [];
let fail: Error | null = null;
vi.mock("@/lib/mail", async (real) => ({
  ...(await real<typeof import("@/lib/mail")>()),
  sendMail: async (m: Mail) => {
    if (fail) throw fail;
    out.push(m);
  },
}));
import { reportEmailsService, sendDueReports } from "@/modules/report-emails";

const owner = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });
let companyId: string;
let customerId: string;
let db: AppDb;
let user: CurrentUser;
// Monday 4 January 2027, 08:05 in Karachi.
const due = new Date("2027-01-04T03:05:00Z");
const early = new Date("2027-01-04T02:00:00Z");
const input = { recipients: ["a@client.test", "b@client.test"], days: [1], time: "08:00", withFile: true, isActive: true };
const only = () => owner.reportEmail.findFirstOrThrow({ where: { companyId } });

beforeAll(async () => {
  companyId = (await owner.company.create({ data: { name: `Mail ${Date.now()}`, timeZone: "Asia/Karachi" } })).id;
  const u = await owner.user.create({ data: { companyId, fullName: "t", email: `m-${Date.now()}@test.local`, role: "ADMIN", passwordHash: "x" } });
  customerId = (await owner.customer.create({ data: { companyId, name: "Client <A>", legacyId: "ul" } })).id;
  const other = (await owner.customer.create({ data: { companyId, name: "Other", legacyId: "mg" } })).id;
  const add = async (plate: string, customer: string, lastSeenAt: Date) => {
    const v = await owner.vehicle.create({ data: { companyId, customerId: customer, code: plate, plate, inRegister: true } });
    await owner.towerVehicle.create({ data: { companyId, vehicleId: v.id, lastSeenAt, lastAlertAt: lastSeenAt, checkedAt: new Date(), alertsReadAt: new Date() } });
  };
  await add("MINE-1", customerId, new Date());
  await add("MINE-2", customerId, new Date(Date.now() - 20 * 86_400_000));
  await add("THEIRS-3", other, new Date());
  db = createDb(tenantContext(companyId, u.id));
  user = { id: u.id, role: "ADMIN", companyId, fullName: "t", email: u.email, customRoleId: null, permissions: [] } as unknown as CurrentUser;
});
beforeEach(async () => {
  out.length = 0;
  fail = null;
  await owner.reportEmail.deleteMany({ where: { companyId } });
});
afterAll(async () => {
  await owner.reportEmail.deleteMany({ where: { companyId } });
  await owner.vehicle.deleteMany({ where: { companyId } });
  await owner.customer.deleteMany({ where: { companyId } });
  await owner.auditLog.deleteMany({ where: { companyId } });
  await owner.user.deleteMany({ where: { companyId } });
  await owner.company.delete({ where: { id: companyId } });
  await owner.$disconnect();
});

describe("scheduled emails", () => {
  it("sends one client's report once on its day, to the chosen people", async () => {
    await reportEmailsService.save(db, user, { ...input, customerId }, early);
    expect(await sendDueReports(early, companyId)).toBe(0);
    expect(await Promise.all([sendDueReports(due, companyId), sendDueReports(due, companyId)]).then((x) => x[0] + x[1])).toBe(1);
    expect(await sendDueReports(due, companyId)).toBe(0);
    expect(out).toHaveLength(1);
    expect(out[0].to).toEqual(input.recipients);
    expect(out[0].html).toContain("50% online");
    expect(out[0].html).toContain("MINE-2");
    expect(out[0].html).not.toContain("THEIRS-3");
    expect(out[0].html).not.toContain("<A>");
    expect(out[0].file?.content.length).toBeGreaterThan(1000);
    expect(await only()).toMatchObject({ lastOk: true, lastNote: "Sent to 2" });
  });

  it("sends nothing by surprise when it is saved after its time", async () => {
    await reportEmailsService.save(db, user, { ...input, customerId }, due);
    expect(await sendDueReports(due, companyId)).toBe(0);
  });

  it("tries a refused email three times, and one that may have gone out only once", async () => {
    await reportEmailsService.save(db, user, { ...input, customerId }, early);
    fail = new MailError("refused");
    for (let i = 0; i < 5; i++) await sendDueReports(due, companyId);
    expect(await only()).toMatchObject({ lastOk: false, lastNote: "refused", tries: 3 });
    await owner.reportEmail.updateMany({ where: { companyId }, data: { sentOn: null, triedOn: null } });
    fail = new MailError("no answer", true);
    for (let i = 0; i < 3; i++) await sendDueReports(due, companyId);
    expect((await only()).tries).toBe(1);
  });

  it("sends a try-out only to the person who asks", async () => {
    const { id } = await reportEmailsService.save(db, user, { ...input, customerId }, early);
    await reportEmailsService.sendToMe(db, user, id);
    expect(out.map((m) => m.to)).toEqual([[user.email]]);
  });
});
