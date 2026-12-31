/** Settings, Connections: made-up logins against a made-up DriveSense. Puts back whatever was saved before. */
import { PrismaClient, type Connection } from "@prisma/client";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { connectionsService } from "@/modules/connections";
import { startConnections } from "@/modules/connections/connections.store";
import { createDb, tenantContext } from "@/lib/db";
import { withSaved } from "@/lib/saved-settings";

const owner = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });
const app = { id: "", role: "SUPER_ADMIN", customRoleId: null, companyId: null, fullName: "Test Owner" };
const secret = `pw-${Date.now().toString(36)}-hidden`;
const values = { DRIVESENSE_API_URL: "https://drivesense.test/api/", DRIVESENSE_USERNAME: "reader", DRIVESENSE_PASSWORD: secret };
let before: Connection[] = [];
let companyId = "";
const started = new Date();

/** A DriveSense that knows only this password. */
const fakeDriveSense = () =>
  vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
    const ok = JSON.parse(String(init.body)).password === secret;
    return new Response(ok ? JSON.stringify({ token: "t" }) : "{}", { status: ok ? 200 : 401, headers: { "content-type": "application/json" } });
  });

beforeAll(async () => {
  before = await owner.connection.findMany();
  await owner.connection.deleteMany();
  companyId = (await owner.company.create({ data: { name: `Conn ${started.getTime()}` } })).id;
  app.id = (await owner.user.findFirstOrThrow({ select: { id: true } })).id;
  await startConnections();
});
afterEach(() => vi.unstubAllGlobals());
afterAll(async () => {
  await owner.connection.deleteMany();
  if (before.length) await owner.connection.createMany({ data: before });
  await owner.auditLog.deleteMany({ where: { entityType: "Connection", byName: "Test Owner", createdAt: { gte: started } } });
  await owner.company.delete({ where: { id: companyId } });
  await owner.$disconnect();
});

describe("connections", () => {
  it("does not save a login that fails, unless asked to", async () => {
    fakeDriveSense();
    const wrong = { key: "drivesense", values: { ...values, DRIVESENSE_PASSWORD: "wrong" } };
    expect(await connectionsService.save(app, wrong)).toMatchObject({ ok: false, saved: false });
    expect(await owner.connection.count()).toBe(0);
    expect(await connectionsService.save(app, { ...wrong, anyway: true })).toMatchObject({ ok: false, saved: true });
  });

  it("saves a login that works, encrypted, and uses it at once", async () => {
    fakeDriveSense();
    expect(await connectionsService.save(app, { key: "drivesense", values })).toMatchObject({ ok: true, saved: true });
    expect(withSaved({ DRIVESENSE_PASSWORD: "server" }).DRIVESENSE_PASSWORD).toBe(secret);
    const row = await owner.connection.findUniqueOrThrow({ where: { key: "drivesense" } });
    expect(JSON.stringify(row)).not.toContain(secret);
    // Nothing the page, or the log, gets may hold the password.
    const cards = await connectionsService.list(app);
    expect(cards.find((c) => c.key === "drivesense")).toMatchObject({ state: "saved", test: { ok: true }, shown: { DRIVESENSE_USERNAME: "reader" } });
    const log = await owner.auditLog.findMany({ where: { entityType: "Connection", createdAt: { gte: started } } });
    expect(log.map((l) => l.reason)).toEqual(expect.arrayContaining(["Login added", "Login changed"]));
    expect(JSON.stringify([cards, log, await connectionsService.history(app)])).not.toContain(secret);
  });

  it("connects Hetu with the token of DriveSense and never gives that token to the page", async () => {
    let good = false;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
      if (url.endsWith("Users/authenticate")) return json({ token: "t" });
      if (url.endsWith("ApiSchedule/GetApiToken")) return json({ result: { token: "borrowed-token-9x7z" } });
      const auth = new Headers(init?.headers).get("authorization");
      return json(good && url === "https://h.test/vehicle-openapi/device/list" && auth === "borrowed-token-9x7z" ? { code: 200, data: [{}, {}] } : { code: 401 });
    });
    const input = { key: "hetu", values: { HETU_API_URL: "https://h.test" } };
    expect(await connectionsService.save(app, input)).toMatchObject({ ok: false, saved: false });
    good = true;
    expect(await connectionsService.save(app, input)).toMatchObject({ ok: true, saved: true, note: expect.stringContaining("ends in 9x7z). 2 devices") });
    const cards = await connectionsService.list(app);
    expect(cards.find((c) => c.key === "hetu")).toMatchObject({ state: "saved", tokenFrom: "drivesense" });
    expect(JSON.stringify([cards, await connectionsService.history(app)])).not.toContain("borrowed-token");
    await connectionsService.remove(app, "hetu");
  });

  it("is hidden from a company's own queries and from everyone but a super admin", async () => {
    const tenant = createDb(tenantContext(companyId, null));
    expect(await tenant.$rawInContext((tx) => tx.connection.findMany())).toEqual([]);
    for (const who of [
      { ...app, role: "DISPATCHER" },
      { ...app, role: "VIEWER" },
      { ...app, role: "ADMIN", customRoleId: "r1" },
      // The admin of another company in the same app.
      { ...app, role: "ADMIN", companyId },
    ]) {
      await expect(connectionsService.list(who)).rejects.toThrow(/Only/);
      await expect(connectionsService.save(who, { key: "drivesense", values })).rejects.toThrow(/Only/);
      await expect(connectionsService.test(who, "drivesense")).rejects.toThrow(/Only/);
      await expect(connectionsService.remove(who, "drivesense")).rejects.toThrow(/Only/);
    }
  });

  it("goes back to the server's own login after removing", async () => {
    await connectionsService.remove(app, "drivesense");
    expect(await owner.connection.count()).toBe(0);
    expect(withSaved({ DRIVESENSE_PASSWORD: "server" }).DRIVESENSE_PASSWORD).toBe("server");
  });
});
