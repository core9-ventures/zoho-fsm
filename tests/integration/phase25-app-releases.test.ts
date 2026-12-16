/**
 * The Android app releases phones update themselves from: publishing rules, the newest-version answer and the download.
 * Uses a temporary upload folder, so it never touches the real one.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BadRequestError, ConflictError } from "@/lib/errors";
import { permissionForApi } from "@/lib/permissions";
import { compareVersions, publishReleaseSchema } from "@/modules/app-releases/app-releases.schema";

let dir: string;
let service: typeof import("@/modules/app-releases/app-releases.service").appReleasesService;

// A tiny stand-in for an APK: a zip header and the name of the manifest file.
const fakeApk = (extra = "") => new File([Buffer.from(`PK\x03\x04....AndroidManifest.xml${extra}`, "latin1")], "app.apk");
const input = (versionName: string, over: Record<string, unknown> = {}) =>
  publishReleaseSchema.parse({ versionName, notes: "", required: false, ...over });

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "fs-releases-"));
  process.env.UPLOAD_DIR = dir;
  service = (await import("@/modules/app-releases/app-releases.service")).appReleasesService;
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("versions", () => {
  it("compares as numbers, not text", () => {
    expect(compareVersions("1.10.0", "1.9.0")).toBeGreaterThan(0);
    expect(compareVersions("1.0.0", "1.0.0")).toBe(0);
    expect(compareVersions("0.9.9", "1.0.0")).toBeLessThan(0);
  });
  it("accepts only three numbers", () => {
    expect(publishReleaseSchema.safeParse({ versionName: "1.0" }).success).toBe(false);
    expect(publishReleaseSchema.safeParse({ versionName: "v1.0.0" }).success).toBe(false);
    expect(publishReleaseSchema.safeParse({ versionName: "1.2.3" }).success).toBe(true);
  });
});

describe("publishing and downloading", () => {
  it("is empty at first", async () => {
    expect(await service.latest()).toBeNull();
    expect(await service.open()).toBeNull();
  });

  it("refuses a file that is not an APK, or an empty one", async () => {
    await expect(service.publish(new File([Buffer.from("hello")], "a.apk"), input("1.0.0"), "Root")).rejects.toBeInstanceOf(BadRequestError);
    await expect(service.publish(new File([], "a.apk"), input("1.0.0"), "Root")).rejects.toBeInstanceOf(BadRequestError);
    expect(await service.latest()).toBeNull();
  });

  it("publishes, answers with the newest and streams the file", async () => {
    const r = await service.publish(fakeApk(), input("1.1.0", { notes: "Faster sync", required: true }), "Root");
    expect(r.versionName).toBe("1.1.0");
    expect(r.sha256).toMatch(/^[0-9a-f]{64}$/);
    const latest = await service.latest();
    expect(latest?.versionName).toBe("1.1.0");
    expect(latest?.required).toBe(true);
    expect(latest?.downloadPath).toBe("/api/v1/app/download");
    const file = await service.open();
    expect(file?.size).toBe(latest?.size);
    const bytes = Buffer.from(await new Response(file!.stream).arrayBuffer());
    expect(bytes.length).toBe(latest?.size);
    expect(bytes.subarray(0, 4).toString("latin1")).toBe("PK\x03\x04");
  });

  it("accepts only a newer version", async () => {
    await expect(service.publish(fakeApk("x"), input("1.1.0"), "Root")).rejects.toBeInstanceOf(ConflictError);
    await expect(service.publish(fakeApk("x"), input("1.0.9"), "Root")).rejects.toBeInstanceOf(ConflictError);
    await service.publish(fakeApk("y"), input("1.10.0"), "Root");
    expect((await service.latest())?.versionName).toBe("1.10.0");
    expect((await service.latest())?.required).toBe(false);
  });

  it("stops offering the version when withdrawn", async () => {
    await service.withdraw();
    expect(await service.latest()).toBeNull();
    expect(await service.open()).toBeNull();
  });
});

describe("access", () => {
  it("the app routes need no permission of a company role", () => {
    expect(permissionForApi("/api/v1/app/latest", "GET")).toBeNull();
    expect(permissionForApi("/api/v1/app/releases", "POST")).toBeNull();
  });
});
