import "server-only";
import type { Prisma } from "@prisma/client";
import type { CurrentUser } from "@/lib/auth";
import type { AppDb } from "@/lib/db";
import { dateRangeWhere } from "@/lib/date-range";
import { BadRequestError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { paged, toSkipTake, type PagedResult } from "@/lib/pagination";
import { baseType, deleteStoredFile, isAudioType, isVideoType, nameForType, safeFileName, saveFile } from "@/lib/storage";
import { nullIfEmpty } from "@/lib/validation";
import { BOT_NAME, asksRetest, runDummyTest, testReply, vehicleInText } from "./nd.bot";
import {
  ND_ENTITY,
  completeConfig,
  ND_DEFAULT_CONFIG,
  type CreateNdEntryInput,
  type NdAuthorKind,
  type NdCheck,
  type NdEntryDto,
  type NdEntryListQuery,
  type NdEntrySlot,
  type NdFile,
  type NdMessageDto,
  type NdMessageInput,
  type NdTestConfig,
  type NdTestStatus,
} from "./nd.schema";
import { ndSource } from "./nd.data";
import { siteName, vehicleKey, type NdSite } from "./nd.source";

/**
 * Non Dedicated (ND): vehicle test entries and the per-plant chat. Gate staff see only their own plant; Admin and
 * Dispatcher see every plant. Files (Bilty photo, second file, chat photos and voice notes) are attachments kept
 * exactly as sent.
 */

const companyOf = (actor: CurrentUser) => {
  if (!actor.companyId) throw new ForbiddenError("This action needs a company account.");
  return actor.companyId;
};

/** The one plant a gate staff member works at; null for the office (every plant). */
async function ownSite(db: AppDb, actor: CurrentUser): Promise<string | null> {
  if (actor.role !== "GATE_STAFF") return null;
  const me = await db.user.findFirst({ where: { id: actor.id }, select: { ndSite: true } });
  if (!me?.ndSite) throw new ForbiddenError("Your account has no plant yet. Ask an admin to set it on your user.");
  return me.ndSite;
}

/** The plant asked for, if this user may use it. */
async function siteOrThrow(db: AppDb, actor: CurrentUser, site: string): Promise<string> {
  const own = await ownSite(db, actor);
  if (own && own !== site) throw new ForbiddenError("You can only use the plant of your account.");
  if (!(await ndSource.sites()).some((s) => s.code === site))
    throw new BadRequestError("Choose a plant from the list.", { site: ["Choose a plant from the list."] });
  return site;
}

const authorKindOf = (actor: CurrentUser): NdAuthorKind => (actor.role === "GATE_STAFF" ? "GATE" : "TEAM");

function kindOf(type: string) {
  if (type.startsWith("image/")) return "PHOTO" as const;
  if (isVideoType(type)) return "VIDEO" as const;
  if (isAudioType(type)) return "AUDIO" as const;
  return "DOCUMENT" as const;
}

const fileSelect = { id: true, fileName: true, contentType: true, kind: true, slot: true, entityId: true } as const;

async function attach(db: AppDb, companyId: string, entityType: string, entityId: string, file: File, slot?: string) {
  const type = baseType(file.type);
  const stored = await saveFile(companyId, file, { compress: true });
  try {
    return await db.attachment.create({
      data: {
        companyId,
        entityType,
        entityId,
        fileName: nameForType(safeFileName(file.name || "file"), stored.contentType),
        storageKey: stored.key,
        thumbKey: stored.thumbKey ?? null,
        contentType: stored.contentType,
        sizeBytes: stored.size,
        kind: kindOf(type),
        slot: slot ?? null,
      },
      select: fileSelect,
    });
  } catch (e) {
    await deleteStoredFile(stored.key).catch(() => undefined);
    if (stored.thumbKey) await deleteStoredFile(stored.thumbKey).catch(() => undefined);
    throw e;
  }
}

const toFile = (a: { id: string; fileName: string; contentType: string | null; kind: string; slot: string | null }): NdFile => ({
  id: a.id,
  fileName: a.fileName,
  contentType: a.contentType,
  kind: a.kind,
  slot: a.slot,
});

type EntryRow = Prisma.NdEntryGetPayload<object>;

function toEntryDto(r: EntryRow, files: NdFile[]): NdEntryDto {
  return {
    id: r.id,
    site: r.site,
    siteName: siteName(r.site),
    vehicleNo: r.vehicleNo,
    transporter: r.transporter,
    deviceId: r.deviceId,
    note: r.note,
    testStatus: r.testStatus as NdTestStatus,
    checks: (Array.isArray(r.checks) ? r.checks : []) as unknown as NdCheck[],
    result: r.result,
    attempts: r.attempts,
    testedAt: r.testedAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
    files,
  };
}

async function filesOf(db: AppDb, entityType: string, ids: string[]) {
  if (ids.length === 0) return new Map<string, NdFile[]>();
  const rows = await db.attachment.findMany({
    where: { entityType, entityId: { in: ids } },
    orderBy: { createdAt: "asc" },
    select: fileSelect,
  });
  const map = new Map<string, NdFile[]>();
  for (const a of rows) map.set(a.entityId, [...(map.get(a.entityId) ?? []), toFile(a)]);
  return map;
}

/** The same stored file shown in a second place (an entry's Bilty photo also in the chat, and the other way round). */
async function copyFile(db: AppDb, attachmentId: string, entityType: string, entityId: string, slot: string) {
  const a = await db.attachment.findFirstOrThrow({ where: { id: attachmentId } });
  await db.attachment.create({
    data: {
      companyId: a.companyId,
      entityType,
      entityId,
      fileName: a.fileName,
      storageKey: a.storageKey,
      thumbKey: a.thumbKey,
      contentType: a.contentType,
      sizeBytes: a.sizeBytes,
      kind: a.kind,
      slot,
    },
  });
}

async function botSays(db: AppDb, companyId: string, site: string, body: string, entryId?: string) {
  await db.ndMessage.create({
    data: { companyId, site, authorKind: "BOT", authorName: BOT_NAME, body, entryId: entryId ?? null },
  });
}

/** The company's ND test settings (the defaults until an admin saves them). */
async function testConfig(db: AppDb): Promise<NdTestConfig> {
  const row = await db.ndTestConfig.findFirst({ select: { maxTries: true, windowMinutes: true, checks: true } });
  return completeConfig(row);
}

/** Runs the (dummy) vehicle test once more on an entry and posts the result in the plant's chat. */
async function test(db: AppDb, companyId: string, entry: { id: string; site: string; vehicleNo: string; attempts: number }) {
  const attempt = entry.attempts + 1;
  const config = await testConfig(db);
  const outcome = runDummyTest(await ndSource.vehicle(entry.vehicleNo), attempt, config);
  await db.ndEntry.update({
    where: { id: entry.id },
    data: {
      testStatus: outcome.status,
      checks: outcome.checks as unknown as Prisma.InputJsonValue,
      result: outcome.result,
      attempts: attempt,
      testedAt: new Date(),
    },
  });
  await botSays(db, companyId, entry.site, testReply(entry.vehicleNo, outcome, attempt, config.maxTries), entry.id);
  return outcome;
}

export const ndService = {
  /** The ND test settings as they apply now. */
  testConfig: (db: AppDb) => testConfig(db),

  /** Admin saves the ND test settings; they apply to the next test. */
  async saveTestConfig(db: AppDb, actor: CurrentUser, input: NdTestConfig): Promise<NdTestConfig> {
    const companyId = companyOf(actor);
    const data = {
      maxTries: input.maxTries,
      windowMinutes: input.windowMinutes,
      checks: input.checks as unknown as Prisma.InputJsonValue,
      updatedById: actor.id,
    };
    await db.ndTestConfig.upsert({ where: { companyId }, create: { companyId, ...data }, update: data });
    return completeConfig(input);
  },

  /** Back to the defaults. */
  resetTestConfig(db: AppDb, actor: CurrentUser): Promise<NdTestConfig> {
    return ndService.saveTestConfig(db, actor, ND_DEFAULT_CONFIG);
  },

  /** The plants this user may use (gate staff: only their own). */
  async sites(db: AppDb, actor: CurrentUser): Promise<NdSite[]> {
    const own = await ownSite(db, actor);
    const all = await ndSource.sites();
    return own ? all.filter((s) => s.code === own) : all;
  },

  async listEntries(db: AppDb, actor: CurrentUser, q: NdEntryListQuery): Promise<PagedResult<NdEntryDto>> {
    const own = await ownSite(db, actor);
    const search = q.search?.trim();
    const where: Prisma.NdEntryWhereInput = {
      AND: [
        own ? { site: own } : q.site ? { site: q.site } : {},
        q.status ? { testStatus: q.status } : {},
        search
          ? {
              OR: [
                { vehicleNo: { contains: search, mode: "insensitive" } },
                { transporter: { contains: search, mode: "insensitive" } },
                { deviceId: { contains: search, mode: "insensitive" } },
              ],
            }
          : {},
        await dateRangeWhere(db, q, "createdAt"),
      ],
    };
    const [rows, total] = await Promise.all([
      db.ndEntry.findMany({ where, orderBy: { createdAt: "desc" }, ...toSkipTake(q) }),
      db.ndEntry.count({ where }),
    ]);
    const files = await filesOf(db, ND_ENTITY.ENTRY, rows.map((r) => r.id));
    return paged(rows.map((r) => toEntryDto(r, files.get(r.id) ?? [])), total, q);
  },

  /** Counts per test status (for the cards above the list). */
  async counts(db: AppDb, actor: CurrentUser): Promise<Record<NdTestStatus | "ALL", number>> {
    const own = await ownSite(db, actor);
    const groups = await db.ndEntry.groupBy({ by: ["testStatus"], where: own ? { site: own } : {}, _count: true });
    const out = { ALL: 0, WAITING: 0, OK: 0, NOT_OK: 0, ESCALATED: 0 } as Record<NdTestStatus | "ALL", number>;
    for (const g of groups) {
      out[g.testStatus as NdTestStatus] = g._count;
      out.ALL += g._count;
    }
    return out;
  },

  async getEntry(db: AppDb, actor: CurrentUser, id: string): Promise<NdEntryDto> {
    const own = await ownSite(db, actor);
    const r = await db.ndEntry.findFirst({ where: { id, ...(own ? { site: own } : {}) } });
    if (!r) throw new NotFoundError("Entry", id);
    const files = await filesOf(db, ND_ENTITY.ENTRY, [id]);
    return toEntryDto(r, files.get(id) ?? []);
  },

  /**
   * A gate asks for a vehicle test: the vehicle, the plant, the Bilty photo and a second file. The test starts at
   * once, and the entry and the bot's answer also appear in the plant's chat.
   */
  async createEntry(
    db: AppDb,
    actor: CurrentUser,
    input: CreateNdEntryInput,
    files: Partial<Record<NdEntrySlot, File>>,
  ): Promise<{ id: string }> {
    const companyId = companyOf(actor);
    const site = await siteOrThrow(db, actor, input.site);
    if (!files.BILTY) throw new BadRequestError("Add the Bilty photo.", { bilty: ["Add the Bilty photo."] });
    const vehicle = await ndSource.vehicle(input.vehicleNo);
    if (vehicle && vehicle.site !== site) {
      const message = `${vehicle.vehicleNo} belongs to another plant.`;
      throw new BadRequestError(message, { vehicleNo: [message] });
    }
    const entry = await db.ndEntry.create({
      data: {
        companyId,
        site,
        vehicleNo: vehicle?.vehicleNo ?? input.vehicleNo.toUpperCase(),
        transporter: vehicle?.transporter ?? null,
        deviceId: vehicle?.deviceId ?? null,
        note: nullIfEmpty(input.note),
      },
    });
    const bilty = await attach(db, companyId, ND_ENTITY.ENTRY, entry.id, files.BILTY, "BILTY");
    if (files.OTHER) await attach(db, companyId, ND_ENTITY.ENTRY, entry.id, files.OTHER, "OTHER");
    // The request shows in the chat like a gate message, with the Bilty photo.
    const msg = await db.ndMessage.create({
      data: {
        companyId,
        site,
        authorKind: authorKindOf(actor),
        authorName: actor.fullName,
        body: `${entry.vehicleNo} alerts${input.note ? ` · ${input.note}` : ""}`,
        entryId: entry.id,
      },
    });
    await copyFile(db, bilty.id, ND_ENTITY.MESSAGE, msg.id, "BILTY");
    await test(db, companyId, entry);
    return { id: entry.id };
  },

  /** "Check again" after the site fixed the problem. */
  async retest(db: AppDb, actor: CurrentUser, id: string): Promise<{ id: string; status: NdTestStatus }> {
    const companyId = companyOf(actor);
    const own = await ownSite(db, actor);
    const entry = await db.ndEntry.findFirst({ where: { id, ...(own ? { site: own } : {}) } });
    if (!entry) throw new NotFoundError("Entry", id);
    if (entry.testStatus === "OK") throw new BadRequestError("This vehicle already passed the test.");
    const outcome = await test(db, companyId, entry);
    return { id, status: outcome.status };
  },

  /** The latest messages of a plant's chat (oldest first), or only those after `after` (an ISO time). */
  async messages(db: AppDb, actor: CurrentUser, site: string, after?: string): Promise<NdMessageDto[]> {
    await siteOrThrow(db, actor, site);
    const since = after ? new Date(after) : null;
    const rows = await db.ndMessage.findMany({
      where: { site, ...(since && !Number.isNaN(since.getTime()) ? { createdAt: { gt: since } } : {}) },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
    rows.reverse();
    const files = await filesOf(db, ND_ENTITY.MESSAGE, rows.map((r) => r.id));
    return rows.map((r) => ({
      id: r.id,
      site: r.site,
      authorKind: r.authorKind as NdAuthorKind,
      authorName: r.authorName,
      body: r.body,
      entryId: r.entryId,
      createdAt: r.createdAt.toISOString(),
      file: files.get(r.id)?.[0] ?? null,
      mine: r.createdById === actor.id && r.authorKind !== "BOT",
    }));
  },

  /** The number of messages per plant in the last day (for the plant list of the chat). */
  async recentCounts(db: AppDb, actor: CurrentUser): Promise<Record<string, number>> {
    const own = await ownSite(db, actor);
    const groups = await db.ndMessage.groupBy({
      by: ["site"],
      where: { createdAt: { gt: new Date(Date.now() - 24 * 60 * 60_000) }, ...(own ? { site: own } : {}) },
      _count: true,
    });
    return Object.fromEntries(groups.map((g) => [g.site, g._count]));
  },

  /**
   * Sends a chat message (text and/or one file: photo, voice note or document). A gate message that names a vehicle
   * starts its test; "check again" / "dobara" tests the vehicle again. The bot answers in the same chat.
   */
  async sendMessage(db: AppDb, actor: CurrentUser, input: NdMessageInput, file?: File): Promise<{ id: string }> {
    const companyId = companyOf(actor);
    const site = await siteOrThrow(db, actor, input.site);
    const body = input.body.trim();
    if (!body && !file) throw new BadRequestError("Write a message or add a file.", { body: ["Write a message."] });
    const msg = await db.ndMessage.create({
      data: { companyId, site, authorKind: authorKindOf(actor), authorName: actor.fullName, body },
    });
    const saved = file ? await attach(db, companyId, ND_ENTITY.MESSAGE, msg.id, file) : null;
    if (actor.role === "GATE_STAFF" && body) await this.botAnswer(db, companyId, site, body, msg.id, saved);
    return { id: msg.id };
  },

  /** The bot reads a gate message. */
  async botAnswer(
    db: AppDb,
    companyId: string,
    site: string,
    body: string,
    messageId: string,
    file: { id: string; kind: string } | null,
  ) {
    const vehicles = await ndSource.vehicles(site);
    const named = vehicleInText(body, vehicles);
    if (asksRetest(body)) {
      const entry = await db.ndEntry.findFirst({
        where: {
          site,
          ...(named ? { vehicleNo: named.vehicleNo } : { testStatus: { in: ["NOT_OK", "ESCALATED"] } }),
        },
        orderBy: { createdAt: "desc" },
      });
      if (!entry) {
        await botSays(db, companyId, site, 'Which vehicle? Send the vehicle number with "check again", for example "GLTE-512 check again".');
        return;
      }
      await db.ndMessage.update({ where: { id: messageId }, data: { entryId: entry.id } });
      if (entry.testStatus === "OK") {
        await botSays(db, companyId, site, `${entry.vehicleNo} already passed: Testing OK ✔`, entry.id);
        return;
      }
      await test(db, companyId, entry);
      return;
    }
    if (!named) return;
    // A new test request from the chat: the photo sent with it is the Bilty photo.
    const entry = await db.ndEntry.create({
      data: {
        companyId,
        site,
        vehicleNo: named.vehicleNo,
        transporter: named.transporter,
        deviceId: named.deviceId,
        note: "Asked in the ND chat",
      },
    });
    await db.ndMessage.update({ where: { id: messageId }, data: { entryId: entry.id } });
    if (file?.kind === "PHOTO") await copyFile(db, file.id, ND_ENTITY.ENTRY, entry.id, "BILTY");
    await test(db, companyId, entry);
  },

  /** May this user open an ND file? (gate staff: only files of their own plant). */
  async canOpenFile(db: AppDb, actor: CurrentUser, meta: { entityType: string; entityId: string }): Promise<boolean> {
    const own = await ownSite(db, actor).catch(() => "__none__");
    const site =
      meta.entityType === ND_ENTITY.ENTRY
        ? (await db.ndEntry.findFirst({ where: { id: meta.entityId }, select: { site: true } }))?.site
        : (await db.ndMessage.findFirst({ where: { id: meta.entityId }, select: { site: true } }))?.site;
    if (!site) return false;
    return own === null || own === site;
  },
};

export { vehicleKey };
