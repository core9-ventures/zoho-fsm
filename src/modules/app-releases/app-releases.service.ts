import "server-only";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import {
  APK_MAX_MB,
  compareVersions,
  type AppRelease,
  type LatestRelease,
  type PublishReleaseInput,
} from "./app-releases.schema";
import { env } from "@/lib/env";
import { BadRequestError, ConflictError } from "@/lib/errors";

/**
 * The Android app (APK) that phones download to update themselves. It is platform-wide, not per company: only a
 * Super Admin publishes it. Files live on local disk next to the uploads, in `app-releases/android/`:
 *   fieldserve-<version>.apk   one file per release
 *   latest.json                the newest release (what phones are told about)
 */
const dir = () => path.resolve(env.UPLOAD_DIR, "app-releases", "android");
const apkPath = (version: string) => path.join(dir(), `fieldserve-${version}.apk`);
const manifestPath = () => path.join(dir(), "latest.json");

async function readManifest(): Promise<AppRelease | null> {
  try {
    return JSON.parse(await readFile(manifestPath(), "utf8")) as AppRelease;
  } catch {
    return null;
  }
}

export const appReleasesService = {
  /** The newest release, or null when none was published. */
  async latest(): Promise<LatestRelease> {
    const m = await readManifest();
    return m ? { ...m, downloadPath: "/api/v1/app/download" } : null;
  },

  /**
   * Publishes a new APK. The version must be newer than the current one, and the file must be an APK (a zip archive
   * that holds an Android manifest). A phone only installs it if it is signed with the same key as the installed app:
   * Android checks that, so a wrong file can never replace the app.
   */
  async publish(file: File, input: PublishReleaseInput, publishedBy: string): Promise<AppRelease> {
    if (file.size === 0) throw new BadRequestError("The file is empty.", { file: ["The file is empty."] });
    if (file.size > APK_MAX_MB * 1024 * 1024) {
      throw new BadRequestError(`The APK can be at most ${APK_MAX_MB} MB.`, { file: [`At most ${APK_MAX_MB} MB.`] });
    }
    const bytes = Buffer.from(await file.arrayBuffer());
    // An APK is a zip file ("PK\x03\x04") that holds AndroidManifest.xml.
    if (bytes.subarray(0, 4).toString("latin1") !== "PK\x03\x04" || !bytes.includes("AndroidManifest.xml")) {
      throw new BadRequestError("This is not an Android APK file.", { file: ["This is not an Android APK file."] });
    }
    const current = await readManifest();
    if (current && compareVersions(input.versionName, current.versionName) <= 0) {
      const message = `Version ${input.versionName} is not newer than the current ${current.versionName}.`;
      throw new ConflictError(message, { versionName: [message] });
    }

    await mkdir(dir(), { recursive: true });
    const release: AppRelease = {
      versionName: input.versionName,
      notes: input.notes,
      required: input.required,
      size: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      publishedAt: new Date().toISOString(),
      publishedBy,
    };
    await writeFile(apkPath(input.versionName), bytes);
    // The manifest is replaced in one step, so a phone never reads a half-written file.
    const tmp = `${manifestPath()}.tmp`;
    await writeFile(tmp, JSON.stringify(release, null, 2));
    await rename(tmp, manifestPath());
    return release;
  },

  /** Takes the newest release back (the previous APK files stay on disk; the manifest is removed). */
  async withdraw(): Promise<void> {
    await unlink(manifestPath()).catch(() => undefined);
  },

  /** The newest APK as a stream, for the download route. */
  async open(): Promise<{ stream: ReadableStream<Uint8Array>; size: number; fileName: string } | null> {
    const m = await readManifest();
    if (!m) return null;
    const file = apkPath(m.versionName);
    const info = await stat(file).catch(() => null);
    if (!info) return null;
    return {
      stream: Readable.toWeb(createReadStream(file)) as ReadableStream<Uint8Array>,
      size: info.size,
      fileName: `fieldserve-${m.versionName}.apk`,
    };
  },
};
