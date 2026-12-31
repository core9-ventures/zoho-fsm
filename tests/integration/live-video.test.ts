/** Live video of a camera with a made-up Hetu, in its own temporary companies. Only this computer is called. */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, HEAD } from "@/app/api/v1/tower/live/[id]/route";
import type { CurrentUser } from "@/lib/auth";
import { createDb, tenantContext, type AppDb } from "@/lib/db";
import { permissionForApi } from "@/lib/permissions";
import { signAccessToken } from "@/lib/tokens";
import { HetuError } from "@/modules/nd";
import { LIVE_FOR_ALL, LIVE_PER_USER, liveVideoPath, openLiveVideo, type LiveDeps } from "@/modules/tower";

const owner = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });
const companies: string[] = [];
const users: CurrentUser[] = [];
let db: AppDb;
let mine: string;
let other: string;

const asked: string[] = [];
/** The videos opened at the made-up Hetu. */
let videos: { signal: AbortSignal; out: ReadableStreamDefaultController<Uint8Array>; pulls: number }[] = [];
const FIRST = new Uint8Array([70, 76, 86]);
const video = (first: Uint8Array | null = FIRST): LiveDeps["open"] => async (_url, signal) => {
  const v = { signal, pulls: 0 } as (typeof videos)[number];
  const body = new ReadableStream<Uint8Array>(
    {
      start(out) {
        v.out = out;
        if (first) out.enqueue(first);
        signal.addEventListener("abort", () => {
          try {
            out.error(signal.reason);
          } catch {}
        });
      },
      pull() {
        v.pulls++;
      },
    },
    { highWaterMark: 0 },
  );
  videos.push(v);
  return new Response(body);
};
const deps = (over: Partial<LiveDeps> = {}): LiveDeps => ({
  source: () => async (_plate, channel) => {
    asked.push(`camera ${channel}`);
    return "https://video.test/live.flv";
  },
  open: video(),
  firstMs: 5_000,
  limitMs: 60_000,
  ...over,
});
const open = (over: Partial<LiveDeps> = {}, user = users[0], signal = new AbortController().signal) => openLiveVideo(db, user, mine, 1, signal, deps(over));
/** Opens as many as one person may have, which works only when every earlier slot is free again. */
const allSlotsFree = async () => {
  const all = await Promise.all(Array.from({ length: LIVE_PER_USER }, () => open()));
  await expect(open()).rejects.toMatchObject({ status: 429 });
  await Promise.all(all.map((s) => s.cancel()));
};

beforeAll(async () => {
  const vehicles: string[] = [];
  for (const name of ["Live A", "Live B"]) {
    const companyId = (await owner.company.create({ data: { name: `${name} ${Date.now()}` } })).id;
    companies.push(companyId);
    const c = await owner.customer.create({ data: { companyId, name } });
    vehicles.push((await owner.vehicle.create({ data: { companyId, customerId: c.id, code: "LIVE-1", plate: "LIVE-1", inRegister: true } })).id);
  }
  [mine, other] = vehicles;
  for (let i = 0; i <= LIVE_FOR_ALL / LIVE_PER_USER; i++) {
    const u = await owner.user.create({ data: { companyId: companies[0], fullName: "t", email: `live-${i}-${Date.now()}@test.local`, role: "ADMIN", passwordHash: "x" } });
    users.push({ id: u.id, role: "ADMIN", companyId: companies[0], fullName: "t", customRoleId: null, permissions: [] } as unknown as CurrentUser);
  }
  db = createDb(tenantContext(companies[0], users[0].id));
});
beforeEach(() => {
  asked.length = 0;
  videos = [];
});
afterAll(async () => {
  const where = { companyId: { in: companies } };
  await owner.vehicle.deleteMany({ where });
  await owner.customer.deleteMany({ where });
  await owner.auditLog.deleteMany({ where });
  await owner.user.deleteMany({ where });
  await owner.company.deleteMany({ where: { id: { in: companies } } });
  await owner.$disconnect();
});

describe("opening a live video", () => {
  it("does not know a vehicle of another company, and asks Hetu nothing", async () => {
    await expect(openLiveVideo(db, users[0], other, 1, new AbortController().signal, deps())).rejects.toMatchObject({ status: 404 });
    expect(asked).toEqual([]);
  });

  it("passes the video on piece by piece and writes down who opened which camera", async () => {
    const reader = (await open()).getReader();
    expect((await reader.read()).value).toEqual(FIRST);
    // Nothing is taken from Hetu before the browser asks for it.
    await new Promise((r) => setTimeout(r, 20));
    expect(videos[0].pulls).toBe(0);
    const next = reader.read();
    videos[0].out.enqueue(new Uint8Array([1, 2]));
    expect((await next).value).toEqual(new Uint8Array([1, 2]));
    await reader.cancel();
    const rows = await owner.auditLog.findMany({ where: { entityId: mine } });
    expect(rows).toMatchObject([{ userId: users[0].id, entityType: "TowerVehicle", action: "VIEW", after: { liveVideo: "Road (ADAS)" } }]);
    expect(JSON.stringify(rows)).not.toMatch(/LIVE-1|video\.test/);
  });

  it("says so when Hetu is not connected or gives no usable address", async () => {
    await expect(open({ source: () => null })).rejects.toMatchObject({ status: 503, code: "LIVE_NOT_CONNECTED" });
    await expect(open({ paused: async () => true })).rejects.toMatchObject({ code: "LIVE_PAUSED" });
    const away = Object.assign(new HetuError("500"), { offline: true });
    await expect(open({ source: () => async () => Promise.reject(away) })).rejects.toMatchObject({ code: "LIVE_OFFLINE" });
    for (const url of [null, "file:///etc/passwd"]) await expect(open({ source: () => async () => url })).rejects.toMatchObject({ status: 502, code: "LIVE_NO_ADDRESS" });
    await expect(open({ source: () => async () => Promise.reject(new Error("LIVE-1")) })).rejects.toMatchObject({ code: "LIVE_NO_ADDRESS" });
    await expect(open({ source: () => () => new Promise(() => {}), firstMs: 20 })).rejects.toMatchObject({ code: "LIVE_NO_ADDRESS" });
    expect(videos).toEqual([]);
    await allSlotsFree();
  });

  it("gives an error when the camera sends nothing", async () => {
    await expect(open({ open: video(null), firstMs: 20 })).rejects.toMatchObject({ status: 504, code: "LIVE_NO_VIDEO" });
    expect(videos[0].signal.aborted).toBe(true);
    for (const answer of [async () => new Response("no", { status: 404 }), async () => new Response(""), async () => Promise.reject(new Error("x"))])
      await expect(open({ open: answer })).rejects.toMatchObject({ status: 504, code: "LIVE_NO_VIDEO" });
    await allSlotsFree();
  });
});

describe("ending a live video", () => {
  it("frees the slot and stops Hetu when the browser stops reading or the person leaves", async () => {
    await (await open()).cancel();
    const leaving = new AbortController();
    const reader = (await open({}, users[0], leaving.signal)).getReader();
    await reader.read();
    const waiting = reader.read();
    leaving.abort();
    expect(await waiting).toMatchObject({ done: true });
    // Also when the person leaves while the camera is still being opened, or left before that.
    const early = new AbortController();
    const opening = open({ open: video(null) }, users[0], early.signal);
    await vi.waitFor(() => expect(videos).toHaveLength(3));
    early.abort();
    await expect(opening).rejects.toMatchObject({ code: "LIVE_CLOSED" });
    await expect(open({}, users[0], early.signal)).rejects.toMatchObject({ code: "LIVE_CLOSED" });
    expect(videos.map((v) => v.signal.aborted)).toEqual([true, true, true]);
    await allSlotsFree();
  });

  it("frees the slot when the camera stops or breaks off", async () => {
    for (const end of ["close", "error"] as const) {
      const reader = (await open()).getReader();
      await reader.read();
      const next = reader.read();
      videos.at(-1)!.out[end]();
      expect(await next).toMatchObject({ done: true });
    }
    await allSlotsFree();
  });

  it("ends by itself when its time is up, also when nobody is reading", async () => {
    const [reading, idle] = await Promise.all([open({ limitMs: 30 }), open({ limitMs: 30 })]);
    const reader = reading.getReader();
    await reader.read();
    expect(await reader.read()).toMatchObject({ done: true });
    await vi.waitFor(() => expect(videos.every((v) => v.signal.aborted)).toBe(true));
    await idle.cancel();
    await allSlotsFree();
  });

  it("closes the real connection too", async () => {
    let gone = false;
    const server = createServer((_req, res) => {
      const timer = setInterval(() => res.write(Buffer.alloc(1000, 1)), 5);
      res.on("close", () => {
        gone = true;
        clearInterval(timer);
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/live.flv`;
    try {
      const reader = (await open({ source: () => async () => url, open: (u, signal) => fetch(u, { signal }) })).getReader();
      for (let i = 0; i < 3; i++) expect((await reader.read()).value!.length).toBeGreaterThan(0);
      await reader.cancel();
      await vi.waitFor(() => expect(gone).toBe(true));
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
});

describe("limits", () => {
  it("allows a few videos per person and a number for everybody together", async () => {
    await allSlotsFree();
    const all = [];
    for (const u of users.slice(0, -1)) for (let i = 0; i < LIVE_PER_USER; i++) all.push(await open({}, u));
    expect(all).toHaveLength(LIVE_FOR_ALL);
    await expect(open()).rejects.toMatchObject({ status: 429, message: expect.stringContaining("You already have") });
    await expect(open({}, users.at(-1))).rejects.toMatchObject({ status: 429, message: expect.stringContaining("Too many live videos") });
    await all[0].cancel();
    await (await open({}, users.at(-1))).cancel();
    await Promise.all(all.slice(1).map((s) => s.cancel()));
  });
});

describe("the address in FieldServe", () => {
  const call = (path: string, token = "bad", id = other) =>
    GET(new NextRequest(`http://localhost${path}`, { headers: { authorization: `Bearer ${token}` } }), { params: Promise.resolve({ id }) });

  it("needs a sign-in, the Control tower permission and a known camera", async () => {
    expect(permissionForApi(`/api/v1/tower/live/${mine}`, "GET")).toBe("tower:view");
    expect((await call(liveVideoPath(other, 5))).status).toBe(400);
    expect((await call(`/api/v1/tower/live/${other}`)).status).toBe(400);
    expect((await call(liveVideoPath(other, 1))).status).toBe(401);
    const tokenOf = async (u: CurrentUser) => (await signAccessToken({ sub: u.id, cid: u.companyId, role: "ADMIN", name: "t", email: "t@test.local" })).token;
    // A vehicle of another company, so that this never gets as far as the real Hetu.
    const res = await call(liveVideoPath(other, 1), await tokenOf(users[0]));
    expect([res.status, (await res.json()).success]).toEqual([404, false]);
    await owner.user.update({ where: { id: users[1].id }, data: { role: "TECHNICIAN" } });
    expect((await call(liveVideoPath(other, 1), await tokenOf(users[1]))).status).toBe(403);
    expect(HEAD().status).toBe(405);
  });
});
