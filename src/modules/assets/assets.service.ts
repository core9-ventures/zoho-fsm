import "server-only";
import type { Prisma } from "@prisma/client";
import { assetsRepository, type AssetRow } from "./assets.repository";
import {
  WARRANTY_EXPIRING_DAYS,
  type AssetDevice,
  type AssetDto,
  type AssetInput,
  type AssetListQuery,
  type WarrantyState,
} from "./assets.schema";
import type { CurrentUser } from "@/lib/auth";
import type { AppDb } from "@/lib/db";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { paged, type PagedResult } from "@/lib/pagination";
import { todayIn } from "@/lib/tz";
import { dateOnly, dateOrNull, nullIfEmpty } from "@/lib/validation";
import { workHistory, type WorkHistoryItem } from "@/lib/work-history";
import { dateRangeWhere } from "@/lib/date-range";

const companyOf = (actor: CurrentUser) => {
  if (!actor.companyId) throw new ForbiddenError("This action needs a company account.");
  return actor.companyId;
};

/** "YYYY-MM-DD" + n days. */
const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Warranty state of an end date on `today` (both "YYYY-MM-DD" in the company's zone). */
export function warrantyState(warrantyEndDate: string | null, today: string): WarrantyState {
  if (!warrantyEndDate) return "none";
  if (warrantyEndDate < today) return "expired";
  if (warrantyEndDate <= addDays(today, WARRANTY_EXPIRING_DAYS)) return "expiring";
  return "active";
}

/** Prisma filter for a warranty state ("active" = still covered on `today`, expiring included). */
function warrantyWhere(state: WarrantyState, today: string): Prisma.AssetWhereInput {
  const t = dateOrNull(today)!;
  switch (state) {
    case "none":
      return { warrantyEndDate: null };
    case "expired":
      return { warrantyEndDate: { lt: t } };
    case "expiring":
      return { warrantyEndDate: { gte: t, lte: dateOrNull(addDays(today, WARRANTY_EXPIRING_DAYS))! } };
    case "active":
      return { warrantyEndDate: { gte: t } };
  }
}

function toDto(a: AssetRow, today: string): AssetDto {
  const end = dateOnly(a.warrantyEndDate);
  const site = a.address && !a.address.deletedAt ? a.address : null;
  return {
    id: a.id,
    customerId: a.customerId,
    customerName: a.customer.name,
    addressId: site ? a.addressId : null,
    siteLabel: site
      ? [
          site.project && !site.project.deletedAt ? site.project.name : null,
          site.label ? `${site.label} — ${site.addressLine}` : site.addressLine,
        ]
          .filter(Boolean)
          .join(" › ")
      : null,
    name: a.name,
    category: a.category,
    brand: a.brand,
    model: a.model,
    imei: a.imei,
    installDate: dateOnly(a.installDate),
    warrantyEndDate: end,
    warranty: warrantyState(end, today),
    status: a.status,
    lastServiceAt: a.workOrders[0]?.completedAt?.toISOString() ?? null,
    workOrderCount: a._count.workOrders,
    devices: [],
    createdAt: a.createdAt.toISOString(),
  };
}

/** Fills in the devices that are installed on each vehicle asset (one query for the whole page). */
async function withDevices(db: AppDb, dtos: AssetDto[]): Promise<AssetDto[]> {
  if (dtos.length === 0) return dtos;
  const rows = await db.device.findMany({
    where: { assetId: { in: dtos.map((d) => d.id) }, status: { in: ["USED", "FAULTY"] } },
    orderBy: [{ deviceType: "asc" }, { deviceId: "asc" }],
    select: { assetId: true, deviceId: true, deviceType: true, simNo: true, imei: true, status: true },
  });
  const byAsset = new Map<string, AssetDevice[]>();
  for (const r of rows) {
    if (!r.assetId) continue;
    const device = { deviceId: r.deviceId, deviceType: r.deviceType, simNo: r.simNo, imei: r.imei, faulty: r.status === "FAULTY" };
    byAsset.set(r.assetId, [...(byAsset.get(r.assetId) ?? []), device]);
  }
  return dtos.map((d) => ({ ...d, devices: byAsset.get(d.id) ?? [] }));
}

const assetData = (i: AssetInput) => ({
  customerId: i.customerId,
  addressId: i.addressId || null,
  name: i.name,
  category: nullIfEmpty(i.category),
  brand: nullIfEmpty(i.brand),
  model: nullIfEmpty(i.model),
  imei: nullIfEmpty(i.imei),
  installDate: dateOrNull(i.installDate),
  warrantyEndDate: dateOrNull(i.warrantyEndDate),
  status: i.status,
});

async function getOrThrow(db: AppDb, id: string) {
  const a = await assetsRepository.findById(db, id);
  if (!a) throw new NotFoundError("Asset", id);
  return a;
}

/** The customer must exist in this company and the site (if any) must be one of theirs. */
async function assertOwnership(db: AppDb, i: AssetInput, exceptId?: string) {
  if (!(await assetsRepository.customerExists(db, i.customerId))) {
    throw new BadRequestError("Customer was not found.", { customerId: ["Choose an existing customer."] });
  }
  // An IMEI identifies one asset: it cannot be on two.
  if (i.imei) {
    const other = await db.asset.findFirst({
      where: { imei: i.imei, ...(exceptId ? { id: { not: exceptId } } : {}) },
      select: { name: true, customer: { select: { name: true } } },
    });
    if (other) {
      const message = `IMEI ${i.imei} already belongs to ${other.name} (${other.customer.name}).`;
      throw new BadRequestError(message, { imei: [message] });
    }
  }
  if (i.addressId && !(await assetsRepository.addressBelongsTo(db, i.addressId, i.customerId))) {
    throw new BadRequestError("That address does not belong to this customer.", {
      addressId: ["Choose one of this customer's addresses."],
    });
  }
}

/** The filter of the assets list, shared with the Excel export. */
export function assetListWhere(
  q: Pick<AssetListQuery, "customerId" | "status" | "warranty" | "search" | "from" | "to">,
  today: string,
): Prisma.AssetWhereInput {
  const has = q.search ? ({ contains: q.search, mode: "insensitive" } as const) : undefined;
  return {
    ...(q.customerId ? { customerId: q.customerId } : {}),
    ...(q.status ? { status: q.status } : {}),
    ...(q.warranty ? warrantyWhere(q.warranty, today) : {}),
    ...(has
      ? {
          OR: [
            { name: has },
            { imei: has },
            { brand: has },
            { model: has },
            { category: has },
            { customer: { name: has } },
          ],
        }
      : {}),
  };
}

/** `timeZone` is the company's IANA zone: it decides what "today" is for warranty states. */
export const assetsService = {
  async list(db: AppDb, q: AssetListQuery, timeZone: string): Promise<PagedResult<AssetDto>> {
    const today = todayIn(timeZone);
    const base = assetListWhere(q, today);
    const created = await dateRangeWhere(db, q, "createdAt");
    // A vehicle is also found by the Device ID, SIM or IMEI of a device installed on it.
    let where: Prisma.AssetWhereInput = base;
    if (q.search) {
      const has = { contains: q.search, mode: "insensitive" } as const;
      const hits = await db.device.findMany({
        where: { assetId: { not: null }, OR: [{ deviceId: has }, { simNo: has }, { imei: has }] },
        select: { assetId: true },
        take: 500,
      });
      const ids = [...new Set(hits.map((h) => h.assetId).filter((x): x is string => !!x))];
      if (ids.length > 0 && base.OR) where = { ...base, OR: [...base.OR, { id: { in: ids } }] };
    }
    where = { AND: [where, created] };
    // Nulls last so "no warranty" assets do not crowd the top of a warranty sort.
    const orderBy: Prisma.AssetOrderByWithRelationInput[] =
      q.sortBy === "warrantyEndDate"
        ? [{ warrantyEndDate: { sort: q.sortDir, nulls: "last" } }, { name: "asc" }]
        : [{ [q.sortBy]: q.sortDir }];
    const { items, total } = await assetsRepository.list(db, where, orderBy, (q.page - 1) * q.pageSize, q.pageSize);
    return paged(await withDevices(db, items.map((a) => toDto(a, today))), total, q);
  },

  async get(db: AppDb, id: string, timeZone: string): Promise<AssetDto> {
    return (await withDevices(db, [toDto(await getOrThrow(db, id), todayIn(timeZone))]))[0];
  },

  /** Service history: every work order raised against this asset, newest first. */
  async history(db: AppDb, id: string): Promise<WorkHistoryItem[]> {
    await getOrThrow(db, id);
    return workHistory(db, { assetId: id });
  },

  async create(db: AppDb, actor: CurrentUser, input: AssetInput, timeZone: string): Promise<AssetDto> {
    const companyId = companyOf(actor);
    await assertOwnership(db, input);
    const { id } = await assetsRepository.create(db, { companyId, ...assetData(input) });
    return toDto(await getOrThrow(db, id), todayIn(timeZone));
  },

  async update(db: AppDb, id: string, input: AssetInput, timeZone: string): Promise<AssetDto> {
    await getOrThrow(db, id);
    await assertOwnership(db, input, id);
    await assetsRepository.update(db, id, assetData(input));
    return toDto(await getOrThrow(db, id), todayIn(timeZone));
  },

  /**
   * Re-assigns an asset to another site of the SAME customer (or to no site). Its project follows the
   * site, so this is also how an asset moves between projects.
   */
  async moveToSite(db: AppDb, id: string, addressId: string | null): Promise<void> {
    const a = await getOrThrow(db, id);
    if (addressId && !(await assetsRepository.addressBelongsTo(db, addressId, a.customerId))) {
      throw new BadRequestError("That site does not belong to this customer.", {
        addressId: ["Choose one of this customer's sites."],
      });
    }
    await assetsRepository.update(db, id, { addressId });
  },

  async remove(db: AppDb, id: string): Promise<void> {
    const a = await getOrThrow(db, id);
    const open = await assetsRepository.countOpenWorkOrders(db, id);
    if (open > 0) {
      throw new ConflictError(
        `${a.name} has ${open} open work order${open === 1 ? "" : "s"}. Mark it Retired instead.`,
      );
    }
    await assetsRepository.softDelete(db, id);
  },
};
