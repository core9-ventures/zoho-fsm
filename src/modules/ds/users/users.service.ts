import "server-only";
import { Prisma, type User } from "@prisma/client";
import type { CurrentUser } from "@/lib/ds/auth";
import { systemDb, withAuditNote } from "@/lib/ds/db";
import { fleetKey, isCore9Email, NO_FLEET } from "@/lib/ds/client-access";
import { fleetTypes } from "@/lib/ds/clients";
import { env } from "@/lib/ds/env";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "@/lib/ds/errors";
import { generatePassword } from "@/lib/ds/password";
import { DS_FSM_ROLES, dsRoleOf, isAdminRole, type AppRole } from "@/lib/ds/roles";
import type { AppRole as FsmRole } from "@/lib/roles"; // ds-port: keep (FSM's role names)
import { hashPassword } from "@/modules/auth"; // ds-port: keep (FSM's password hashing, one login for both)
import { pkMobile } from "@/lib/ds/role-titles";
import { withinReach } from "./users.rules";
import type { UserInput } from "./users.schema";

/*
 * FSM merge: a "person" is an FSM User of Core9's company (the company that owns the DriveSense clients), and only one
 * whose FSM role opens the DriveSense pages (lib/ds/roles DS_ROLE_OF). ds-job's roles are FSM roles too (Master Admin,
 * Standard User, Viewer: they open only /ds), so the role chosen here is saved as it is. FSM staff (Admin, Dispatcher)
 * also open /ds; their role is changed only on FSM's own Users page. Super Admin is FSM's platform role (no company):
 * it is never given or taken away here. Passwords are FSM's: bcrypt from modules/auth, temporary ones from lib/password.
 * Technicians and gate staff stay on FSM's own Users page.
 */

/** ds role -> FSM role (the reverse of DS_ROLE_OF, without Super Admin). */
const FSM_ROLE_OF: Record<Exclude<AppRole, "SUPER_ADMIN">, FsmRole> = {
  MASTER_ADMIN: "MASTER_ADMIN",
  STANDARD_USER: "STANDARD_USER",
  VIEWER: "VIEWER",
};
/** FSM's own staff roles that also open /ds: kept as they are here. */
const FSM_STAFF: FsmRole[] = ["ADMIN", "DISPATCHER"];
const fsmRoleOf = (role: AppRole): FsmRole => {
  if (role === "SUPER_ADMIN")
    throw new BadRequestError("Super Admin is a platform role and cannot be given here.", {
      role: ["Pick Master Admin, Standard User or Viewer"],
    });
  return FSM_ROLE_OF[role];
};

/** The FSM company whose people these screens manage (Core9's: the one the DriveSense clients belong to). */
const companyOf = (u: CurrentUser) => u.client.companyId;

/** People have one login for every client of the company, so this module works in system context; actions check access. */
const db = (u: CurrentUser) => systemDb("ds-users-admin", u.id);

/** Who these screens may see and change: the company's people with a DriveSense role. */
const peopleWhere = (u: CurrentUser): Prisma.UserWhereInput => ({
  companyId: companyOf(u),
  role: { in: DS_FSM_ROLES.filter((r) => r !== "SUPER_ADMIN") },
});

/** An FSM User row in ds-job's shape (ds role, mobile), as the Users page and the rules expect. */
export type DsPerson = Omit<User, "role"> & {
  role: AppRole;
  fsmRole: FsmRole;
  mobile: string | null;
  firstName: string | null;
  lastName: string | null;
};
export function toDsPerson(row: User): DsPerson {
  return {
    ...row,
    role: dsRoleOf(row.role as FsmRole) ?? "VIEWER",
    fsmRole: row.role as FsmRole,
    mobile: row.phone,
    // FSM keeps only the full name (no first/last name columns).
    firstName: null,
    lastName: null,
  };
}

function assertDomain(email: string) {
  const allowed = env.ALLOWED_EMAIL_DOMAINS;
  if (allowed.length && !allowed.includes(email.split("@")[1] ?? ""))
    throw new BadRequestError(`Only these email domains can be given a login: ${allowed.join(", ")}.`, {
      email: ["Domain not allowed"],
    });
}

function assertReach(u: CurrentUser, p: Parameters<typeof withinReach>[1]) {
  if (!withinReach(u, p))
    throw new ForbiddenError("Only a Super Admin can manage someone with more access than yours.");
}

/** FSM rule: a company always keeps at least one active Admin (without a custom role). */
async function assertNotLastAdmin(u: CurrentUser, target: User, message: string) {
  if (target.role !== "ADMIN" || target.customRoleId !== null || !target.isActive) return;
  const others = await db(u).user.count({
    where: { companyId: companyOf(u), role: "ADMIN", customRoleId: null, isActive: true, id: { not: target.id } },
  });
  if (others < 1) throw new ConflictError(message);
}

/** P2002 on (companyId, email) -> a readable conflict. */
function rethrowDuplicate(e: unknown): never {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")
    throw new ConflictError("This email is already a user (possibly a deleted one).", { email: ["Already a user"] });
  throw e;
}

async function findPerson(u: CurrentUser, id: string) {
  const ex = await db(u).user.findFirst({ where: { id, ...peopleWhere(u) } });
  if (!ex) throw new NotFoundError("User", id);
  return ex;
}

export const usersService = {
  list: async (u: CurrentUser) =>
    (
      await db(u).user.findMany({ where: peopleWhere(u), orderBy: [{ isActive: "desc" }, { fullName: "asc" }] })
    ).map(toDsPerson),

  /**
   * The fleets that can be ticked per client: its usual types, and whatever else its register holds. `customerId` holds
   * the client's ds-job key ("ul"), the id User.clients and User.fleets store.
   */
  async fleetOptions(u: CurrentUser) {
    const rows = await db(u).vehicle.groupBy({
      by: ["customerId", "fleet"],
      where: { customerId: { in: u.clients.map((c) => c.id) }, archived: false },
    });
    return u.clients.map((c) => {
      const used = rows.filter((r) => r.customerId === c.id).map((r) => r.fleet || NO_FLEET);
      const names = [...new Set([...fleetTypes(c), ...used.filter((f) => f !== NO_FLEET).sort()])];
      if (used.includes(NO_FLEET)) names.push(NO_FLEET);
      return {
        customerId: c.key,
        fleets: names.map((f) => ({ key: fleetKey(c, f), label: f === NO_FLEET ? "No fleet type" : f })),
      };
    });
  },

  /** Add (id null) or edit a person. A new person gets a temporary password, shown once. */
  async save(u: CurrentUser, id: string | null, input: UserInput) {
    const companyId = companyOf(u);
    const first = input.firstName?.trim() || null;
    const last = input.lastName?.trim() || null;
    // First and last name, when given, make up the full name everything else shows (FSM stores only the full name).
    const fullName = [first, last].filter(Boolean).join(" ") || input.fullName;
    const username = input.username?.trim().toLowerCase() || null;
    if (username) {
      const taken = await db(u).user.findFirst({
        where: { companyId, username, ...(id ? { id: { not: id } } : {}) },
      });
      if (taken) throw new ConflictError("This username is taken.", { username: ["Already taken"] });
      if (await db(u).user.findFirst({ where: { companyId, email: username } }))
        throw new ConflictError("This username is taken.", { username: ["Already taken"] });
    }
    const keys = new Set(u.clients.map((c) => c.key));
    const clients = input.clients.filter((c) => keys.has(c));
    const ds = {
      fullName,
      username,
      phone: pkMobile(input.mobile),
      roleTitle: input.roleTitle ?? null,
      permsCustom: input.perms !== null,
      perms: input.perms ?? [],
      clients,
      transporters: input.transporters,
      fleets: input.fleets.filter((f) => clients.includes(f.split(":")[0])),
      hiddenPages: input.hiddenPages,
      hiddenFields: input.hiddenFields,
      hiddenWidgets: input.hiddenWidgets,
      note: input.note || null,
    };
    const ex = id ? await findPerson(u, id) : null;
    const staff = !!ex && FSM_STAFF.includes(ex.role as FsmRole);
    if (staff && dsRoleOf(ex.role as FsmRole) !== input.role)
      throw new BadRequestError("This person is Core9 staff: change their role on the Users page in Settings.", {
        role: ["Change it on the Users page in Settings"],
      });
    const role = staff ? (ex.role as FsmRole) : fsmRoleOf(input.role);
    if (ex) assertReach(u, toDsPerson(ex));
    assertReach(u, { ...ds, role: input.role });
    if (!staff && isAdminRole(input.role) && !isCore9Email(ex?.email ?? input.email, env.CORE9_DOMAINS))
      throw new BadRequestError("Only Core9 staff can be an admin. Pick Standard User or Viewer.", {
        role: ["Core9 staff only"],
      });
    if (id && ex) {
      if (ex.role !== role) await assertNotLastAdmin(u, ex, "Keep at least one active Admin in the company.");
      // A custom FSM role belongs to its base role: changing the role drops it.
      const data = { ...ds, role, ...(ex.role !== role ? { customRoleId: null } : {}), updatedById: u.id };
      return {
        user: await withAuditNote({ action: "Updated user", label: fullName, byName: u.fullName }, () =>
          db(u).user.update({ where: { id }, data }),
        ),
        password: null,
      };
    }
    assertDomain(input.email);
    if (await db(u).user.findFirst({ where: { companyId, email: input.email } }))
      throw new ConflictError("This email is already a user.", { email: ["Already a user"] });
    const password = generatePassword();
    const user = await withAuditNote({ action: "Added user", label: fullName, byName: u.fullName }, async () =>
      db(u)
        .user.create({
          data: {
            ...ds,
            companyId,
            role,
            email: input.email,
            passwordHash: await hashPassword(password),
            mustChangePassword: true,
            createdById: u.id,
          },
        })
        .catch(rethrowDuplicate),
    );
    return { user, password };
  },

  assertEmail: assertDomain,

  /** Gives someone who already has an account the open client too, with these fleets. What they had stays. */
  async addClient(u: CurrentUser, email: string, fleets: string[]) {
    const ex = await db(u).user.findFirst({ where: { email, ...peopleWhere(u) } });
    if (!ex) throw new ConflictError("Has an account that is managed on the Users page in Settings.");
    assertReach(u, toDsPerson(ex));
    return withAuditNote({ action: "Updated user", label: ex.fullName, byName: u.fullName }, () =>
      db(u).user.update({
        where: { id: ex.id },
        data: {
          clients: [...new Set([...ex.clients, u.client.key])],
          fleets: [...new Set([...ex.fleets, ...fleets.filter((f) => f.startsWith(`${u.client.key}:`))])],
          updatedById: u.id,
        },
      }),
    );
  },

  /** Switch access on/off (legacy users.js:123-126): never your own, and keep one active Admin. */
  async setActive(u: CurrentUser, id: string, on: boolean) {
    if (!on && id === u.id) throw new ConflictError("You can't switch off your own access.");
    const ex = await findPerson(u, id);
    assertReach(u, toDsPerson(ex));
    if (!on) await assertNotLastAdmin(u, ex, "Keep at least one active Admin in the company.");
    return withAuditNote(
      { action: on ? "Switched user access on" : "Switched user access off", label: ex.fullName, byName: u.fullName },
      () => db(u).user.update({ where: { id }, data: { isActive: on, updatedById: u.id } }),
    );
  },

  /** New temporary password, shown once. Unlocks the account. */
  async resetPassword(u: CurrentUser, id: string) {
    const ex = await findPerson(u, id);
    assertReach(u, toDsPerson(ex));
    const password = generatePassword();
    await withAuditNote({ action: "Reset password", label: ex.fullName, byName: u.fullName }, async () =>
      db(u).user.update({
        where: { id },
        data: {
          passwordHash: await hashPassword(password),
          mustChangePassword: true,
          passwordChangedAt: new Date(),
          failedLogins: 0,
          lockedUntil: null,
          updatedById: u.id,
        },
      }),
    );
    return { email: ex.email, password };
  },

  requests: (u: CurrentUser) =>
    db(u).accessRequest.findMany({ where: { companyId: companyOf(u) }, orderBy: { createdAt: "desc" } }),

  /** Approve (creates the person with the chosen role and a temporary password) or decline an access request. */
  async decideRequest(u: CurrentUser, id: string, approve: boolean, role: UserInput["role"]) {
    const r = await db(u).accessRequest.findFirst({ where: { id, companyId: companyOf(u) } });
    if (!r) throw new NotFoundError("Access request", id);
    let password: string | null = null;
    if (approve) {
      const res = await usersService.save(u, null, {
        email: r.email,
        fullName: r.name || r.email,
        roleTitle: null,
        role,
        perms: null,
        clients: [u.client.key],
        transporters: [],
        fleets: [],
        hiddenPages: [],
        hiddenFields: [],
        hiddenWidgets: [],
        note: r.note ? `Requested: ${r.note}` : "Approved from an access request",
      });
      password = res.password;
    }
    await db(u).accessRequest.update({
      where: { id },
      data: { status: approve ? "Approved" : "Declined", decidedAt: new Date(), decidedBy: u.fullName },
    });
    return { email: r.email, password };
  },

  /** ds-job's sign-in log (imported history; FSM's own sign-in does not write it). */
  loginLog: (u: CurrentUser) =>
    db(u).loginLog.findMany({ where: { companyId: companyOf(u) }, orderBy: { at: "desc" }, take: 500 }),
};
