import "server-only";
import { Prisma } from "@prisma/client";
import { usersRepository } from "./users.repository";
import { userListWhere, usersService } from "./users.service";
import {
  STAFF_ROLES,
  WEEK_DAYS,
  createUserSchema,
  technicianProfileSchema,
  type CreateUserInput,
  type StaffRole,
  type UserListQuery,
  type WeekDay,
} from "./users.schema";
import type { CurrentUser } from "@/lib/auth";
import type { AppDb } from "@/lib/db";
import { BadRequestError, ForbiddenError } from "@/lib/errors";
import { buildWorkbook, EXPORT_MAX_ROWS, numberText, readTable, readUpload, type TableColumns, type TableRow } from "@/lib/excel";
import type { ImportChange, ImportChoice, ImportOutcome, ImportReport, ImportRowIssue } from "@/lib/excel-import";
import { emailSchema } from "@/modules/auth/auth.schema";
import { dateRangeWhere } from "@/lib/date-range";

/** Passwords are hashed one by one, so a file is kept small. */
export const USER_IMPORT_MAX_ROWS = 200;

type Key =
  | "fullName"
  | "email"
  | "phone"
  | "role"
  | "customRole"
  | "password"
  | "skills"
  | "hourlyRate"
  | "workStart"
  | "workEnd"
  | "workingDays"
  | "color";

/** One row = one staff user. Technician columns are read for technicians only. */
const COLS: TableColumns<Key> = {
  fullName: { header: "Full Name", aliases: ["Name"], required: true },
  email: { header: "Email", required: true },
  phone: { header: "Phone" },
  role: { header: "Role" },
  customRole: { header: "Custom Role" },
  password: { header: "Password", aliases: ["First Password", "Initial Password"] },
  skills: { header: "Skills" },
  hourlyRate: { header: "Hourly Rate", aliases: ["Rate"] },
  workStart: { header: "Work Start", aliases: ["Start Time", "Shift Start"] },
  workEnd: { header: "Work End", aliases: ["End Time", "Shift End"] },
  workingDays: { header: "Working Days", aliases: ["Days"] },
  color: { header: "Color", aliases: ["Colour", "Calendar Color"] },
};
const KEYS = Object.keys(COLS) as Key[];
const HEADERS = KEYS.map((k) => COLS[k].header);
const SHEET = "Users";
const lower = (s: string) => s.trim().toLowerCase();
const squash = (s: string) => lower(s).replace(/[^a-z]/g, "");

const ROLE_OF: Record<string, StaffRole> = { admin: "ADMIN", dispatcher: "DISPATCHER", technician: "TECHNICIAN" };
// Gate staff need a plant, so they are added on the Users screen, not by Excel.
const ROLE_LABEL: Record<StaffRole, string> = {
  ADMIN: "Admin",
  DISPATCHER: "Dispatcher",
  TECHNICIAN: "Technician",
  GATE_STAFF: "ND technician",
};
const DAY_OF: Record<string, WeekDay> = Object.fromEntries(
  WEEK_DAYS.flatMap((d) => {
    const full = { MON: "monday", TUE: "tuesday", WED: "wednesday", THU: "thursday", FRI: "friday", SAT: "saturday", SUN: "sunday" }[d];
    return [
      [lower(d), d],
      [full, d],
    ];
  }),
);
const sortDays = (days: string[]) => [...new Set(days)].sort((a, b) => WEEK_DAYS.indexOf(a as WeekDay) - WEEK_DAYS.indexOf(b as WeekDay));
const skillSet = (skills: string[]) => [...new Set(skills.map(lower))].sort().join(",");
const list = (raw: string) => raw.split(/[,;]/).map((s) => s.trim()).filter(Boolean);

type ProfileValues = { skills: string[]; hourlyRate: number; workStart: string; workEnd: string; workingDays: WeekDay[]; color: string };

async function analyze(db: AppDb, actor: CurrentUser, rows: TableRow<Key>[]) {
  const invalid: ImportRowIssue[] = [];
  const customRoles = new Map(
    (await db.customRole.findMany({ select: { id: true, name: true, baseRole: true } })).map((c) => [lower(c.name), c]),
  );
  const users = await db.user.findMany({
    select: {
      id: true,
      email: true,
      fullName: true,
      phone: true,
      role: true,
      technicianProfile: {
        select: { skills: true, hourlyRate: true, workStart: true, workEnd: true, workingDays: true, color: true, deletedAt: true },
      },
    },
  });
  const byEmail = new Map(users.map((u) => [lower(u.email), u]));
  // A deleted user still holds its email address, so a new user cannot reuse it.
  const deleted = new Set(
    (
      await db.$rawInContext((tx) =>
        tx.user.findMany({ where: { companyId: actor.companyId!, deletedAt: { not: null } }, select: { email: true } }),
      )
    ).map((u) => lower(u.email)),
  );

  const fresh: CreateUserInput[] = [];
  const choices: ImportChoice[] = [];
  const updates = new Map<string, { id: string; user: Prisma.UserUpdateInput; profile: Prisma.TechnicianProfileUpdateInput | null }>();
  let unchanged = 0;
  const seen = new Set<string>();

  for (const r of rows) {
    const bad = (reason: string) => invalid.push({ row: r.row, label: r.email || r.fullName, reason });
    const email = emailSchema.safeParse(r.email);
    if (!email.success) {
      bad(email.error.issues[0].message);
      continue;
    }
    if (seen.has(email.data)) {
      bad(`${email.data} is listed twice.`);
      continue;
    }
    seen.add(email.data);
    const name = r.fullName.trim();
    if (!name) {
      bad("Full Name is required.");
      continue;
    }
    const roleText = squash(r.role);
    const role = roleText ? ROLE_OF[roleText] : undefined;
    if (roleText && !role) {
      bad("Role must be Admin, Dispatcher or Technician.");
      continue;
    }

    // The technician settings, read from the columns (blank = the default for a new technician).
    let rate = 0;
    if (r.hourlyRate.trim()) {
      const n = numberText(r.hourlyRate);
      if (n === null) {
        bad("Hourly Rate must be a number.");
        continue;
      }
      rate = n;
    }
    const days = list(r.workingDays).map((d) => DAY_OF[lower(d)]);
    if (days.some((d) => !d)) {
      bad("Working Days must be days such as Mon, Tue, Wed.");
      continue;
    }
    const hhmm = (s: string) => (/^\d:\d{2}$/.test(s.trim()) ? `0${s.trim()}` : s.trim());
    const profile = technicianProfileSchema.safeParse({
      skills: list(r.skills),
      hourlyRate: rate,
      workStart: hhmm(r.workStart) || "09:00",
      workEnd: hhmm(r.workEnd) || "18:00",
      workingDays: days.length ? sortDays(days as string[]) : ["MON", "TUE", "WED", "THU", "FRI"],
      color: r.color.trim() || "#3b82f6",
    });

    const have = byEmail.get(email.data);
    if (have) {
      if (!(STAFF_ROLES as readonly string[]).includes(have.role)) {
        bad(`${email.data} belongs to a ${have.role.toLowerCase().replace("_", " ")} account.`);
        continue;
      }
      if (actor.customRoleId) {
        bad("You can only change users whose access is within your own.");
        continue;
      }
      // An existing user: the role, custom role and password are never changed by an import; blank cells never erase.
      const changes: ImportChange[] = [];
      const userData: Prisma.UserUpdateInput = {};
      if (name !== have.fullName) {
        changes.push({ field: "Full name", old: have.fullName, new: name });
        userData.fullName = name;
      }
      const phone = r.phone.trim();
      if (phone && phone !== (have.phone ?? "")) {
        changes.push({ field: "Phone", old: have.phone ?? "", new: phone });
        userData.phone = phone;
      }
      const stored = have.technicianProfile && !have.technicianProfile.deletedAt ? have.technicianProfile : null;
      let profileData: Prisma.TechnicianProfileUpdateInput | null = null;
      if (have.role === "TECHNICIAN" && stored) {
        if (!profile.success) {
          bad(profile.error.issues[0].message);
          continue;
        }
        const p: ProfileValues = profile.data;
        const pd: Prisma.TechnicianProfileUpdateInput = {};
        if (r.skills.trim() && skillSet(p.skills) !== skillSet(stored.skills)) {
          changes.push({ field: "Skills", old: stored.skills.join(", "), new: p.skills.join(", ") });
          pd.skills = [...new Set(p.skills)];
        }
        if (r.hourlyRate.trim() && p.hourlyRate !== Number(stored.hourlyRate)) {
          changes.push({ field: "Hourly rate", old: String(Number(stored.hourlyRate)), new: String(p.hourlyRate) });
          pd.hourlyRate = new Prisma.Decimal(p.hourlyRate);
        }
        if (r.workStart.trim() && p.workStart !== stored.workStart) {
          changes.push({ field: "Work start", old: stored.workStart, new: p.workStart });
          pd.workStart = p.workStart;
        }
        if (r.workEnd.trim() && p.workEnd !== stored.workEnd) {
          changes.push({ field: "Work end", old: stored.workEnd, new: p.workEnd });
          pd.workEnd = p.workEnd;
        }
        if (r.workingDays.trim() && sortDays(p.workingDays).join(",") !== sortDays(stored.workingDays).join(",")) {
          changes.push({ field: "Working days", old: stored.workingDays.join(", "), new: p.workingDays.join(", ") });
          pd.workingDays = p.workingDays;
        }
        if (r.color.trim() && lower(p.color) !== lower(stored.color)) {
          changes.push({ field: "Color", old: stored.color, new: p.color });
          pd.color = p.color;
        }
        if (Object.keys(pd).length > 0) profileData = pd;
      }
      if (changes.length === 0) {
        unchanged++;
        continue;
      }
      const key = `u|${have.id}`;
      choices.push({ key, row: r.row, label: `${name} (${email.data})`, what: ROLE_LABEL[have.role as StaffRole] ?? "User", changes });
      updates.set(key, { id: have.id, user: userData, profile: profileData });
      continue;
    }

    if (deleted.has(email.data)) {
      bad(`${email.data} belonged to a deleted user and cannot be used again.`);
      continue;
    }
    if (!role) {
      bad("Role is required for a new user: Admin, Dispatcher or Technician.");
      continue;
    }
    let customRoleId: string | null = null;
    if (r.customRole.trim()) {
      const c = customRoles.get(lower(r.customRole));
      if (!c || c.baseRole !== role) {
        bad(`Custom role "${r.customRole}" does not exist or does not match the ${ROLE_LABEL[role]} role.`);
        continue;
      }
      customRoleId = c.id;
    }
    if (actor.customRoleId && (role !== actor.role || customRoleId !== actor.customRoleId)) {
      bad("You can only add a user with your own role.");
      continue;
    }
    if (role === "TECHNICIAN" && !profile.success) {
      bad(profile.error.issues[0].message);
      continue;
    }
    if (!r.password) {
      bad("Password is required for a new user.");
      continue;
    }
    const parsed = createUserSchema.safeParse({
      fullName: name,
      email: email.data,
      phone: r.phone,
      role,
      customRoleId,
      password: r.password,
      ...(role === "TECHNICIAN" && profile.success ? { technicianProfile: profile.data } : {}),
    });
    if (!parsed.success) {
      bad(parsed.error.issues[0].message);
      continue;
    }
    fresh.push(parsed.data);
  }

  const report: ImportReport = {
    total: rows.length,
    added: [{ label: "new users", count: fresh.length }],
    unchangedCount: unchanged,
    choices,
    invalid,
  };
  return { report, fresh, updates };
}

async function load(file: File) {
  return readTable(
    await readUpload(file),
    SHEET,
    COLS,
    "The file has no users. Fill the rows under the header.",
    USER_IMPORT_MAX_ROWS,
  );
}

export const usersExcel = {
  async preview(db: AppDb, actor: CurrentUser, file: File): Promise<ImportReport> {
    if (!actor.companyId) throw new ForbiddenError("This action needs a company account.");
    return (await analyze(db, actor, await load(file))).report;
  },

  /**
   * Creates the new users with the passwords of the file. `update` lists the keys of the existing users whose stored
   * name, phone or technician settings the file's values replace (their role and password are never changed).
   */
  async import(db: AppDb, actor: CurrentUser, file: File, update: string[]): Promise<ImportOutcome> {
    if (!actor.companyId) throw new ForbiddenError("This action needs a company account.");
    const { report, fresh, updates } = await analyze(db, actor, await load(file));
    const chosen = update.filter((k) => updates.has(k));
    await db.$withTx(async () => {
      for (const input of fresh) await usersService.create(db, actor, input);
      for (const k of chosen) {
        const u = updates.get(k)!;
        if (Object.keys(u.user).length > 0) await usersRepository.update(db, u.id, u.user);
        if (u.profile) await db.technicianProfile.update({ where: { userId: u.id }, data: u.profile });
      }
    });
    const parts: string[] = [];
    if (fresh.length) parts.push(`${fresh.length} new users`);
    if (chosen.length) parts.push(`${chosen.length} updated`);
    const kept = report.choices.length - chosen.length;
    if (kept > 0) parts.push(`${kept} kept as before`);
    if (report.invalid.length) parts.push(`${report.invalid.length} rows skipped`);
    return { message: parts.length ? parts.join(", ") : "Nothing to save", invalid: report.invalid };
  },

  async sample(): Promise<Buffer> {
    const row = (v: Partial<Record<Key, string>>) => KEYS.map((k) => v[k] ?? "");
    return buildWorkbook(
      {
        name: SHEET,
        headers: HEADERS,
        widths: [24, 30, 16, 14, 18, 18, 30, 12, 12, 12, 26, 10],
        textColumns: [3, 9, 10],
        rows: [
          row({
            fullName: "Bilal Ahmed",
            email: "bilal.ahmed@example.com",
            phone: "03001234567",
            role: "Technician",
            password: "Welcome#2026",
            skills: "GPS installation, Dashcam, Wiring",
            hourlyRate: "800",
            workStart: "09:00",
            workEnd: "18:00",
            workingDays: "Mon, Tue, Wed, Thu, Fri",
            color: "#3b82f6",
          }),
          row({
            fullName: "Sana Khan",
            email: "sana.khan@example.com",
            phone: "03217654321",
            role: "Technician",
            password: "Welcome#2026",
            skills: "Fuel sensor, GPS installation",
            hourlyRate: "900",
            workingDays: "Mon, Tue, Wed, Thu, Fri, Sat",
          }),
          row({ fullName: "Hamza Ali", email: "hamza.ali@example.com", role: "Dispatcher", password: "Welcome#2026" }),
        ],
      },
      [
        "How to fill the Users sheet",
        `One row per user, at most ${USER_IMPORT_MAX_ROWS} users per file (each password is hashed one by one).`,
        "Full Name and Email are required. The email is the sign-in name and is matched without caring about capital letters.",
        "Role (new users): Admin, Dispatcher or Technician.",
        "Custom Role: optional, the exact name of a custom role from Role management. It must match the Role.",
        "Password: required for a new user: at least 8 characters with an uppercase letter, a lowercase letter, a number and a symbol. Ask users to change it after their first sign-in, and delete this file once the import is done: it holds passwords.",
        "Skills: separated by commas. Hourly Rate: a number. Work Start and Work End: HH:mm (24 hours), default 09:00 and 18:00. Working Days: Mon, Tue … (default Monday to Friday). Color: a hex color like #3b82f6. These are used for technicians only.",
        "A user whose email already exists is matched, not duplicated: you are asked whether to keep the old name, phone and technician settings or use the new ones. The role, custom role and password of an existing user are never changed by an import.",
        "A cell left empty never erases what is already stored.",
        "The columns can be in any order. The rows in the Users sheet are dummy examples, not real people, and their password is only an example.",
      ],
    );
  },

  /** The users as an Excel file (no passwords). Role and the technician columns are in the layout the import reads. */
  async export(db: AppDb, q: Pick<UserListQuery, "role" | "status" | "search" | "from" | "to">): Promise<Buffer> {
    const users = await db.user.findMany({
      where: { AND: [userListWhere(q), await dateRangeWhere(db, q, "createdAt")] },
      orderBy: { fullName: "asc" },
      take: EXPORT_MAX_ROWS + 1,
      select: {
        fullName: true,
        email: true,
        phone: true,
        role: true,
        isActive: true,
        lastLoginAt: true,
        customRole: { select: { name: true } },
        technicianProfile: {
          select: { skills: true, hourlyRate: true, workStart: true, workEnd: true, workingDays: true, color: true, deletedAt: true },
        },
      },
    });
    if (users.length > EXPORT_MAX_ROWS) {
      throw new BadRequestError(`More than ${EXPORT_MAX_ROWS} users match. Narrow the search and export again.`);
    }
    return buildWorkbook({
      name: SHEET,
      headers: [...HEADERS.filter((h) => h !== "Password"), "Status", "Last Sign-in"],
      widths: [24, 30, 16, 14, 18, 30, 12, 12, 12, 26, 10, 10, 18],
      textColumns: [3, 8, 9],
      rows: users.map((u) => {
        const p = u.technicianProfile && !u.technicianProfile.deletedAt ? u.technicianProfile : null;
        return [
          u.fullName,
          u.email,
          u.phone ?? "",
          ROLE_LABEL[u.role as StaffRole] ?? u.role,
          u.customRole?.name ?? "",
          p ? p.skills.join(", ") : "",
          p ? Number(p.hourlyRate) : null,
          p?.workStart ?? "",
          p?.workEnd ?? "",
          p ? p.workingDays.join(", ") : "",
          p?.color ?? "",
          u.isActive ? "Active" : "Inactive",
          u.lastLoginAt ? u.lastLoginAt.toISOString().slice(0, 16).replace("T", " ") : "",
        ];
      }),
    });
  },
};
