import "server-only";
import type { CurrentUser } from "@/lib/auth";
import { createDb, systemDb, tenantContext, type AppDb } from "@/lib/db";
import { AppError, BadRequestError, NotFoundError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { MailError, sendMail } from "@/lib/mail";
import { healthReport } from "./health-report";
import { alreadyPast, isDue, localNow, MAX_TRIES, type ReportEmailInput } from "./report-emails.rules";

/** Settings, Scheduled emails: which client's report goes to whom, on which days and at what time. */

const companyOf = (user: CurrentUser) => {
  if (!user.companyId) throw new BadRequestError("Sign in to a company first.");
  return user.companyId;
};
const zoneOf = async (db: AppDb, companyId: string) =>
  (await db.company.findFirst({ where: { id: companyId }, select: { timeZone: true } }))?.timeZone ?? "Asia/Karachi";
const customerSelect = { select: { id: true, name: true, legacyId: true } } as const;

const note = (db: AppDb, user: CurrentUser, id: string, action: "CREATE" | "UPDATE" | "DELETE", label: string, reason: string) =>
  db.auditLog.create({
    data: { companyId: user.companyId, entityType: "ReportEmail", entityId: id, action, label, reason, userId: user.id, byName: user.fullName },
  });

/** In words for the page. Anything unexpected goes to the log only. */
function plain(err: unknown): string {
  if (err instanceof MailError || err instanceof AppError) return err.message;
  logger.error({ err }, "report_email.failed");
  return "It did not work. The reason is in the server log.";
}

export const reportEmailsService = {
  list: (db: AppDb, user: CurrentUser) =>
    db.reportEmail.findMany({ where: { companyId: companyOf(user) }, include: { customer: customerSelect }, orderBy: [{ customer: { name: "asc" } }, { time: "asc" }] }),

  customers: (db: AppDb, user: CurrentUser) =>
    db.customer.findMany({
      where: { companyId: companyOf(user), isActive: true, deletedAt: null, vehicles: { some: { archived: false, deletedAt: null } } },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),

  zone: (db: AppDb, user: CurrentUser) => zoneOf(db, companyOf(user)),

  async save(db: AppDb, user: CurrentUser, { id, ...input }: ReportEmailInput, now = new Date()) {
    const companyId = companyOf(user);
    const customer = await db.customer.findFirst({ where: { id: input.customerId, companyId }, select: { name: true } });
    if (!customer) throw new NotFoundError("Client");
    const at = localNow(await zoneOf(db, companyId), now);
    const data = { ...input, byName: user.fullName, ...(alreadyPast(input, at) && { sentOn: at.day }) };
    if (id && !(await db.reportEmail.findFirst({ where: { id, companyId }, select: { id: true } }))) throw new NotFoundError("Scheduled email");
    const row = id ? await db.reportEmail.update({ where: { id }, data }) : await db.reportEmail.create({ data: { ...data, companyId } });
    await note(db, user, row.id, id ? "UPDATE" : "CREATE", customer.name, `Vehicle health to ${input.recipients.join(", ")}`);
    return { id: row.id };
  },

  async remove(db: AppDb, user: CurrentUser, id: string) {
    const row = await db.reportEmail.findFirst({ where: { id, companyId: companyOf(user) }, include: { customer: customerSelect } });
    if (!row) throw new NotFoundError("Scheduled email");
    await db.reportEmail.delete({ where: { id } });
    await note(db, user, id, "DELETE", row.customer.name, "Scheduled email removed");
  },

  /** Sends the report now, only to the person who asks for it. */
  async sendToMe(db: AppDb, user: CurrentUser, id: string) {
    const companyId = companyOf(user);
    const row = await db.reportEmail.findFirst({ where: { id, companyId }, include: { customer: customerSelect } });
    if (!row) throw new NotFoundError("Scheduled email");
    try {
      const mail = await healthReport(db, companyId, row.customer, await zoneOf(db, companyId), row.withFile);
      await sendMail({ ...mail, to: [user.email] });
    } catch (err) {
      throw new BadRequestError(plain(err));
    }
    return { to: user.email };
  },
};

/** The worker, every few minutes: sends what is due. Each email goes out once a day, also with two workers. */
export async function sendDueReports(now = new Date(), onlyCompany?: string) {
  const all = await systemDb("scheduled emails").reportEmail.findMany({
    where: {
      isActive: true,
      companyId: onlyCompany,
      company: { isActive: true, deletedAt: null },
      customer: { isActive: true, deletedAt: null },
    },
    include: { customer: customerSelect, company: { select: { timeZone: true } } },
  });
  let sent = 0;
  for (const row of all) {
    const at = localNow(row.company.timeZone, now);
    if (!isDue(row, at)) continue;
    const db = createDb(tenantContext(row.companyId, null));
    const tries = row.triedOn === at.day ? row.tries + 1 : 1;
    // Taken before it is sent: whoever changes the row first sends it.
    const mine = await db.reportEmail.updateMany({
      where: { id: row.id, isActive: true, OR: [{ sentOn: null }, { sentOn: { not: at.day } }] },
      data: { sentOn: at.day, triedOn: at.day, tries },
    });
    if (!mine.count) continue;
    try {
      const mail = await healthReport(db, row.companyId, row.customer, row.company.timeZone, row.withFile);
      await sendMail({ ...mail, to: row.recipients });
      sent++;
      await db.reportEmail.updateMany({ where: { id: row.id }, data: { lastAt: new Date(), lastOk: true, lastNote: `Sent to ${row.recipients.length}` } });
    } catch (err) {
      const again = tries < MAX_TRIES && !(err instanceof MailError && err.maybeSent);
      await db.reportEmail.updateMany({
        where: { id: row.id },
        data: { lastAt: new Date(), lastOk: false, lastNote: plain(err), ...(again && { sentOn: null }) },
      });
    }
  }
  if (sent) logger.info({ sent }, "report_emails.sent");
  return sent;
}
