import "server-only";
import { Prisma, type Company } from "@prisma/client";
import { companiesRepository } from "./companies.repository";
import type { CompanyDto, CompanyListItem, CompanySettingsInput, CreateCompanyInput } from "./companies.schema";
import { authService, hashPassword } from "@/modules/auth";
import type { CurrentUser } from "@/lib/auth";
import type { AppDb } from "@/lib/db";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { logoPicture } from "@/lib/photo";
import { deleteStoredFile, readStoredFile, saveFile } from "@/lib/storage";
import { nullIfEmpty } from "@/lib/validation";

/** An uploaded logo is kept as "file:<key>" in Company.logoUrl; anything else is a link from before uploads. */
const FILE = "file:";
const MAX_LOGO_MB = 5;
/** The last part of the key makes the address new with each upload, so no old picture stays in the browser. */
const logoAddress = (stored: string | null) =>
  stored?.startsWith(FILE) ? `/api/v1/company/logo?v=${stored.split("/").pop()?.slice(0, 8)}` : stored;

export function toCompanyDto(c: Company): CompanyDto {
  return {
    id: c.id,
    name: c.name,
    email: c.email,
    phone: c.phone,
    address: c.address,
    logoUrl: logoAddress(c.logoUrl),
    timeZone: c.timeZone,
    currency: c.currency,
    taxPercent: Number(c.taxPercent),
    requireSignatureOnComplete: c.requireSignatureOnComplete,
    hideRemovalConnectionPhoto: c.hideRemovalConnectionPhoto,
    isActive: c.isActive,
    createdAt: c.createdAt.toISOString(),
  };
}

const settingsData = (input: CompanySettingsInput): Prisma.CompanyUpdateInput => ({
  name: input.name,
  email: nullIfEmpty(input.email),
  phone: nullIfEmpty(input.phone),
  address: nullIfEmpty(input.address),
  timeZone: input.timeZone,
  currency: input.currency,
  taxPercent: new Prisma.Decimal(input.taxPercent),
  requireSignatureOnComplete: input.requireSignatureOnComplete,
  hideRemovalConnectionPhoto: input.hideRemovalConnectionPhoto,
});

const requireSuperAdmin = (actor: CurrentUser) => {
  if (actor.role !== "SUPER_ADMIN") throw new ForbiddenError();
};

export const companiesService = {
  /** The caller's own company. */
  async getSettings(db: AppDb, actor: CurrentUser): Promise<CompanyDto> {
    if (!actor.companyId) throw new NotFoundError("Company");
    const c = await companiesRepository.findById(db, actor.companyId);
    if (!c) throw new NotFoundError("Company");
    return toCompanyDto(c);
  },

  async updateSettings(db: AppDb, actor: CurrentUser, input: CompanySettingsInput): Promise<CompanyDto> {
    if (!actor.companyId) throw new NotFoundError("Company");
    return toCompanyDto(await companiesRepository.update(db, actor.companyId, settingsData(input)));
  },

  /** The uploaded logo of the caller's company. */
  async readLogo(db: AppDb, actor: CurrentUser): Promise<Buffer> {
    const c = actor.companyId ? await companiesRepository.findById(db, actor.companyId) : null;
    if (!c?.logoUrl?.startsWith(FILE)) throw new NotFoundError("Logo");
    return readStoredFile(c.logoUrl.slice(FILE.length));
  },

  /** Replaces the logo, or takes it away with null. The picture is redrawn small, and the old file is deleted. */
  async setLogo(db: AppDb, actor: CurrentUser, file: File | null): Promise<CompanyDto> {
    if (!actor.companyId) throw new NotFoundError("Company");
    const old = await companiesRepository.findById(db, actor.companyId);
    if (!old) throw new NotFoundError("Company");
    let logoUrl: string | null = null;
    if (file) {
      if (file.size > MAX_LOGO_MB * 1024 * 1024) throw new BadRequestError(`The logo can be at most ${MAX_LOGO_MB} MB.`);
      const picture = await logoPicture(Buffer.from(await file.arrayBuffer())).catch(() => {
        throw new BadRequestError("This is not a picture we can use. Choose a PNG, JPG or WEBP.");
      });
      const png = new File([new Uint8Array(picture)], "logo.png", { type: "image/png" });
      logoUrl = FILE + (await saveFile(actor.companyId, png, { compress: false })).key;
    }
    const saved = await companiesRepository.update(db, actor.companyId, { logoUrl });
    if (old.logoUrl?.startsWith(FILE)) await deleteStoredFile(old.logoUrl.slice(FILE.length));
    return toCompanyDto(saved);
  },

  // ---------------------------------------------------------------- Super Admin

  async list(db: AppDb, actor: CurrentUser, search?: string): Promise<CompanyListItem[]> {
    requireSuperAdmin(actor);
    const rows = await companiesRepository.list(db, search);
    return rows.map(({ users, ...c }) => ({
      ...toCompanyDto(c),
      userCount: users.length,
      adminEmails: users.filter((u) => u.role === "ADMIN" && u.isActive).map((u) => u.email),
    }));
  },

  async get(db: AppDb, actor: CurrentUser, id: string): Promise<CompanyDto> {
    requireSuperAdmin(actor);
    const c = await companiesRepository.findById(db, id);
    if (!c) throw new NotFoundError("Company", id);
    return toCompanyDto(c);
  },

  async update(db: AppDb, actor: CurrentUser, id: string, input: CompanySettingsInput): Promise<CompanyDto> {
    requireSuperAdmin(actor);
    await companiesService.get(db, actor, id);
    return toCompanyDto(await companiesRepository.update(db, id, settingsData(input)));
  },

  async create(db: AppDb, actor: CurrentUser, input: CreateCompanyInput): Promise<CompanyDto> {
    requireSuperAdmin(actor);
    try {
      const company = await companiesRepository.createWithAdmin(
        db,
        {
          name: input.name,
          email: nullIfEmpty(input.email),
          phone: nullIfEmpty(input.phone),
          timeZone: input.timeZone,
          currency: input.currency,
          taxPercent: new Prisma.Decimal(input.taxPercent),
          createdById: actor.id,
          updatedById: actor.id,
        },
        {
          fullName: input.admin.fullName,
          email: input.admin.email,
          passwordHash: await hashPassword(input.admin.password),
        },
      );
      return toCompanyDto(company);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        throw new ConflictError("That admin email is already in use.", { "admin.email": ["Already in use."] });
      }
      throw e;
    }
  },

  /** Disabling a company blocks every login of its users at once (sessions + refresh tokens). */
  async setActive(db: AppDb, actor: CurrentUser, id: string, isActive: boolean): Promise<CompanyDto> {
    requireSuperAdmin(actor);
    await companiesService.get(db, actor, id);
    const updated = await companiesRepository.update(db, id, { isActive });
    if (!isActive) {
      const users = await companiesRepository.userIdsOfCompany(db, id);
      await authService.revokeSessionsForUsers(users.map((u) => u.id));
    }
    return toCompanyDto(updated);
  },
};
