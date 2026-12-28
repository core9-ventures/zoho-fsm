import "server-only";
import { count, type BotTask } from "./bots.types";
import { daysSince, each, may, unknownButton, type BotContext, type BotDef } from "./bots.kit";
import { dbFor as dsDbFor } from "@/lib/ds/auth";
import { canSeeBilling, isPortalAdmin } from "@/lib/ds/permissions";
import { formatCurrency } from "@/lib/format";
import { formatIn, todayIn } from "@/lib/tz";
import { billingPack, loadStamps, notesByRecord, notesFor, qLabel, setBilled, stampKey, type BillingAct } from "@/modules/ds/dnotes";
import { quarterOf } from "@/modules/ds/fleet/derive";
import { invoicesService } from "@/modules/invoices";

// ---------------------------------------------------------------------------
// Billing pack (visits billed per vehicle and quarter)
// ---------------------------------------------------------------------------
async function billingState(c: BotContext) {
  const ds = c.ds!;
  const { quarters, notes } = await billingPack(ds, "both");
  const stamps = await loadStamps(dsDbFor(ds));
  const byRec = notesByRecord(notes);
  const now = quarterOf(todayIn(ds.client.timeZone));
  // A client that was never billed here has its whole history open: only what is recent is worth a reminder.
  const open = quarters
    .slice(0, 4)
    .flatMap(({ q, rs }) => rs.filter((r) => !stamps[q]?.[stampKey(r)]).map((r) => ({ q, r, challan: notesFor(r, byRec).length > 0, late: q < now })))
    .sort((a, b) => a.q.localeCompare(b.q) || a.r.plate.localeCompare(b.r.plate));
  return { ds, now, open, any: quarters.length > 0 };
}
type Billable = Awaited<ReturnType<typeof billingState>>["open"][number];
const billId = (x: Billable) => `${x.q}/${stampKey(x.r)}`;

/** Billing pack: finds finished visits that are not billed, and the challans that hold a bill up. */
export const billingBot: BotDef = {
  see: (c) => !!c.ds?.core9 && canSeeBilling(c.ds) && may(c, "ds:view"),
  async read(c) {
    const { ds, now, open, any } = await billingState(c);
    if (!any) return { line: "No finished visit is recorded yet, so there is nothing to bill.", tasks: [], waiting: true };
    const admin = isPortalAdmin(ds) && may(c, "ds:edit");
    const row = (x: Billable) => ({ id: billId(x), cells: [x.r.plate, x.r.activity ?? "Service", qLabel(x.q), x.r.date], href: `/ds/invoicing?q=${x.q}&act=both&open=1` });
    const ready = open.filter((x) => x.challan);
    const poor = open.filter((x) => !x.challan);
    const late = ready.filter((x) => x.late);
    const tasks: BotTask[] = [];
    const bill = (key: string, list: Billable[], title: string, hint: string) => {
      if (list.length)
        tasks.push({
          key,
          title,
          hint: `${hint} Send the invoice first, then mark them as billed.`,
          acts: admin ? [{ key: "billed", one: "Mark as billed", all: "Mark all as billed" }] : undefined,
          rows: list.map(row),
          link: { label: "Open the pack", href: `/ds/invoicing?q=${list[0].q}&act=both&open=1` },
        });
    };
    bill("late", late, `Bill ${count(late.length, "visit")} from earlier quarters`, "The quarter is over and the challan is there.");
    const current = ready.filter((x) => !x.late);
    bill("now", current, `${count(current.length, "visit")} of ${qLabel(now)} ready to bill`, "Done, with a delivery challan.");
    if (poor.length)
      tasks.push({
        key: "challan",
        title: `Get the delivery challan of ${count(poor.length, "visit")}`,
        hint: "Done and not billed, but no challan is attached.",
        rows: poor.map((x) => ({ ...row(x), href: `/ds/records/${encodeURIComponent(x.r.recIds[0] ?? x.r.id)}` })),
      });
    return { line: open.length ? `${count(open.length, "finished visit")} not billed yet in the last four quarters.` : "Everything that is recorded is billed.", tasks };
  },
  async run(c, task, act, ids) {
    const { ds, open } = await billingState(c);
    if ((task !== "late" && task !== "now") || act !== "billed" || !isPortalAdmin(ds) || !may(c, "ds:edit")) throw unknownButton();
    const chosen = new Set(ids);
    const byQuarter = new Map<string, Set<string>>();
    for (const x of open) if (chosen.has(billId(x))) byQuarter.set(x.q, (byQuarter.get(x.q) ?? new Set()).add(stampKey(x.r)));
    let n = 0;
    for (const [q, keys] of byQuarter) n += (await setBilled(ds, "both" satisfies BillingAct, q, true, keys)).count;
    return `${count(n, "visit")} marked as billed`;
  },
};

// ---------------------------------------------------------------------------
// Invoices (from work orders)
// ---------------------------------------------------------------------------
/** Invoices: a draft for every closed work order, and a reminder text for every late payment. Nothing is sent. */
export const invoicesBot: BotDef = {
  see: (c) => may(c, "invoices:view"),
  async read(c) {
    const [company, jobs, qa, late] = await Promise.all([
      c.db.company.findFirst({ where: { id: c.user.companyId! }, select: { currency: true, timeZone: true, name: true } }),
      c.db.workOrder.findMany({
        where: { status: "CLOSED", invoices: { none: { status: { not: "VOID" }, deletedAt: null } } },
        orderBy: { completedAt: "asc" },
        select: {
          id: true,
          number: true,
          title: true,
          completedAt: true,
          customer: { select: { name: true, shortName: true } },
          lines: { where: { deletedAt: null }, select: { lineTotal: true } },
        },
      }),
      c.db.workOrder.findMany({
        where: { status: "COMPLETED" },
        orderBy: { completedAt: "asc" },
        select: { id: true, number: true, title: true, completedAt: true, customer: { select: { name: true, shortName: true } } },
      }),
      c.db.invoice.findMany({
        where: { status: { in: ["SENT", "PARTIALLY_PAID"] }, dueDate: { lt: new Date(new Date().toISOString().slice(0, 10)) } },
        orderBy: { dueDate: "asc" },
        select: { id: true, number: true, total: true, amountPaid: true, dueDate: true, customer: { select: { name: true } } },
      }),
    ]);
    const tz = company?.timeZone ?? "Asia/Karachi";
    const money = (n: number) => formatCurrency(n, company?.currency ?? "PKR");
    const name = (x: { name: string; shortName: string | null }) => x.shortName ?? x.name;
    const done = (d: Date | null) => (d ? `Done ${formatIn(d, tz, "d MMM yyyy")}` : "");
    const ready = jobs.filter((j) => j.lines.length);
    const empty = jobs.filter((j) => !j.lines.length);
    const tasks: BotTask[] = [];
    if (ready.length)
      tasks.push({
        key: "draft",
        title: `Make ${count(ready.length, "draft invoice")}`,
        hint: "The work order is closed and has no invoice. A draft goes to nobody: check it, then issue it.",
        acts: may(c, "invoices:create") && c.user.role === "ADMIN" ? [{ key: "draft", one: "Make draft", all: "Approve all" }] : undefined,
        rows: ready.map((j) => ({ id: j.id, cells: [j.number, `${j.title}, ${name(j.customer)}`, money(j.lines.reduce((s, l) => s + Number(l.lineTotal), 0)), done(j.completedAt)], href: `/work-orders/${j.id}` })),
      });
    if (late.length)
      tasks.push({
        key: "late",
        title: `${count(late.length, "invoice")} past the due date`,
        hint: "A reminder is ready: copy it and send it yourself.",
        rows: late.map((i) => {
          const owed = money(Number(i.total) - Number(i.amountPaid));
          return {
            id: i.id,
            cells: [i.number, i.customer.name, owed, `${count(daysSince(i.dueDate!), "day")} late`],
            href: `/invoices/${i.id}`,
            copy: `Dear ${i.customer.name},\n\nInvoice ${i.number} was due on ${formatIn(i.dueDate!, "UTC", "d MMMM yyyy")}, and ${owed} is still open. Please let us know when we can expect the payment.\n\nThank you,\n${company?.name ?? "Core9"}`,
          };
        }),
      });
    if (qa.length)
      tasks.push({
        key: "qa",
        title: `Check and close ${count(qa.length, "finished job")}`,
        hint: "A job can be invoiced after it is checked and closed.",
        rows: qa.map((j) => ({ id: j.id, cells: [j.number, `${j.title}, ${name(j.customer)}`, done(j.completedAt)], href: `/work-orders/${j.id}` })),
        link: { label: "Open the list", href: "/work-orders?status=COMPLETED" },
      });
    if (empty.length)
      tasks.push({
        key: "empty",
        title: `${count(empty.length, "closed job")} with nothing to invoice`,
        hint: "No service or part is on the job. Add them if the work is charged.",
        rows: empty.map((j) => ({ id: j.id, cells: [j.number, `${j.title}, ${name(j.customer)}`, done(j.completedAt)], href: `/work-orders/${j.id}` })),
      });
    return { line: `${count(jobs.length, "closed job")} without an invoice, ${count(late.length, "late payment")}.`, tasks };
  },
  async run(c, task, act, ids) {
    if (task !== "draft" || act !== "draft" || !may(c, "invoices:create") || c.user.role !== "ADMIN") throw unknownButton();
    const jobs = await c.db.workOrder.findMany({ where: { id: { in: ids } }, select: { id: true, number: true } });
    return each(
      jobs,
      (j) => j.number,
      (n) => `${count(n, "draft invoice")} made`,
      (j) => invoicesService.createFromWorkOrder(c.db, c.user, j.id),
    );
  },
};
