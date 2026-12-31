/**
 * Folders of old pictures: they hang on the vehicle, are stored once, and make no visit. Runs against the seeded dev
 * database (Demo company) and removes what it creates.
 */
import { rm } from "node:fs/promises";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prismaBase } from "@/lib/db";
import type { ClientRef, CurrentUser } from "@/lib/ds/auth";
import { createDb, tenantContext } from "@/lib/ds/db";
import { loadFleet } from "@/modules/ds/fleet";
import { canUploadOldPictures, oldPicturesService } from "@/modules/ds/pictures/old-pictures.service";
import { picturesService } from "@/modules/ds/pictures/pictures.service";
import { TINY_PNG } from "../helpers/images";

const owner = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });
const stamp = Date.now().toString(36).toUpperCase();
let user: CurrentUser;
let client: ClientRef;
let db: ReturnType<typeof createDb>;
const files = (...paths: string[]) => paths.map((path) => ({ path, size: 1 }));
const png = () => new File([TINY_PNG], "x.png", { type: "image/png" });

beforeAll(async () => {
  const admin = await owner.user.findFirstOrThrow({ where: { email: "dispatcher@demo.local" } });
  const companyId = admin.companyId!;
  const c = await owner.customer.create({ data: { companyId, name: `Pics ${stamp}`, legacyId: `pc${stamp}` } });
  client = { id: c.id, key: c.legacyId!, companyId, name: c.name, shortName: null, timeZone: "Asia/Karachi", currency: "PKR" };
  user = {
    id: admin.id, email: admin.email, fullName: admin.fullName, role: "SUPER_ADMIN", perms: ["pics", "create"], hiddenPages: [], hiddenFields: [], hiddenWidgets: [], readOnly: false,
    client, clients: [client], fleets: null, viewFleets: [], transporters: [], core9: true, fsm: { id: admin.id, companyId, role: "ADMIN", customRoleId: null },
  } as unknown as CurrentUser;
  db = createDb(tenantContext(client, admin.id, null));
  for (const [n, fleet] of [["A", "One"], ["B", "Two"]])
    await owner.vehicle.create({ data: { companyId, customerId: c.id, code: `${n}${stamp}`, plate: `${n}-${stamp}`, fleet, status: "Active", inRegister: true } });
});

afterAll(async () => {
  const where = { customerId: client.id };
  for (const f of await owner.attachment.findMany({ where, select: { storageKey: true, thumbKey: true } }))
    for (const k of [f.storageKey, f.thumbKey]) if (k) await rm(path.resolve(process.env.UPLOAD_DIR ?? "./uploads", k), { force: true });
  await owner.attachment.deleteMany({ where });
  await owner.auditLog.deleteMany({ where });
  await owner.vehicle.deleteMany({ where });
  await owner.customer.delete({ where: { id: client.id } });
  await owner.$disconnect();
  await prismaBase.$disconnect();
});

describe("old picture folders", () => {
  const A = () => `Old/A-${stamp}/Before/2024-05-12 front.png`;

  it("is for Core9's office only", () => {
    expect(canUploadOldPictures(user)).toBe(true);
    expect(canUploadOldPictures({ ...user, core9: false })).toBe(false);
  });

  it("says what each file is before anything is stored", async () => {
    const { rows } = await oldPicturesService.plan(db, user, files(A(), "Old/ZZ-0000/After/a.png", `Old/A-${stamp}/note.pdf`));
    expect(rows).toMatchObject([{ ready: true, plate: `A-${stamp}`, category: "Before" }, { ready: false }, { ready: false, why: "Not a picture" }]);
    expect(await owner.attachment.count({ where: { customerId: client.id } })).toBe(0);
  });

  it("stores a picture once, on the vehicle, without a visit", async () => {
    expect(await oldPicturesService.add(db, user, A(), png())).toEqual({ stored: true });
    expect(await oldPicturesService.add(db, user, A(), png())).toEqual({ stored: false });
    expect(await oldPicturesService.add(db, user, `Old/B-${stamp}/After/1.png`, png())).toEqual({ stored: true });
    expect((await oldPicturesService.plan(db, user, files(A()))).rows[0]).toMatchObject({ ready: false, why: "Already uploaded" });
    await expect(oldPicturesService.add(db, user, "Old/ZZ-0000/After/a.png", png())).rejects.toThrow("No vehicle");
    const all = await picturesService.all(user, await loadFleet(user));
    expect(all.map((p) => [p.visit.plate, p.category, p.visit.date, p.folder]).sort()).toEqual([[`A-${stamp}`, "Before", "2024-05-12", true], [`B-${stamp}`, "After", null, true]]);
    expect(await owner.serviceRecord.count({ where: { customerId: client.id } })).toBe(0);
  });

  it("puts a picture whose name says nothing on the vehicle a person chose, and takes it off again", async () => {
    const vid = `A${stamp}`;
    expect((await oldPicturesService.plan(db, user, files("image.png"))).rows[0]).toMatchObject({ ready: false, vid: "" });
    expect((await oldPicturesService.plan(db, user, files("image.png"), vid)).rows[0]).toMatchObject({ ready: true, vid });
    await expect(oldPicturesService.add(db, user, "image.png", png(), { vid: "NOPE" })).rejects.toThrow("no longer in the fleet");
    expect(await oldPicturesService.add(db, user, "image.png", png(), { vid, category: "During" })).toEqual({ stored: true });
    expect(await oldPicturesService.add(db, user, "image.png", png(), { vid })).toEqual({ stored: false });
    const mine = async () => picturesService.ofVehicle(user, await loadFleet(user), vid);
    const added = (await mine()).find((p) => p.category === "During")!;
    expect(added.visit.plate).toBe(`A-${stamp}`);
    await picturesService.remove(db, user, added.id, "Wrong vehicle");
    expect((await mine()).map((p) => p.id)).not.toContain(added.id);
    // Deleted by mistake: it can be added again.
    expect(await oldPicturesService.add(db, user, "image.png", png(), { vid })).toEqual({ stored: true });
    await picturesService.remove(db, user, (await mine()).find((p) => !p.category)!.id, "Test over");
  });

  it("shows a person limited to one fleet only that fleet's pictures", async () => {
    const limited = createDb(tenantContext(client, (await owner.user.findFirstOrThrow({ where: { email: "tech1@demo.local" } })).id, ["One"]));
    expect(await limited.attachment.count({ where: { entityType: "VEHICLE_PICTURE" } })).toBe(1);
  });
});
