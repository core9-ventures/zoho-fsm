import "server-only";
import { installationListWhere } from "./installations.service";
import {
  KIND_LABEL,
  STATUS_LABEL,
  type InstallationKind,
  type InstallationListQuery,
  type InstallationStatus,
} from "./installations.schema";
import type { CurrentUser } from "@/lib/auth";
import type { AppDb } from "@/lib/db";
import { BadRequestError } from "@/lib/errors";
import { buildWorkbook, EXPORT_MAX_ROWS } from "@/lib/excel";

const HEADERS = [
  "Date",
  "Type",
  "Vehicle No",
  "Customer",
  "Device ID",
  "SIM No",
  "IMEI",
  "Device Model",
  "Device Type",
  "City",
  "Location",
  "Status",
  "Technician",
  "Client Approved By",
  "Hold Reason",
  "Created At",
];

export const installationsExcel = {
  /** Every installation that matches the list's filters (date range, type, status, customer, search). */
  async export(
    db: AppDb,
    actor: CurrentUser,
    q: Pick<InstallationListQuery, "customerId" | "status" | "kind" | "from" | "to" | "search">,
  ): Promise<Buffer> {
    const rows = await db.installation.findMany({
      where: installationListWhere(actor, q),
      orderBy: [{ installDate: "desc" }, { createdAt: "desc" }],
      take: EXPORT_MAX_ROWS + 1,
      include: { customer: { select: { name: true } } },
    });
    if (rows.length > EXPORT_MAX_ROWS) {
      throw new BadRequestError(`More than ${EXPORT_MAX_ROWS} records match. Narrow the filters and export again.`);
    }
    const ids = [...new Set(rows.map((r) => r.createdById).filter((x): x is string => !!x))];
    const authors = ids.length ? await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true } }) : [];
    const nameOf = new Map(authors.map((a) => [a.id, a.fullName]));
    return buildWorkbook({
      name: "Installations",
      headers: HEADERS,
      widths: [12, 16, 14, 26, 16, 16, 18, 20, 12, 16, 28, 12, 22, 24, 28, 20],
      textColumns: [3, 5, 6, 7],
      rows: rows.map((r) => [
        r.installDate.toISOString().slice(0, 10),
        KIND_LABEL[r.kind as InstallationKind] ?? r.kind,
        r.vehicleNo,
        r.customer?.name ?? "",
        r.deviceId,
        r.simNo ?? "",
        r.imei ?? "",
        r.deviceType,
        r.deviceBrand,
        r.city ?? "",
        r.location,
        STATUS_LABEL[r.status as InstallationStatus] ?? r.status,
        r.createdById ? (nameOf.get(r.createdById) ?? "") : "",
        r.clientApprovedBy ?? "",
        r.holdReason ?? "",
        r.createdAt.toISOString().slice(0, 16).replace("T", " "),
      ]),
    });
  },
};
