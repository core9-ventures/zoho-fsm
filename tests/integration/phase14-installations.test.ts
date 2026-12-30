/**
 * New installations recorded by technicians.
 *  - The input is validated (required fields, SIM digits, device type, coordinates in pairs).
 *  - A technician sees only their own records; the office sees all of them.
 *  - Photos: a labeled photo holds one file per phase (a new one replaces it); a phase holds one video.
 * Runs against the seeded dev database (Demo company) and removes what it creates.
 */
import { rm } from "node:fs/promises";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { removeInstallationLeftovers } from "./cleanup-installations";
import type { CurrentUser } from "@/lib/auth";
import { createDb, prismaBase, tenantContext, type AppDb } from "@/lib/db";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { toErrorResponse } from "@/lib/api";
import {
  createInstallationSchema,
  holdInstallationSchema,
  installationListQuerySchema,
  installationsService,
  INSTALLATION_CHECKLIST,
  type HoldInstallationInput,
  type InstallationInput,
} from "@/modules/installations";
import { TINY_PNG } from "../helpers/images";
import { installationParts } from "@/modules/installations/installations.schema";

const owner = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });
const stamp = Date.now().toString(36).toUpperCase();

let companyId: string;
let customerId: string;
let dispatcher: CurrentUser;
/** A super admin: only they approve a record after an office hold. */
let admin: CurrentUser;
let techA: CurrentUser;
let techB: CurrentUser;
let db: AppDb;
let dbA: AppDb;
let dbB: AppDb;
const ids: string[] = [];

const asUser = (u: { id: string; role: string; companyId: string | null; fullName: string; email: string }) =>
  ({
    id: u.id,
    role: u.role,
    customRoleId: null,
    customRoleName: null,
    permissions: [],
    companyId: u.companyId,
    fullName: u.fullName,
    email: u.email,
    via: "session",
  }) as CurrentUser;

const photo = (n: number) => new File([TINY_PNG], `p${n}.png`, { type: "image/png" });
const video = () => new File([Buffer.from("00000018667479706d703432", "hex")], "v.mp4", { type: "video/mp4" });

let seq = 0;
const input = (over: Partial<Record<keyof InstallationInput, unknown>> = {}) =>
  createInstallationSchema.parse({
    customerId,
    vehicleNo: ` jv-${stamp} `,
    deviceId: `DEV-${stamp}-${++seq}`,
    simNo: `03${String(stamp).replace(/\D/g, "").slice(-6).padStart(6, "0")}${String(seq).padStart(3, "0")}`,
    imei: `8${String(stamp).replace(/\D/g, "").slice(-8).padStart(8, "0")}${String(seq).padStart(6, "0")}`,
    installDate: "2026-11-04",
    location: "Lahore",
    latitude: "",
    longitude: "",
    deviceType: "DMS camera",
    hasTempSensor: false,
    checklist: [...INSTALLATION_CHECKLIST],
    notes: "",
    clientApprovedBy: "Test POC",
    city: "Lahore",
    fill: { lat: 31.5204, lng: 74.3587, accuracy: 20 },
    ...over,
  });

async function make(
  as: CurrentUser = techA,
  d: AppDb = dbA,
  over: Partial<Record<keyof InstallationInput, unknown>> = {},
) {
  const r = await installationsService.create(d, as, input(over));
  ids.push(r.id);
  return r.id;
}

beforeAll(async () => {
  const d = await owner.user.findFirstOrThrow({ where: { email: "dispatcher@demo.local" } });
  const a = await owner.user.findFirstOrThrow({ where: { email: "tech1@demo.local" } });
  const b = await owner.user.findFirstOrThrow({ where: { email: "tech2@demo.local" } });
  companyId = d.companyId!;
  dispatcher = asUser(d);
  admin = { ...dispatcher, role: "ADMIN" };
  techA = asUser(a);
  techB = asUser(b);
  db = createDb(tenantContext(companyId, d.id));
  dbA = createDb(tenantContext(companyId, a.id));
  dbB = createDb(tenantContext(companyId, b.id));
  customerId = (await owner.customer.findFirstOrThrow({ where: { companyId, deletedAt: null } })).id;
});

afterAll(async () => {
  const files = await owner.attachment.findMany({ where: { entityId: { in: ids } }, select: { storageKey: true } });
  for (const f of files) await rm(path.resolve(process.env.UPLOAD_DIR ?? "./uploads", f.storageKey), { force: true });
  await owner.attachment.deleteMany({ where: { entityId: { in: ids } } });
  await owner.auditLog.deleteMany({ where: { entityId: { in: ids } } });
  await removeInstallationLeftovers(owner, ids);
  await owner.installation.deleteMany({ where: { id: { in: ids } } });
  await owner.$disconnect();
  await prismaBase.$disconnect();
});

describe("validation", () => {
  it("requires the main fields and a known device type", () => {
    const bad = createInstallationSchema.safeParse({ vehicleNo: "", deviceType: "Toaster" });
    expect(bad.success).toBe(false);
  });
  it("accepts digits only in the SIM number", () => {
    expect(createInstallationSchema.safeParse({ ...input(), simNo: "abc" }).success).toBe(false);
  });
  it("needs latitude and longitude together", () => {
    const r = createInstallationSchema.safeParse({ ...input(), latitude: "31.5", longitude: "" });
    expect(r.success).toBe(false);
  });
  it("rejects a date that does not exist", () => {
    expect(createInstallationSchema.safeParse({ ...input(), installDate: "2026-13-45" }).success).toBe(false);
  });
});

describe("saving and reading", () => {
  it("saves the record with an upper-case vehicle number and the pin", async () => {
    const id = await make(techA, dbA, { latitude: "31.520400", longitude: "74.358700" });
    const got = await installationsService.get(dbA, techA, id);
    expect(got.vehicleNo).toBe(`JV-${stamp}`);
    expect(got.latitude).toBeCloseTo(31.5204, 4);
    expect(got.checklist).toHaveLength(INSTALLATION_CHECKLIST.length);
    expect(got.installDate).toBe("2026-11-04");
    expect(got.clientApprovedBy).toBe("Test POC");
  });

  it("a technician cannot complete a record without the name of the client's person who approved it", async () => {
    for (const kind of ["INSTALLATION", "REMOVAL"]) {
      const asked = createInstallationSchema.parse(input({ vehicleNo: `poc-${kind}-${stamp}`, kind, clientApprovedBy: "  " }));
      await expect(installationsService.create(dbA, techA, asked)).rejects.toBeInstanceOf(BadRequestError);
    }
  });

  it("a technician cannot complete any record type without a city, and the city is saved", async () => {
    for (const kind of ["INSTALLATION", "UNINSTALLATION", "TAMPERING", "REMOVAL"]) {
      const noCity = createInstallationSchema.parse(input({ vehicleNo: `city-${kind}-${stamp}`, kind, city: "" }));
      await expect(installationsService.create(dbA, techA, noCity)).rejects.toMatchObject({
        message: "Select the city.",
      });
    }
    const r = await installationsService.create(dbA, techA, input({ vehicleNo: `city-ok-${stamp}`, city: "Multan" }));
    ids.push(r.id);
    expect((await installationsService.get(dbA, techA, r.id)).city).toBe("Multan");
  });

  it("refuses a company that is not in this tenant", async () => {
    await expect(installationsService.create(dbA, techA, input({ customerId: "nope" }))).rejects.toBeInstanceOf(
      BadRequestError,
    );
  });

  it("a technician sees only their own records, the office sees all", async () => {
    const mine = await make(techA, dbA);
    const q = installationListQuerySchema.parse({ search: stamp });
    const a = await installationsService.list(dbA, techA, q);
    const b = await installationsService.list(dbB, techB, q);
    const office = await installationsService.list(db, dispatcher, q);
    expect(a.items.map((i) => i.id)).toContain(mine);
    expect(b.items.map((i) => i.id)).not.toContain(mine);
    expect(office.items.map((i) => i.id)).toContain(mine);
    await expect(installationsService.get(dbB, techB, mine)).rejects.toBeInstanceOf(NotFoundError);
    await expect(installationsService.canOpen(dbB, techB, mine)).resolves.toBe(false);
    await expect(installationsService.canOpen(db, dispatcher, mine)).resolves.toBe(true);
  });
});

describe("editing", () => {
  it("office can correct every field; unknown ids are refused", async () => {
    const id = await make();
    await installationsService.update(
      db,
      id,
      input({
        vehicleNo: `ab-${stamp}`,
        deviceType: "GPS tracker",
        notes: "fixed",
        checklist: ["Sim"],
        latitude: "31.1",
        longitude: "74.2",
      }),
    );
    const got = await installationsService.get(db, dispatcher, id);
    expect(got.vehicleNo).toBe(`AB-${stamp}`);
    expect(got.deviceType).toBe("GPS tracker");
    expect(got.checklist).toEqual(["Sim"]);
    expect(got.notes).toBe("fixed");
    await expect(installationsService.update(db, "nope", input())).rejects.toBeInstanceOf(NotFoundError);
  });

  it("the list returns photo previews", async () => {
    const id = await make();
    await installationsService.addFile(dbA, techA, id, photo(1));
    const r = await installationsService.list(dbA, techA, installationListQuerySchema.parse({ search: stamp }));
    const row = r.items.find((x) => x.id === id)!;
    expect(row.fileCount).toBe(1);
    expect(row.thumbs).toHaveLength(1);
  });
});

describe("photos and video", () => {
  it("keeps one file per label: a new photo replaces the old", async () => {
    const id = await make();
    await installationsService.addFile(dbA, techA, id, photo(1), { slot: "FRONT" });
    await installationsService.addFile(dbA, techA, id, photo(2), { slot: "FRONT" });
    await installationsService.addFile(dbA, techA, id, photo(3), { slot: "CABIN_1" });
    const got = await installationsService.get(dbA, techA, id);
    expect(got.files.filter((m) => m.slot === "FRONT")).toHaveLength(1);
    expect(got.files.find((m) => m.slot === "FRONT")!.fileName).toBe("p2.jpg");
    expect(got.files).toHaveLength(2);
  });

  it("holds one video (a new one replaces it) and no labeled video", async () => {
    const id = await make();
    await installationsService.addFile(dbA, techA, id, video());
    await installationsService.addFile(dbA, techA, id, video());
    const got = await installationsService.get(dbA, techA, id);
    expect(got.files.filter((m) => m.kind === "VIDEO")).toHaveLength(1);
    await expect(installationsService.addFile(dbA, techA, id, video(), { slot: "FRONT" })).rejects.toBeInstanceOf(
      BadRequestError,
    );
  });

  it("refuses an unknown label, and stores unlabeled photos as other photos", async () => {
    const id = await make();
    await expect(installationsService.addFile(dbA, techA, id, photo(1), { slot: "BOGUS" })).rejects.toBeInstanceOf(
      BadRequestError,
    );
    await installationsService.addFile(dbA, techA, id, photo(3));
    const got = await installationsService.get(dbA, techA, id);
    expect(got.photos).toHaveLength(1);
    expect(got.files).toHaveLength(0);
  });

  it("splits the photos into before and after: each part has its own labels and its own other photos", async () => {
    const id = await make();
    // The same visible name ("Front") exists in both parts, under two different labels.
    await installationsService.addFile(dbA, techA, id, photo(1), { slot: "FRONT" });
    await installationsService.addFile(dbA, techA, id, photo(2), { slot: "FRONT_2" });
    await installationsService.addFile(dbA, techA, id, photo(3), { slot: "DELIVERY_CHALLAN" });
    // Other photos add up (they do not replace each other) and stay with their part.
    await installationsService.addFile(dbA, techA, id, photo(4), { slot: "OTHER_BEFORE" });
    await installationsService.addFile(dbA, techA, id, photo(5), { slot: "OTHER_BEFORE" });
    await installationsService.addFile(dbA, techA, id, photo(6), { slot: "OTHER_AFTER" });
    await installationsService.addFile(dbA, techA, id, video());
    const got = await installationsService.get(dbA, techA, id);
    expect(got.files.filter((m) => m.kind === "PHOTO").map((m) => m.slot).sort()).toEqual(["DELIVERY_CHALLAN", "FRONT", "FRONT_2"]);
    expect(got.files.filter((m) => m.kind === "VIDEO")).toHaveLength(1);
    expect(got.photos.filter((m) => m.slot === "OTHER_BEFORE")).toHaveLength(2);
    expect(got.photos.filter((m) => m.slot === "OTHER_AFTER")).toHaveLength(1);
    // A video is never an "other" photo, and an unlabeled photo still goes under other photos.
    await expect(installationsService.addFile(dbA, techA, id, video(), { slot: "OTHER_AFTER" })).rejects.toBeInstanceOf(BadRequestError);
    await installationsService.addFile(dbA, techA, id, photo(7));
    expect((await installationsService.get(dbA, techA, id)).photos).toHaveLength(4);
  });

  it("allows 15 other photos in each part, not 15 in all", async () => {
    const id = await make();
    for (let n = 0; n < 15; n++) await installationsService.addFile(dbA, techA, id, photo(n), { slot: "OTHER_BEFORE" });
    await expect(installationsService.addFile(dbA, techA, id, photo(99), { slot: "OTHER_BEFORE" })).rejects.toBeInstanceOf(ConflictError);
    await installationsService.addFile(dbA, techA, id, photo(100), { slot: "OTHER_AFTER" });
    const got = await installationsService.get(dbA, techA, id);
    expect(got.photos.filter((m) => m.slot === "OTHER_BEFORE")).toHaveLength(15);
    expect(got.photos.filter((m) => m.slot === "OTHER_AFTER")).toHaveLength(1);
  });

  it("keeps one video in each part: a new one replaces only the video of its own part", async () => {
    const id = await make();
    await installationsService.addFile(dbA, techA, id, video(), { slot: "VIDEO_BEFORE" });
    await installationsService.addFile(dbA, techA, id, video());
    await installationsService.addFile(dbA, techA, id, video(), { slot: "VIDEO_BEFORE" });
    const got = await installationsService.get(dbA, techA, id);
    const videos = got.files.filter((m) => m.kind === "VIDEO");
    expect(videos.map((m) => m.slot ?? "after").sort()).toEqual(["VIDEO_BEFORE", "after"]);
    // The video box takes a video only.
    await expect(installationsService.addFile(dbA, techA, id, photo(1), { slot: "VIDEO_BEFORE" })).rejects.toBeInstanceOf(BadRequestError);
  });

  it("a removal shows no I Vehicle Main, ADAS or DSM photo boxes; other types show them", () => {
    const keys = (kind: string) => installationParts(kind).flatMap((p) => p.slots.map((s) => s.key));
    expect(keys("REMOVAL")).not.toEqual(expect.arrayContaining(["VEHICLE_MAIN"]));
    expect(keys("REMOVAL").some((k) => ["VEHICLE_MAIN", "VEHICLE_ADAS", "VEHICLE_DSM"].includes(k))).toBe(false);
    expect(keys("REMOVAL")).toEqual(expect.arrayContaining(["FRONT", "FRONT_2", "CONNECTION", "DELIVERY_CHALLAN"]));
    for (const kind of ["INSTALLATION", "UNINSTALLATION", "TAMPERING"])
      expect(keys(kind)).toEqual(expect.arrayContaining(["VEHICLE_MAIN", "VEHICLE_ADAS", "VEHICLE_DSM"]));
  });

  it("another technician cannot add or remove files, and a removed file disappears", async () => {
    const id = await make();
    await expect(installationsService.addFile(dbB, techB, id, photo(1))).rejects.toBeInstanceOf(NotFoundError);
    const f = await installationsService.addFile(dbA, techA, id, photo(1));
    await expect(installationsService.removeFile(dbB, techB, id, f.id)).rejects.toBeInstanceOf(NotFoundError);
    await installationsService.removeFile(db, dispatcher, id, f.id);
    expect((await installationsService.get(dbA, techA, id)).photos).toHaveLength(0);
  });

  it("deleting the record hides it", async () => {
    const id = await make();
    await installationsService.remove(db, id);
    await expect(installationsService.get(db, dispatcher, id)).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("company sites", () => {
  it("lists each company's saved sites for the location dropdown", async () => {
    const options = await installationsService.customerOptions(db);
    const site = await owner.serviceAddress.findFirstOrThrow({ where: { companyId, deletedAt: null } });
    const company = options.find((o) => o.id === site.customerId)!;
    expect(company.sites.map((s) => s.id)).toContain(site.id);
  });
});

describe("SIM format", () => {
  it("is required, and needs 10 to 25 digits", () => {
    expect(createInstallationSchema.safeParse({ ...input(), simNo: "" }).success).toBe(false);
    for (const bad of ["123", "0300-123", "12345678901234567890123456", "abc"]) {
      expect(createInstallationSchema.safeParse({ ...input(), simNo: bad }).success).toBe(false);
    }
    expect(createInstallationSchema.safeParse({ ...input(), simNo: "+92 300 1234567" }).success).toBe(true);
    // The 19-digit SIM card serial (ICCID) printed on the card is accepted too.
    expect(createInstallationSchema.safeParse({ ...input(), simNo: "8992300002913318757" }).success).toBe(true);
  });
});

describe("unique SIM", () => {
  it("refuses a SIM number that is already used", async () => {
    const sim = `0311${String(stamp).replace(/\D/g, "").slice(-7).padStart(7, "0")}`;
    await make(techA, dbA, { simNo: sim });
    await expect(make(techB, dbB, { simNo: ` ${sim} ` })).rejects.toBeInstanceOf(ConflictError);
  });
});

describe("unique device", () => {
  it("refuses a Device ID that is already installed, whatever its letter case", async () => {
    const device = `UNIQ-${stamp}`;
    await make(techA, dbA, { deviceId: device });
    await expect(make(techB, dbB, { deviceId: device.toLowerCase() })).rejects.toBeInstanceOf(ConflictError);
    await expect(installationsService.create(dbA, techA, input({ deviceId: ` ${device} ` }))).rejects.toBeInstanceOf(
      ConflictError,
    );
  });

  it("says who recorded the device first: the same vehicle is ALREADY_RECORDED, another vehicle ALREADY_IN_USE", async () => {
    const device = `WHO-${stamp}`;
    const first = await make(techA, dbA, { deviceId: device, vehicleNo: `WHO-${stamp}` });
    // Technician B saved the same job offline: same vehicle (written differently) and same device.
    const same = await make(techB, dbB, { deviceId: device, vehicleNo: ` who ${stamp} ` }).catch((e: unknown) => e);
    expect(same).toBeInstanceOf(ConflictError);
    const s = same as ConflictError;
    expect(s.code).toBe("ALREADY_RECORDED");
    expect(s.message).toContain(`by ${techA.fullName}`);
    expect(s.details).toMatchObject({ field: "deviceId", existingId: first, by: techA.fullName });
    // On another vehicle the device clashes: one of the two records is wrong.
    const other = await make(techB, dbB, { deviceId: device, vehicleNo: `OTHER-${stamp}` }).catch((e: unknown) => e);
    expect((other as ConflictError).code).toBe("ALREADY_IN_USE");
    expect((other as ConflictError).message).toContain(`is already installed on vehicle WHO-${stamp}`);
    expect((other as ConflictError).message).toContain(`recorded by ${techA.fullName}`);
    expect((other as ConflictError).errors).toHaveProperty("deviceId");
    // The phone gets the reason code and the facts in the answer.
    const answer = (await toErrorResponse(other).json()) as { code: string; details: Record<string, unknown> };
    expect(answer.code).toBe("ALREADY_IN_USE");
    expect(answer.details).toMatchObject({ vehicleNo: `WHO-${stamp}`, by: techA.fullName });
  });

  it("lets a record keep its own Device ID when edited, and frees it when deleted", async () => {
    const device = `FREE-${stamp}`;
    const id = await make(techA, dbA, { deviceId: device });
    await installationsService.update(db, id, input({ deviceId: device, notes: "same device" }));
    await installationsService.remove(db, id);
    await make(techA, dbA, { deviceId: device });
  });
});

describe("hold", () => {
  const holdInput = (over: Partial<Record<keyof HoldInstallationInput, unknown>> = {}) =>
    holdInstallationSchema.parse({
      customerId: "",
      vehicleNo: "",
      deviceId: "",
      simNo: "",
      installDate: "2026-11-04",
      location: "",
      latitude: "",
      longitude: "",
      deviceType: "",
      hasTempSensor: false,
      checklist: [],
      notes: "",
      holdReason: "Waiting for the customer",
      ...over,
    });

  it("a technician can delete their own held record, but not a completed one", async () => {
    const r = await installationsService.hold(dbA, techA, holdInput());
    await installationsService.discardHeld(dbA, techA, r.id);
    await expect(installationsService.get(dbA, techA, r.id)).rejects.toBeInstanceOf(NotFoundError);
    const done = await make();
    await expect(installationsService.discardHeld(dbA, techA, done)).rejects.toBeInstanceOf(ConflictError);
  });

  it("needs a reason to hold", () => {
    expect(holdInstallationSchema.safeParse({ ...holdInput(), holdReason: "   " }).success).toBe(false);
  });

  it("accepts a completely empty form", async () => {
    const r = await installationsService.hold(dbA, techA, holdInput());
    ids.push(r.id);
    const got = await installationsService.get(dbA, techA, r.id);
    expect(got.status).toBe("ON_HOLD");
    expect(got.holdReason).toBe("Waiting for the customer");
    expect(got.customerId).toBeNull();
    expect(got.vehicleNo).toBe("");
  });

  it("keeps what was filled in, and appears in the held list of its technician only", async () => {
    const r = await installationsService.hold(
      dbA,
      techA,
      holdInput({ customerId, vehicleNo: ` hold-${stamp} `, notes: "half done" }),
    );
    ids.push(r.id);
    const mine = await installationsService.list(dbA, techA, installationListQuerySchema.parse({ status: "ON_HOLD" }));
    expect(mine.items.map((i) => i.id)).toContain(r.id);
    const others = await installationsService.list(dbB, techB, installationListQuerySchema.parse({ status: "ON_HOLD" }));
    expect(others.items.map((i) => i.id)).not.toContain(r.id);
    const done = await installationsService.list(dbA, techA, installationListQuerySchema.parse({ status: "COMPLETED" }));
    expect(done.items.map((i) => i.id)).not.toContain(r.id);
    await expect(installationsService.get(dbB, techB, r.id)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("can be held again, then completed; completing checks every required field", async () => {
    const r = await installationsService.hold(dbA, techA, holdInput({ vehicleNo: `again-${stamp}` }));
    ids.push(r.id);
    await installationsService.hold(dbA, techA, holdInput({ vehicleNo: `again-${stamp}`, notes: "second save" }), r.id);
    expect((await installationsService.get(dbA, techA, r.id)).notes).toBe("second save");

    // The form refuses to complete without the required fields.
    expect(createInstallationSchema.safeParse({ ...holdInput(), customerId: "" }).success).toBe(false);

    // A held record does not need the client's approval yet, but completing it does.
    await expect(
      installationsService.completeHeld(dbA, techA, r.id, input({ vehicleNo: `again-${stamp}`, clientApprovedBy: "" })),
    ).rejects.toBeInstanceOf(BadRequestError);
    await installationsService.completeHeld(dbA, techA, r.id, input({ vehicleNo: `again-${stamp}` }));
    const got = await installationsService.get(dbA, techA, r.id);
    expect(got.status).toBe("COMPLETED");
    expect(got.customerId).toBe(customerId);
  });

  it("a completed record can no longer be held, completed again or have its photos removed by the technician", async () => {
    const id = await make(techA, dbA);
    await expect(installationsService.hold(dbA, techA, holdInput(), id)).rejects.toBeInstanceOf(ConflictError);
    await expect(installationsService.completeHeld(dbA, techA, id, input())).rejects.toBeInstanceOf(ConflictError);
    const file = await installationsService.addFile(dbA, techA, id, photo(1), { slot: "FRONT" });
    await expect(installationsService.removeFile(dbA, techA, id, file.id)).rejects.toBeInstanceOf(ConflictError);
  });

  it("a held record keeps its photos and lets the technician remove one", async () => {
    const r = await installationsService.hold(dbA, techA, holdInput());
    ids.push(r.id);
    const file = await installationsService.addFile(dbA, techA, r.id, photo(2), { slot: "FRONT" });
    expect((await installationsService.get(dbA, techA, r.id)).files).toHaveLength(1);
    await installationsService.removeFile(dbA, techA, r.id, file.id);
    expect((await installationsService.get(dbA, techA, r.id)).files).toHaveLength(0);
  });

  it("refuses to hold with a Device ID that is already installed, but an empty one is fine", async () => {
    const device = `HOLDDEV-${stamp}`;
    await make(techA, dbA, { deviceId: device });
    await expect(installationsService.hold(dbB, techB, holdInput({ deviceId: device }))).rejects.toBeInstanceOf(
      ConflictError,
    );
    const a = await installationsService.hold(dbB, techB, holdInput());
    const b = await installationsService.hold(dbB, techB, holdInput());
    ids.push(a.id, b.id);
  });
});

describe("where the technician filled the form", () => {
  it("is required to complete, and is saved with the record", async () => {
    await expect(make(techA, dbA, { fill: null })).rejects.toBeInstanceOf(BadRequestError);
    const id = await make(techA, dbA, { fill: { lat: 31.52, lng: 74.35, accuracy: 12.4 } });
    const got = await installationsService.get(dbA, techA, id);
    expect(got.fill).toMatchObject({ lat: 31.52, lng: 74.35, accuracy: 12 });
  });
});

describe("office puts a completed installation on hold", () => {
  it("the office can mark a held record as completed again; the technician cannot use this", async () => {
    const id = await make();
    await installationsService.putOnHold(db, dispatcher, id, "Check the photos");
    await expect(installationsService.completeByOffice(dbA, techA, id)).rejects.toBeInstanceOf(ForbiddenError);
    await installationsService.completeByOffice(db, admin, id);
    expect(await installationsService.get(db, dispatcher, id)).toMatchObject({ status: "COMPLETED", holdReason: "", holdBy: "" });
    await expect(installationsService.completeByOffice(db, admin, id)).rejects.toBeInstanceOf(ConflictError);
  });

  it("a held record with a required field still empty is refused until the office fills it in", async () => {
    const id = await make();
    await installationsService.putOnHold(db, dispatcher, id, "City missing");
    await installationsService.update(db, id, { ...input(), city: "" });
    await expect(installationsService.completeByOffice(db, admin, id)).rejects.toBeInstanceOf(BadRequestError);
    await installationsService.update(db, id, { ...input(), city: "Lahore" });
    await installationsService.completeByOffice(db, admin, id);
    expect((await installationsService.get(db, dispatcher, id)).status).toBe("COMPLETED");
  });

  it("only the office can, and it needs a completed record", async () => {
    const id = await make();
    await expect(installationsService.putOnHold(dbA, techA, id, "wrong photo")).rejects.toBeInstanceOf(ForbiddenError);
    await installationsService.putOnHold(db, dispatcher, id, "Wrong cabin photo");
    await expect(installationsService.putOnHold(db, dispatcher, id, "again")).rejects.toBeInstanceOf(ConflictError);
  });

  it("shows on the technician's On hold list with who and why; completed again, it waits for the office to approve it", async () => {
    const id = await make();
    await installationsService.putOnHold(db, dispatcher, id, "Wrong cabin photo");
    const held = await installationsService.get(dbA, techA, id);
    expect(held).toMatchObject({ status: "ON_HOLD", holdReason: "Wrong cabin photo", holdBy: dispatcher.fullName });
    const list = await installationsService.list(dbA, techA, installationListQuerySchema.parse({ status: "ON_HOLD" }));
    expect(list.items.some((x) => x.id === id && x.holdBy === dispatcher.fullName)).toBe(true);

    await installationsService.completeHeld(dbA, techA, id, input({ fill: { lat: 31.6, lng: 74.4, accuracy: 8 } }));
    expect(await installationsService.get(dbA, techA, id)).toMatchObject({ status: "IN_APPROVAL", holdBy: dispatcher.fullName });
    // Finished for the technician, so it is in their list of completed records.
    const mine = await installationsService.list(dbA, techA, installationListQuerySchema.parse({ status: "COMPLETED" }));
    expect(mine.items.some((x) => x.id === id)).toBe(true);

    await expect(installationsService.putOnHold(db, dispatcher, id, "No")).rejects.toBeInstanceOf(ForbiddenError);
    await expect(installationsService.completeByOffice(db, dispatcher, id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(installationsService.completeByOffice(db, { ...admin, customRoleId: "x" }, id)).rejects.toBeInstanceOf(ForbiddenError);
    await installationsService.putOnHold(db, admin, id, "Still the wrong photo");
    expect(await installationsService.get(dbA, techA, id)).toMatchObject({ status: "ON_HOLD", holdReason: "Still the wrong photo" });
    await installationsService.completeHeld(dbA, techA, id, input({ fill: { lat: 31.6, lng: 74.4, accuracy: 8 } }));
    await installationsService.completeByOffice(db, admin, id);
    expect(await installationsService.get(dbA, techA, id)).toMatchObject({ status: "COMPLETED", holdReason: "", holdBy: "", holdAt: null });
  });

  it("keeps the old position and the new one", async () => {
    const id = await make(techA, dbA, { fill: { lat: 31.52, lng: 74.35, accuracy: 12 } });
    await installationsService.putOnHold(db, dispatcher, id, "Wrong photo");
    await installationsService.completeHeld(dbA, techA, id, input({ fill: { lat: 31.6, lng: 74.4, accuracy: 8 } }));
    const got = await installationsService.get(dbA, techA, id);
    expect(got.fill).toMatchObject({ lat: 31.6, lng: 74.4 });
    expect(got.fillHistory).toHaveLength(1);
    expect(got.fillHistory[0]).toMatchObject({ lat: 31.52, lng: 74.35, accuracy: 12 });
  });
});

describe("record type (new installation, uninstallation, tampering)", () => {
  it("is a new installation by default and an unknown type is refused", () => {
    expect(input().kind).toBe("INSTALLATION");
    expect(createInstallationSchema.safeParse({ ...input(), kind: "REPAIR" }).success).toBe(false);
  });

  it("an uninstallation or tampering can reuse a Device ID and SIM that are already installed", async () => {
    const installed = input();
    const id = await make(techA, dbA, installed);
    const tamper = await installationsService.create(dbA, techA, { ...installed, kind: "TAMPERING" });
    ids.push(tamper.id);
    const removal = await installationsService.create(dbA, techA, { ...installed, kind: "UNINSTALLATION" });
    ids.push(removal.id);
    expect((await installationsService.get(dbA, techA, removal.id)).kind).toBe("UNINSTALLATION");
    expect((await installationsService.get(dbA, techA, tamper.id)).kind).toBe("TAMPERING");
    // A second new installation with the same Device ID is still refused.
    await expect(installationsService.create(dbA, techA, { ...installed, simNo: "03001239999" })).rejects.toBeInstanceOf(ConflictError);
    expect(id).toBeTruthy();
  });

  it("the list filters by type and the office can correct the type", async () => {
    const id = await make(techA, dbA, { kind: "TAMPERING", vehicleNo: `TF-${stamp}` });
    const only = await installationsService.list(dbA, techA, installationListQuerySchema.parse({ kind: "TAMPERING" }));
    expect(only.items.some((x) => x.id === id)).toBe(true);
    expect(only.items.every((x) => x.kind === "TAMPERING")).toBe(true);
    const news = await installationsService.list(dbA, techA, installationListQuerySchema.parse({ kind: "INSTALLATION" }));
    expect(news.items.some((x) => x.id === id)).toBe(false);

    await installationsService.update(db, id, input({ kind: "UNINSTALLATION" }));
    expect((await installationsService.get(db, dispatcher, id)).kind).toBe("UNINSTALLATION");
  });
});

describe("what is required per type", () => {
  const bare = { vehicleNo: "AB-1", deviceId: "D-1", installDate: "2026-12-08", latitude: "", longitude: "", hasTempSensor: false, checklist: [], notes: "", clientApprovedBy: "Test POC", city: "Lahore" };

  it("a new installation still needs company, SIM, IMEI, location and device type", () => {
    const r = createInstallationSchema.safeParse({ ...bare, kind: "INSTALLATION", customerId: "", simNo: "", location: "", deviceType: "" });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues.map((i) => i.path[0]).sort()).toEqual(["customerId", "deviceType", "imei", "location", "simNo"]);
  });

  it("an uninstallation or tampering needs only the vehicle number and Device ID", async () => {
    for (const kind of ["UNINSTALLATION", "TAMPERING"] as const) {
      const ok = createInstallationSchema.parse({ ...bare, vehicleNo: `AB-${stamp}-${kind}`, deviceId: `D-${stamp}-${kind}`, kind, customerId: "", simNo: "", location: "", deviceType: "", fill: { lat: 31.5, lng: 74.3, accuracy: 10 } });
      const r = await installationsService.create(dbA, techA, ok);
      ids.push(r.id);
      expect(await installationsService.get(dbA, techA, r.id)).toMatchObject({ kind, customerName: "", deviceType: "", location: "" });
    }
    expect(createInstallationSchema.safeParse({ ...bare, kind: "TAMPERING", vehicleNo: "", customerId: "", simNo: "", location: "", deviceType: "" }).success).toBe(false);
    expect(createInstallationSchema.safeParse({ ...bare, kind: "TAMPERING", deviceId: "", customerId: "", simNo: "", location: "", deviceType: "" }).success).toBe(false);
  });

  it("a SIM number that is given must still be valid", () => {
    expect(createInstallationSchema.safeParse({ ...bare, kind: "TAMPERING", customerId: "", simNo: "123", location: "", deviceType: "" }).success).toBe(false);
  });
});

describe("vehicle lookup (fills an uninstallation or tampering form)", () => {
  const plate = `LK-${stamp}`;

  it("finds the latest record of a vehicle, ignoring case, spaces and dashes", async () => {
    await make(techA, dbA, { vehicleNo: plate, installDate: "2026-10-01", location: "Old place" });
    await make(techA, dbA, { vehicleNo: plate, installDate: "2026-11-01", location: "Newer place" });
    const found = await installationsService.lookupVehicle(dbA, ` ${plate.toLowerCase().replace("-", " ")} `);
    expect(found).toMatchObject({ vehicleNo: plate, location: "Newer place", kind: "INSTALLATION", customerId });
    expect(found?.deviceId).toBeTruthy();
    expect(found?.simNo).toBeTruthy();
  });

  it("searches the whole company, not only the technician's own records", async () => {
    const other = `LK-B-${stamp}`;
    await make(techB, dbB, { vehicleNo: other });
    expect((await installationsService.lookupVehicle(dbA, other))?.vehicleNo).toBe(other);
  });

  it("prefers an installation over a later uninstallation", async () => {
    const p = `LK-C-${stamp}`;
    await make(techA, dbA, { vehicleNo: p, installDate: "2026-09-01", location: "Fitted here" });
    await make(techA, dbA, { vehicleNo: p, installDate: "2026-12-01", kind: "UNINSTALLATION", location: "Removed here" });
    expect((await installationsService.lookupVehicle(dbA, p))?.location).toBe("Fitted here");
  });

  it("returns null for an unknown vehicle, a too short number and a held record", async () => {
    expect(await installationsService.lookupVehicle(dbA, `ZZ-NOPE-${stamp}`)).toBeNull();
    expect(await installationsService.lookupVehicle(dbA, "LK")).toBeNull();
    const held = `LK-H-${stamp}`;
    const r = await installationsService.hold(dbA, techA, { ...input({ vehicleNo: held }), holdReason: "waiting", fill: null });
    ids.push(r.id);
    expect(await installationsService.lookupVehicle(dbA, held)).toBeNull();
  });
});

describe("order of records of a vehicle", () => {
  const veh = (n: string) => `OR-${n}-${stamp}`;
  const bare = (vehicleNo: string, kind: "INSTALLATION" | "UNINSTALLATION" | "TAMPERING") =>
    input({ vehicleNo, kind, deviceId: `OD-${stamp}-${++seq}`, ...(kind === "INSTALLATION" ? {} : { customerId: "", simNo: "", location: "", deviceType: "" }) });
  const save = async (as: CurrentUser, d: AppDb, vehicleNo: string, kind: "INSTALLATION" | "UNINSTALLATION" | "TAMPERING") => {
    const r = await installationsService.create(d, as, bare(vehicleNo, kind));
    ids.push(r.id);
    return r.id;
  };

  it("a vehicle with no record may be uninstalled or tampered with first", async () => {
    await save(techA, dbA, veh("a"), "UNINSTALLATION");
    await save(techA, dbA, veh("b"), "TAMPERING");
  });

  it("an installed or tampered vehicle can be tampered with or uninstalled", async () => {
    const p = veh("c");
    await save(techA, dbA, p, "INSTALLATION");
    await save(techA, dbA, p, "TAMPERING");
    await save(techA, dbA, p, "TAMPERING");
    await save(techA, dbA, p, "UNINSTALLATION");
  });

  it("an uninstalled vehicle cannot be uninstalled or tampered with again, by any technician", async () => {
    const p = veh("d");
    await save(techA, dbA, p, "UNINSTALLATION");
    for (const kind of ["UNINSTALLATION", "TAMPERING"] as const) {
      await expect(save(techA, dbA, p.toLowerCase().replace("-", " "), kind)).rejects.toMatchObject({ code: "VEHICLE_UNINSTALLED" });
      await expect(save(techB, dbB, p, kind)).rejects.toBeInstanceOf(ConflictError);
    }
  });

  it("an uninstalled vehicle can be installed again, and then uninstalled again", async () => {
    const p = veh("e");
    await save(techA, dbA, p, "UNINSTALLATION");
    await save(techA, dbA, p, "INSTALLATION");
    await save(techA, dbA, p, "UNINSTALLATION");
  });

  it("finishing a held uninstallation of an uninstalled vehicle is refused too", async () => {
    const p = veh("f");
    await save(techA, dbA, p, "UNINSTALLATION");
    const held = await installationsService.hold(dbA, techA, { ...bare(p, "UNINSTALLATION"), holdReason: "later", fill: null });
    ids.push(held.id);
    await expect(installationsService.completeHeld(dbA, techA, held.id, bare(p, "UNINSTALLATION"))).rejects.toMatchObject({ code: "VEHICLE_UNINSTALLED" });
  });

  it("the office can still correct a record to break the order", async () => {
    const p = veh("g");
    await save(techA, dbA, p, "UNINSTALLATION");
    const id = await save(techA, dbA, p, "INSTALLATION");
    await installationsService.update(db, id, bare(p, "UNINSTALLATION"));
    expect((await installationsService.get(db, dispatcher, id)).kind).toBe("UNINSTALLATION");
  });

  it("the lookup reports the latest record of any type", async () => {
    const p = veh("h");
    await save(techA, dbA, p, "INSTALLATION");
    // The same device comes off again: the vehicle has nothing left on it.
    const off = bare(p, "UNINSTALLATION");
    const first = (await installationsService.lookupVehicle(dbA, p))!;
    ids.push((await installationsService.create(dbA, techA, { ...off, deviceId: first.deviceId })).id);
    const found = await installationsService.lookupVehicle(dbA, p);
    expect(found).toMatchObject({ kind: "INSTALLATION", latestKind: "UNINSTALLATION" });
  });
});

describe("hiding the Connection photo of removals", () => {
  it("hides it from the office only, only on removals, and shows it again when switched off", async () => {
    const before = (await owner.company.findUniqueOrThrow({ where: { id: companyId } })).hideRemovalConnectionPhoto;
    const setHidden = (v: boolean) =>
      owner.company.update({ where: { id: companyId }, data: { hideRemovalConnectionPhoto: v } });
    const removal = await make(techA, dbA, { vehicleNo: `HR-${stamp}` });
    const install = await make(techA, dbA, { vehicleNo: `HI-${stamp}` });
    await owner.installation.update({ where: { id: removal }, data: { kind: "REMOVAL" } });
    for (const id of [removal, install]) {
      await installationsService.addFile(dbA, techA, id, photo(1), { slot: "FRONT" });
      await installationsService.addFile(dbA, techA, id, photo(2), { slot: "CONNECTION" });
    }
    const slots = async (d: AppDb, as: CurrentUser, id: string) =>
      (await installationsService.get(d, as, id)).files.map((f) => f.slot).sort();
    const count = async (d: AppDb, as: CurrentUser, search: string) => {
      const row = (await installationsService.list(d, as, installationListQuerySchema.parse({ search }))).items[0];
      return [row.fileCount, row.thumbs.length];
    };
    try {
      await setHidden(true);
      expect(await slots(db, dispatcher, removal)).toEqual(["FRONT"]);
      expect(await count(db, dispatcher, `HR-${stamp}`)).toEqual([1, 1]);
      expect(await slots(db, dispatcher, install)).toEqual(["CONNECTION", "FRONT"]);
      expect(await count(db, dispatcher, `HI-${stamp}`)).toEqual([2, 2]);
      expect(await slots(dbA, techA, removal)).toEqual(["CONNECTION", "FRONT"]);
      await setHidden(false);
      expect(await slots(db, dispatcher, removal)).toEqual(["CONNECTION", "FRONT"]);
      expect(await count(db, dispatcher, `HR-${stamp}`)).toEqual([2, 2]);
    } finally {
      await setHidden(before);
    }
    const keys = (hide: boolean, kind: string) => installationParts(kind, hide).flatMap((p) => p.slots.map((s) => s.key));
    expect(keys(true, "REMOVAL")).not.toContain("CONNECTION");
    expect(keys(false, "REMOVAL")).toContain("CONNECTION");
    expect(keys(true, "INSTALLATION")).toContain("CONNECTION");
  });
});
