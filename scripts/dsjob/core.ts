/**
 * ds-job import, part 1: the tables every other part points at.
 *
 *   Client        → Customer         (matched by legacyId, then by name)
 *   User          → User             (matched by legacyId, then by email; FSM's higher role is kept)
 *   StaffName     → StaffName        (keeps the ds-job id)
 *   ClientSetting → CustomerSetting  (keeps the ds-job id)
 *   Transporter   → Transporter      (keeps the ds-job id)
 *   Vehicle       → Vehicle          (keeps the ds-job id)
 *   Device        → Device           (matched by legacyId, then by serial against FSM's own stock)
 *
 * Fills ctx.customers, ctx.users and ctx.devices. In a dry run rows that would be created get a placeholder id
 * "dry:<ds-job id>" so the later parts can still count.
 */
import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import type { Role } from "@prisma/client";
import { statusFromStage } from "../../src/lib/ds/devices-map";
import { type Ctx, chunks, clientRows, compact, customerOf, rows, stamps, syncById, wanted } from "./context";

type Stamped = { id: string; createdAt: Date; updatedAt: Date; deletedAt: Date | null; createdById?: string | null; updatedById?: string | null };

const DRY = "dry:";
const placeholder = (id: string) => `${DRY}${id}`;
const isPlaceholder = (id: string | null | undefined) => !!id && id.startsWith(DRY);
const newer = (theirs: Date | null | undefined, mine: Date | null | undefined) => !!theirs && (!mine || theirs.getTime() > mine.getTime());
const norm = (v: string | null | undefined) => (v ?? "").trim().toLowerCase();

export async function importCore(ctx: Ctx): Promise<void> {
  await importCustomers(ctx);
  await importUsers(ctx);
  await importStaffNames(ctx);
  await importClientTables(ctx);
  await importDevices(ctx);
}

// ---------------------------------------------------------------------------------------------------------------
// Customers
// ---------------------------------------------------------------------------------------------------------------

type SrcClient = { id: string; name: string; shortName: string | null; isActive: boolean; createdAt: Date; updatedAt: Date; deletedAt: Date | null };

async function importCustomers(ctx: Ctx) {
  const T = "Customer";
  const clients = (await rows<SrcClient>(ctx, "Client", `ORDER BY "createdAt" ASC`)).filter((c) => wanted(ctx, c.id));
  const existing = await ctx.dst.customer.findMany({
    where: { companyId: ctx.companyId },
    select: { id: true, name: true, shortName: true, legacyId: true, isActive: true, updatedAt: true, deletedAt: true },
  });
  const byLegacy = new Map(existing.filter((c) => c.legacyId).map((c) => [c.legacyId as string, c]));
  const byName = new Map<string, (typeof existing)[number]>();
  for (const c of existing) if (!c.deletedAt && !c.legacyId && !byName.has(norm(c.name))) byName.set(norm(c.name), c);

  for (const cl of clients) {
    const mine = byLegacy.get(cl.id);
    if (mine) {
      ctx.customers.set(cl.id, mine.id);
      if (!newer(cl.updatedAt, mine.updatedAt)) {
        ctx.report.count(T, "same");
        continue;
      }
      ctx.report.count(T, "update");
      if (ctx.write)
        await ctx.dst.customer.update({
          where: { id: mine.id },
          data: { name: cl.name.trim(), shortName: cl.shortName, isActive: cl.isActive, deletedAt: cl.deletedAt, updatedAt: cl.updatedAt },
        });
      continue;
    }

    const same = byName.get(norm(cl.name));
    if (same) {
      byName.delete(norm(cl.name));
      ctx.customers.set(cl.id, same.id);
      ctx.report.clash(T, `client "${cl.id}" (${cl.name}) exists in both portals: linked to the FSM customer of that name`);
      ctx.report.count(T, "update");
      if (ctx.write) await ctx.dst.customer.update({ where: { id: same.id }, data: { legacyId: cl.id, shortName: same.shortName ?? cl.shortName } });
      continue;
    }

    ctx.report.count(T, "create");
    if (!ctx.write) {
      ctx.customers.set(cl.id, placeholder(cl.id));
      continue;
    }
    const made = await ctx.dst.customer.create({
      data: {
        companyId: ctx.companyId,
        type: "BUSINESS",
        name: cl.name.trim(),
        shortName: cl.shortName,
        isActive: cl.isActive,
        legacyId: cl.id,
        createdAt: cl.createdAt,
        updatedAt: cl.updatedAt,
        deletedAt: cl.deletedAt,
      },
      select: { id: true },
    });
    ctx.customers.set(cl.id, made.id);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------------------------------------------

type SrcUser = Stamped & {
  email: string;
  fullName: string | null;
  firstName: string | null;
  lastName: string | null;
  username: string | null;
  mobile: string | null;
  roleTitle: string | null;
  passwordHash: string | null;
  role: "SUPER_ADMIN" | "MASTER_ADMIN" | "STANDARD_USER" | "VIEWER";
  perms: string[] | null;
  permsCustom: boolean;
  clients: string[] | null;
  transporters: string[] | null;
  fleets: string[] | null;
  hiddenPages: string[] | null;
  hiddenWidgets: string[] | null;
  hiddenFields: string[] | null;
  note: string | null;
  isActive: boolean;
  mustChangePassword: boolean;
  failedLogins: number;
  lockedUntil: Date | null;
  lastLoginAt: Date | null;
  passwordChangedAt: Date | null;
};

/**
 * ds-job's roles are FSM roles too (they open only /ds). A ds-job Super Admin becomes an FSM Admin of the company:
 * FSM's Super Admin is the platform owner (all companies), which ds-job never had.
 */
const ROLE_MAP: Record<SrcUser["role"], Role> = {
  SUPER_ADMIN: "ADMIN",
  MASTER_ADMIN: "MASTER_ADMIN",
  STANDARD_USER: "STANDARD_USER",
  VIEWER: "VIEWER",
};
/** Someone who already has an FSM staff role keeps it (it opens /ds too); otherwise they get the ds-job role. */
const FSM_STAFF: Role[] = ["SUPER_ADMIN", "ADMIN", "DISPATCHER", "TECHNICIAN", "GATE_STAFF"];
function mergeRole(fsm: Role, dsjob: Role): Role {
  if (FSM_STAFF.includes(fsm)) return fsm;
  return dsjob;
}
const union = (a: string[] | null | undefined, b: string[] | null | undefined) => [...new Set([...(a ?? []), ...(b ?? [])])];

/** Fields ds-job owns, as FSM columns (no password, role or merge rules applied). */
function userFields(u: SrcUser) {
  const name = (u.fullName ?? "").trim() || [u.firstName, u.lastName].filter(Boolean).join(" ").trim() || u.email;
  return {
    fullName: name,
    phone: u.mobile,
    username: u.username,
    roleTitle: u.roleTitle,
    perms: u.perms ?? [],
    permsCustom: u.permsCustom,
    clients: u.clients ?? [],
    transporters: u.transporters ?? [],
    fleets: u.fleets ?? [],
    hiddenPages: u.hiddenPages ?? [],
    hiddenWidgets: u.hiddenWidgets ?? [],
    hiddenFields: u.hiddenFields ?? [],
    note: u.note,
    mustChangePassword: u.mustChangePassword,
    failedLogins: u.failedLogins,
    lockedUntil: u.lockedUntil,
    passwordChangedAt: u.passwordChangedAt,
    lastLoginAt: u.lastLoginAt,
    isActive: u.isActive,
    deletedAt: u.deletedAt,
  };
}

const randomHash = () => bcrypt.hash(randomBytes(32).toString("hex"), 11);

async function importUsers(ctx: Ctx) {
  const T = "User";
  const all = await rows<SrcUser>(ctx, "User", `ORDER BY "createdAt" ASC`);
  // With --client: people of those clients, plus Core9 staff (no client limit = every client).
  const users = all.filter((u) => ctx.onlyClients.length === 0 || !u.clients?.length || u.clients.some((c) => wanted(ctx, c)));

  const existing = await ctx.dst.user.findMany({
    where: { companyId: ctx.companyId },
    select: {
      id: true, email: true, role: true, legacyId: true, phone: true, updatedAt: true, lastLoginAt: true,
      perms: true, clients: true, transporters: true, fleets: true, hiddenPages: true, hiddenWidgets: true, hiddenFields: true,
      username: true, roleTitle: true, note: true, permsCustom: true,
    },
  });
  const byLegacy = new Map(existing.filter((u) => u.legacyId).map((u) => [u.legacyId as string, u]));
  const byEmail = new Map(existing.filter((u) => !u.legacyId).map((u) => [norm(u.email), u]));
  // Same email on an FSM account outside this company (another company or a platform super admin): noted only.
  const emails = [...new Set(users.map((u) => norm(u.email)))];
  const elsewhere = new Set<string>();
  for (const part of chunks(emails, 500)) {
    const found = await ctx.dst.user.findMany({
      where: { email: { in: part, mode: "insensitive" }, OR: [{ companyId: null }, { companyId: { not: ctx.companyId } }] },
      select: { email: true },
    });
    for (const f of found) elsewhere.add(norm(f.email));
  }
  const usernames = new Set(existing.map((u) => norm(u.username)).filter(Boolean));

  for (const u of users) {
    const email = norm(u.email);
    const role = ROLE_MAP[u.role] ?? "VIEWER";
    const fields = userFields(u);
    if (elsewhere.has(email)) ctx.report.clash(T, `ds-job user ${u.id}: the email is also used by an FSM account outside this company`);

    const mine = byLegacy.get(u.id);
    if (mine) {
      ctx.users.set(u.id, mine.id);
      if (!newer(u.updatedAt, mine.updatedAt)) {
        ctx.report.count(T, "same");
        continue;
      }
      ctx.report.count(T, "update");
      if (ctx.write)
        await ctx.dst.user.update({
          where: { id: mine.id },
          data: {
            ...fields,
            email,
            role: mergeRole(mine.role, role),
            ...(u.passwordHash ? { passwordHash: u.passwordHash } : {}),
            updatedAt: u.updatedAt,
            updatedById: u.updatedById ? (ctx.users.get(u.updatedById) ?? null) : null,
          },
        });
      continue;
    }

    const same = byEmail.get(email);
    if (same) {
      byEmail.delete(email);
      ctx.users.set(u.id, same.id);
      const merged = mergeRole(same.role, role);
      ctx.report.clash(T, `ds-job user ${u.id} exists in both portals (same email): merged into the FSM account, role ${same.role} + ${role} → ${merged}, FSM password kept`);
      ctx.report.count(T, "update");
      if (ctx.write) {
        const name = norm(u.username);
        await ctx.dst.user.update({
          where: { id: same.id },
          data: {
            legacyId: u.id,
            role: merged,
            phone: same.phone ?? u.mobile,
            username: same.username ?? (name && !usernames.has(name) ? u.username : null),
            roleTitle: same.roleTitle ?? u.roleTitle,
            note: same.note ?? u.note,
            permsCustom: same.permsCustom || u.permsCustom,
            perms: union(same.perms, u.perms),
            clients: union(same.clients, u.clients),
            transporters: union(same.transporters, u.transporters),
            fleets: union(same.fleets, u.fleets),
            hiddenPages: union(same.hiddenPages, u.hiddenPages),
            hiddenWidgets: union(same.hiddenWidgets, u.hiddenWidgets),
            hiddenFields: union(same.hiddenFields, u.hiddenFields),
            lastLoginAt: newer(u.lastLoginAt, same.lastLoginAt) ? u.lastLoginAt : same.lastLoginAt,
          },
        });
      }
      continue;
    }

    ctx.report.count(T, "create");
    if (!u.passwordHash) ctx.report.clash(T, `ds-job user ${u.id} has no password: created with a random one and must change it (a Super Admin sets a temporary one)`);
    if (!ctx.write) {
      ctx.users.set(u.id, placeholder(u.id));
      continue;
    }
    const made = await ctx.dst.user.create({
      data: {
        ...fields,
        companyId: ctx.companyId,
        email,
        role,
        passwordHash: u.passwordHash ?? (await randomHash()),
        mustChangePassword: u.passwordHash ? u.mustChangePassword : true,
        legacyId: u.id,
        // Users are read oldest first, so the person who added this one is usually already moved.
        createdById: u.createdById ? (ctx.users.get(u.createdById) ?? null) : null,
        createdAt: u.createdAt,
        updatedAt: u.updatedAt,
      },
      select: { id: true },
    });
    ctx.users.set(u.id, made.id);
    if (u.username) usernames.add(norm(u.username));
  }
}

// ---------------------------------------------------------------------------------------------------------------
// StaffName, ClientSetting, Transporter, Vehicle (ds-job's own tables: keep ids)
// ---------------------------------------------------------------------------------------------------------------

async function importStaffNames(ctx: Ctx) {
  type S = { id: string; key: string; name: string; phone: string | null; updatedAt: Date; updatedBy: string | null };
  const list = await rows<S>(ctx, "StaffName");
  const data = list.map((s) => ({
    id: s.id,
    companyId: ctx.companyId,
    key: s.key,
    name: s.name,
    phone: s.phone,
    updatedAt: s.updatedAt,
    updatedBy: s.updatedBy ? (ctx.users.get(s.updatedBy) ?? s.updatedBy) : null,
  }));
  await syncById(ctx, "StaffName", ctx.dst.staffName, data);
}

/** customerId of a client-owned row; null drops it (customerOf reports a missing customer). */
function ownerOf(ctx: Ctx, table: string, clientId: string, what: string): string | null {
  const id = customerOf(ctx, table, clientId, what);
  if (!id) return null;
  if (ctx.write && isPlaceholder(id)) {
    ctx.report.problem(table, `${what}: client "${clientId}" has no FSM customer yet`);
    return null;
  }
  return id;
}

async function importClientTables(ctx: Ctx) {
  // ClientSetting → CustomerSetting
  {
    type S = Stamped & { clientId: string; key: string; value: unknown };
    const out: Record<string, unknown>[] = [];
    for (const r of await clientRows<S>(ctx, "ClientSetting")) {
      const customerId = ownerOf(ctx, "CustomerSetting", r.clientId, `setting ${r.id}`);
      if (!customerId) {
        ctx.report.count("CustomerSetting", "skip");
        continue;
      }
      out.push({ id: r.id, companyId: ctx.companyId, customerId, key: r.key, value: r.value ?? {}, ...stamps(ctx, r) });
    }
    await syncById(ctx, "CustomerSetting", ctx.dst.customerSetting, out);
  }

  // Transporter
  {
    type S = Stamped & { clientId: string; name: string; region: string | null; contact: string | null; phone: string | null; email: string | null };
    const out: Record<string, unknown>[] = [];
    for (const r of await clientRows<S>(ctx, "Transporter")) {
      const customerId = ownerOf(ctx, "Transporter", r.clientId, `transporter ${r.id}`);
      if (!customerId) {
        ctx.report.count("Transporter", "skip");
        continue;
      }
      out.push({
        id: r.id, companyId: ctx.companyId, customerId,
        name: r.name, region: r.region, contact: r.contact, phone: r.phone, email: r.email,
        ...stamps(ctx, r),
      });
    }
    await syncById(ctx, "Transporter", ctx.dst.transporter, out);
  }

  // Vehicle
  {
    type S = Stamped & {
      clientId: string; code: string; plate: string; fleet: string | null; transporter: string | null; region: string | null; city: string | null;
      vehicleType: string | null; make: string | null; model: string | null; year: string | null; sim: string | null; device: string | null;
      deviceModel: string | null; remarks: string | null; status: string | null; hw: unknown; hwSet: unknown; backRedo: string | null;
      installDate: Date | null; inRegister: boolean; created: boolean; archived: boolean; archivedReason: string | null; source: string | null; extra: unknown;
    };
    const out: Record<string, unknown>[] = [];
    for (const r of await clientRows<S>(ctx, "Vehicle")) {
      const customerId = ownerOf(ctx, "Vehicle", r.clientId, `vehicle ${r.id}`);
      if (!customerId) {
        ctx.report.count("Vehicle", "skip");
        continue;
      }
      out.push({
        id: r.id, companyId: ctx.companyId, customerId,
        code: r.code, plate: r.plate, fleet: r.fleet, transporter: r.transporter, region: r.region, city: r.city,
        vehicleType: r.vehicleType, make: r.make, model: r.model, year: r.year, sim: r.sim, device: r.device,
        deviceModel: r.deviceModel, remarks: r.remarks, status: r.status, hw: r.hw ?? {}, hwSet: r.hwSet ?? {}, backRedo: r.backRedo,
        installDate: r.installDate, inRegister: r.inRegister, created: r.created, archived: r.archived, archivedReason: r.archivedReason,
        source: r.source ? String(r.source) : "PORTAL", extra: r.extra ?? {},
        importedAt: ctx.importedAt,
        ...stamps(ctx, r),
      });
    }
    await syncById(ctx, "Vehicle", ctx.dst.vehicle, out);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Devices
// ---------------------------------------------------------------------------------------------------------------

type SrcDevice = Stamped & {
  clientId: string; serial: string; type: string | null; model: string | null; ownership: string | null; supplier: string | null;
  stage: string | null; vid: string | null; location: string | null; notes: string | null; deviceStatus: string | null; hw: unknown;
  imei: string | null; sim: string | null; installedOn: string | null; purchaseDate: Date | null; warrantyUntil: Date | null;
  repairVendor: string | null; store: string | null; fromStore: string | null; unconfirmed: boolean; archived: boolean;
  source: string | null; extra: unknown;
};

/**
 * FSM's stock status from ds-job's stage (ds-job STAGES: Available, Allocated, Installed, Removed, Awaiting Repair,
 * Under Repair, Repaired, Scrap). Installed → USED; the repair chain, scrap and anything faulty/damaged → FAULTY (so
 * FSM does not offer it for installation); Available, Allocated, Repaired → FREE.
 */
export { statusFromStage };

/** Columns ds-job alone has, as FSM Device columns. */
function deviceOnly(d: SrcDevice, customerId: string) {
  return {
    customerId,
    model: d.model,
    ownership: d.ownership,
    supplier: d.supplier,
    stage: d.stage,
    vid: d.vid,
    location: d.location,
    notes: d.notes,
    deviceStatus: d.deviceStatus,
    hw: (d.hw ?? {}) as object,
    installedOn: d.installedOn,
    purchaseDate: d.purchaseDate,
    warrantyUntil: d.warrantyUntil,
    repairVendor: d.repairVendor,
    store: d.store,
    fromStore: d.fromStore,
    unconfirmed: d.unconfirmed,
    archived: d.archived,
    source: d.source ? String(d.source) : null,
    extra: (d.extra ?? {}) as object,
    legacyId: d.id,
  };
}

async function importDevices(ctx: Ctx) {
  const T = "Device";
  const list = await clientRows<SrcDevice>(ctx, "Device");

  // The same serial under two ds-job clients.
  const clientsBySerial = new Map<string, Set<string>>();
  for (const d of list) {
    const k = compact(d.serial);
    if (!k) continue;
    const s = clientsBySerial.get(k) ?? new Set<string>();
    s.add(d.clientId);
    clientsBySerial.set(k, s);
  }
  for (const [k, s] of clientsBySerial)
    if (s.size > 1) ctx.report.clash(T, `serial ${k} is in ds-job under ${s.size} clients (${[...s].join(", ")}): each moves as its own device`);

  const existing = await ctx.dst.device.findMany({
    where: { companyId: ctx.companyId },
    select: {
      id: true, deviceId: true, simNo: true, imei: true, deviceType: true, legacyId: true, updatedAt: true, deletedAt: true,
      installationId: true, assetId: true, customerId: true,
    },
  });
  const byLegacy = new Map(existing.filter((d) => d.legacyId).map((d) => [d.legacyId as string, d]));
  // FSM's own stock (no ds-job id yet), by serial; one ds-job device can claim each.
  const bySerial = new Map<string, (typeof existing)[number]>();
  for (const d of existing) {
    if (d.legacyId || d.deletedAt) continue;
    const k = compact(d.deviceId);
    if (k && !bySerial.has(k)) bySerial.set(k, d);
  }

  // Customer names of FSM devices that are matched by serial (for the clash note).
  const fsmCustomer = await fsmCustomerNames(ctx, list.map((d) => bySerial.get(compact(d.serial))).filter((d) => !!d));

  const fresh: Record<string, unknown>[] = [];
  for (const d of list) {
    const customerId = ownerOf(ctx, T, d.clientId, `device ${d.id}`);
    if (!customerId) {
      ctx.report.count(T, "skip");
      continue;
    }
    const mine = byLegacy.get(d.id);
    if (mine) {
      ctx.devices.set(d.id, mine.id);
      if (!newer(d.updatedAt, mine.updatedAt)) {
        ctx.report.count(T, "same");
        continue;
      }
      ctx.report.count(T, "update");
      if (ctx.write) {
        const linked = !!(mine.installationId || mine.assetId); // FSM's own installation decides the status then
        await ctx.dst.device.update({
          where: { id: mine.id },
          data: {
            ...deviceOnly(d, customerId),
            ...(mine.simNo ? {} : { simNo: d.sim ?? "" }),
            ...(mine.imei ? {} : { imei: d.imei ?? "" }),
            ...(linked ? {} : { status: statusFromStage(d.stage) }),
            ...stampsNoCreate(ctx, d),
          },
        });
      }
      continue;
    }

    const k = compact(d.serial);
    const same = k ? bySerial.get(k) : undefined;
    if (same) {
      bySerial.delete(k);
      ctx.devices.set(d.id, same.id);
      const fsmName = fsmCustomer.get(same.id);
      ctx.report.clash(T, `serial ${k} exists in both portals: ds-job client "${d.clientId}", FSM ${fsmName ? `customer "${fsmName}"` : "stock (no customer)"}; FSM status kept, empty columns filled`);
      ctx.report.count(T, "update");
      if (ctx.write) {
        // ds-job-only columns are set (FSM's own stock never had them); FSM's columns only where empty; status kept.
        await ctx.dst.device.update({
          where: { id: same.id },
          data: {
            ...deviceOnly(d, customerId),
            ...(same.simNo ? {} : { simNo: d.sim ?? "" }),
            ...(same.imei ? {} : { imei: d.imei ?? "" }),
            ...(same.deviceType ? {} : { deviceType: d.type ?? "DriveSense Device" }),
          },
        });
      }
      continue;
    }

    ctx.report.count(T, "create");
    if (!ctx.write) {
      ctx.devices.set(d.id, placeholder(d.id));
      continue;
    }
    fresh.push({
      companyId: ctx.companyId,
      deviceId: d.serial.trim(),
      simNo: d.sim ?? "",
      imei: d.imei ?? "",
      deviceType: d.type ?? "DriveSense Device",
      status: statusFromStage(d.stage),
      ...deviceOnly(d, customerId),
      ...stamps(ctx, d),
    });
  }

  if (!ctx.write || !fresh.length) return;
  for (const part of chunks(fresh, 500)) await ctx.dst.device.createMany({ data: part as never, skipDuplicates: true });
  const ids = fresh.map((f) => f.legacyId as string);
  for (const part of chunks(ids, 1000)) {
    const made = await ctx.dst.device.findMany({ where: { companyId: ctx.companyId, legacyId: { in: part } }, select: { id: true, legacyId: true } });
    for (const m of made) ctx.devices.set(m.legacyId as string, m.id);
  }
}

function stampsNoCreate(ctx: Ctx, r: Stamped) {
  const { updatedAt, updatedById, deletedAt } = stamps(ctx, r);
  return { updatedAt, updatedById, deletedAt };
}

/** FSM device id → name of the customer it is installed for (through its vehicle or installation). */
async function fsmCustomerNames(ctx: Ctx, devices: { id: string; assetId: string | null; installationId: string | null; customerId: string | null }[]) {
  const out = new Map<string, string>();
  if (!devices.length) return out;
  const assetIds = [...new Set(devices.map((d) => d.assetId).filter((x): x is string => !!x))];
  const instIds = [...new Set(devices.map((d) => d.installationId).filter((x): x is string => !!x))];
  const assets = assetIds.length ? await ctx.dst.asset.findMany({ where: { id: { in: assetIds } }, select: { id: true, customerId: true } }) : [];
  const insts = instIds.length ? await ctx.dst.installation.findMany({ where: { id: { in: instIds } }, select: { id: true, customerId: true } }) : [];
  const assetCust = new Map(assets.map((a) => [a.id, a.customerId]));
  const instCust = new Map(insts.map((i) => [i.id, i.customerId]));
  const custOf = new Map<string, string>();
  for (const d of devices) {
    const c = d.customerId ?? (d.assetId ? assetCust.get(d.assetId) : undefined) ?? (d.installationId ? instCust.get(d.installationId) : undefined);
    if (c) custOf.set(d.id, c);
  }
  const names = await ctx.dst.customer.findMany({ where: { id: { in: [...new Set(custOf.values())] } }, select: { id: true, name: true } });
  const nameOf = new Map(names.map((n) => [n.id, n.name]));
  for (const [dev, c] of custOf) {
    const n = nameOf.get(c);
    if (n) out.set(dev, n);
  }
  return out;
}
