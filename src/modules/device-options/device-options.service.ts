import "server-only";
import type { CurrentUser } from "@/lib/auth";
import type { AppDb } from "@/lib/db";
import { ConflictError, ForbiddenError, NotFoundError } from "@/lib/errors";
import {
  DEFAULT_DEVICE_OPTIONS,
  DEVICE_OPTION_GROUPS,
  type CreateDeviceOptionInput,
  type DeviceOptionGroup,
  type DeviceOptionItem,
  type DeviceOptionNames,
  type DeviceOptions,
  type UpdateDeviceOptionInput,
} from "./device-options.schema";

const companyOf = (actor: CurrentUser) => {
  if (!actor.companyId) throw new ForbiddenError("This action needs a company account.");
  return actor.companyId;
};

const itemOf = (r: { id: string; group: string; name: string; isActive: boolean; sortOrder: number }): DeviceOptionItem => ({
  id: r.id,
  group: r.group as DeviceOptionGroup,
  name: r.name,
  isActive: r.isActive,
  sortOrder: r.sortOrder,
});

/** A company that has no entries yet (created after the migration) gets the starting lists, once. */
async function ensureDefaults(db: AppDb, companyId: string) {
  for (const group of DEVICE_OPTION_GROUPS) {
    if ((await db.deviceOption.count({ where: { group } })) > 0) continue;
    const names =
      group === "MODEL" ? DEFAULT_DEVICE_OPTIONS.models : group === "TYPE" ? DEFAULT_DEVICE_OPTIONS.types : DEFAULT_DEVICE_OPTIONS.cities;
    await db.deviceOption.createMany({
      data: names.map((name, i) => ({ companyId, group, name, sortOrder: i + 1 })),
      skipDuplicates: true,
    });
  }
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export const deviceOptionsService = {
  /** Both lists with the turned-off entries too, for the screen where the office edits them. */
  async listAll(db: AppDb, actor: CurrentUser): Promise<DeviceOptions> {
    await ensureDefaults(db, companyOf(actor));
    const rows = await db.deviceOption.findMany({ orderBy: [{ sortOrder: "asc" }, { name: "asc" }] });
    const items = rows.map(itemOf);
    return {
      models: items.filter((i) => i.group === "MODEL"),
      types: items.filter((i) => i.group === "TYPE"),
      cities: items.filter((i) => i.group === "CITY"),
    };
  },

  /** The names the forms offer (active entries only). The first device type is the default. */
  async names(db: AppDb, actor: CurrentUser): Promise<DeviceOptionNames> {
    const all = await deviceOptionsService.listAll(db, actor);
    const on = (l: DeviceOptionItem[]) => l.filter((i) => i.isActive).map((i) => i.name);
    const types = on(all.types);
    return {
      models: on(all.models),
      types,
      cities: on(all.cities),
      defaultType: types.includes(DEFAULT_DEVICE_OPTIONS.defaultType) ? DEFAULT_DEVICE_OPTIONS.defaultType : (types[0] ?? DEFAULT_DEVICE_OPTIONS.defaultType),
    };
  },

  async create(db: AppDb, actor: CurrentUser, input: CreateDeviceOptionInput): Promise<DeviceOptionItem> {
    const companyId = companyOf(actor);
    await ensureDefaults(db, companyId);
    const existing = await db.deviceOption.findMany({ where: { group: input.group }, select: { name: true, sortOrder: true } });
    if (existing.some((e) => same(e.name, input.name))) {
      const message = `"${input.name}" is already in the list.`;
      throw new ConflictError(message, { name: [message] });
    }
    const row = await db.deviceOption.create({
      data: { companyId, group: input.group, name: input.name, sortOrder: Math.max(0, ...existing.map((e) => e.sortOrder)) + 1 },
    });
    return itemOf(row);
  },

  /**
   * Renames an entry and/or turns it off or on. A rename also changes the text on the company's installation records
   * (and, for a device model, on its device stock), so old records follow the new name. At least one entry of each list
   * stays on, because a form needs something to choose.
   */
  async update(db: AppDb, input: UpdateDeviceOptionInput): Promise<DeviceOptionItem> {
    const row = await db.deviceOption.findFirst({ where: { id: input.id } });
    if (!row) throw new NotFoundError("Device option", input.id);
    const data: { name?: string; isActive?: boolean } = {};

    if (input.name !== undefined && input.name !== row.name) {
      const others = await db.deviceOption.findMany({ where: { group: row.group, id: { not: row.id } }, select: { name: true } });
      if (others.some((o) => same(o.name, input.name!))) {
        const message = `"${input.name}" is already in the list.`;
        throw new ConflictError(message, { name: [message] });
      }
      data.name = input.name;
    }
    if (input.isActive !== undefined && input.isActive !== row.isActive) {
      if (!input.isActive) {
        const stillOn = await db.deviceOption.count({ where: { group: row.group, isActive: true, id: { not: row.id } } });
        if (stillOn === 0) {
          const message = "Keep at least one entry turned on.";
          throw new ConflictError(message, { isActive: [message] });
        }
      }
      data.isActive = input.isActive;
    }
    if (Object.keys(data).length === 0) return itemOf(row);

    const saved = await db.deviceOption.update({ where: { id: row.id }, data });
    if (data.name !== undefined) {
      if (row.group === "MODEL") {
        await db.installation.updateMany({ where: { deviceType: row.name }, data: { deviceType: data.name } });
        await db.device.updateMany({ where: { deviceType: row.name }, data: { deviceType: data.name } });
      } else if (row.group === "TYPE") {
        await db.installation.updateMany({ where: { deviceBrand: row.name }, data: { deviceBrand: data.name } });
      } else {
        await db.installation.updateMany({ where: { city: row.name }, data: { city: data.name } });
      }
    }
    return itemOf(saved);
  },
};
