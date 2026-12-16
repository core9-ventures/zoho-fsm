import "server-only";
import { FREQUENCY_LABEL } from "./maintenance.schema";
import type { AppDb } from "@/lib/db";
import { BadRequestError } from "@/lib/errors";
import { buildWorkbook, EXPORT_MAX_ROWS } from "@/lib/excel";
import { PRIORITY_LABEL } from "@/lib/statuses";
import { dateRangeWhere, type DateRange } from "@/lib/date-range";

export const maintenanceExcel = {
  /** The maintenance plans as an Excel file. Export only: plans are scheduled and create work orders by themselves. */
  async export(db: AppDb, range: DateRange = {}): Promise<Buffer> {
    const rows = await db.maintenancePlan.findMany({
      where: await dateRangeWhere(db, range, "nextDueDate", { dateOnly: true }),
      orderBy: [{ isActive: "desc" }, { nextDueDate: "asc" }],
      take: EXPORT_MAX_ROWS + 1,
      select: {
        title: true,
        frequency: true,
        intervalCount: true,
        leadDays: true,
        startDate: true,
        nextDueDate: true,
        endDate: true,
        priority: true,
        isActive: true,
        customer: { select: { name: true } },
        address: { select: { label: true, addressLine: true } },
        asset: { select: { name: true } },
        _count: { select: { workOrders: { where: { deletedAt: null } } } },
      },
    });
    if (rows.length > EXPORT_MAX_ROWS) {
      throw new BadRequestError(`More than ${EXPORT_MAX_ROWS} plans exist. Contact support to export them.`);
    }
    const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "");
    return buildWorkbook({
      name: "Maintenance plans",
      headers: ["Title", "Customer", "Site", "Asset", "Frequency", "Every", "Lead Days", "Start Date", "Next Due", "End Date", "Priority", "Active", "Work Orders Created"],
      widths: [34, 28, 32, 26, 12, 8, 10, 12, 12, 12, 10, 8, 14],
      rows: rows.map((p) => [
        p.title,
        p.customer.name,
        p.address ? (p.address.label ? `${p.address.label} — ${p.address.addressLine}` : p.address.addressLine) : "",
        p.asset?.name ?? "",
        FREQUENCY_LABEL[p.frequency],
        p.intervalCount,
        p.leadDays,
        day(p.startDate),
        day(p.nextDueDate),
        day(p.endDate),
        PRIORITY_LABEL[p.priority],
        p.isActive ? "Yes" : "No",
        p._count.workOrders,
      ]),
    });
  },
};
