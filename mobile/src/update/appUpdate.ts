import { useSyncExternalStore } from "react";
import { Capacitor } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { FileTransfer } from "@capacitor/file-transfer";
import { FileOpener } from "@capacitor-community/file-opener";
import { apiBaseUrl } from "../config";
import { FULL_VERSION } from "../version";
import { compareVersions } from "@/modules/app-releases/app-releases.schema";

/** The newest release the server offers (the same shape as GET /api/v1/app/latest). */
export type Release = {
  versionName: string;
  notes: string;
  required: boolean;
  size: number;
  sha256: string;
  publishedAt: string;
  downloadPath: string;
};

export type UpdateState = {
  /** idle: not checked yet. */
  status: "idle" | "checking" | "uptodate" | "available" | "downloading" | "error";
  release: Release | null;
  /** 0 to 1 while downloading. */
  progress: number;
  /** A message for the screen (check or download failed). */
  error: string | null;
  /** The technician closed the banner of an optional update (until the app is opened again). */
  dismissed: boolean;
};

const CHECK_EVERY_MS = 6 * 60 * 60_000;
const CHECK_TIMEOUT_MS = 10_000;
const APK_TYPE = "application/vnd.android.package-archive";
const LAST_CHECK_KEY = "fs.update.checkedAt";

let state: UpdateState = { status: "idle", release: null, progress: 0, error: null, dismissed: false };
const listeners = new Set<() => void>();
const set = (patch: Partial<UpdateState>) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
};

export function useUpdate(): UpdateState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

/** Updating works only in the Android app; in a browser the screens just say nothing. */
export const canSelfUpdate = () => Capacitor.getPlatform() === "android";

/** True when an update that must be installed first is waiting. */
export const isBlocked = (s: UpdateState) => !!s.release?.required;

/** The first check after the app process starts always asks, so a required update is enforced on every start. */
let askedThisRun = false;

/**
 * Asks the server for the newest version. The check when the app opens always asks; later quiet checks (the app
 * coming back to the front) are skipped within 6 hours. A manual one (the button) always asks and reports
 * "up to date" or the problem.
 */
export async function checkForUpdate(manual = false): Promise<void> {
  if (!canSelfUpdate() || state.status === "checking" || state.status === "downloading") return;
  if (!manual && askedThisRun) {
    const last = Number(localStorage.getItem(LAST_CHECK_KEY) ?? 0);
    if (Date.now() - last < CHECK_EVERY_MS) return;
  }
  askedThisRun = true;
  set({ status: "checking", error: null });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS);
  try {
    const res = await fetch(`${apiBaseUrl()}/api/v1/app/latest`, { signal: controller.signal });
    const json = (await res.json()) as { success?: boolean; data?: { release: Release | null } };
    if (!res.ok || !json.success) throw new Error("bad answer");
    localStorage.setItem(LAST_CHECK_KEY, String(Date.now()));
    const release = json.data?.release ?? null;
    if (release && compareVersions(release.versionName, FULL_VERSION) > 0) {
      set({ status: "available", release, progress: 0, error: null });
    } else {
      set({ status: "uptodate", release: null, progress: 0, error: null });
    }
  } catch {
    // A quiet check that cannot reach the server says nothing (the phone is often offline).
    set(manual ? { status: "error", error: "Could not check for updates. Check your connection and try again." } : { status: state.release ? "available" : "idle" });
  } finally {
    clearTimeout(timer);
  }
}

export const dismissUpdate = () => set({ dismissed: true });

/** Downloads the APK and hands it to Android's installer; the technician taps Install there. */
export async function installUpdate(): Promise<void> {
  const release = state.release;
  if (!release || !canSelfUpdate() || state.status === "downloading") return;
  set({ status: "downloading", progress: 0, error: null });
  const path = `update/fieldserve-${release.versionName}.apk`;
  const listener = await FileTransfer.addListener("progress", (p) => {
    if (p.lengthComputable && p.contentLength > 0) set({ progress: Math.min(1, p.bytes / p.contentLength) });
  });
  try {
    await Filesystem.mkdir({ path: "update", directory: Directory.Cache, recursive: true }).catch(() => undefined);
    await Filesystem.deleteFile({ path, directory: Directory.Cache }).catch(() => undefined);
    const { uri } = await Filesystem.getUri({ path, directory: Directory.Cache });
    await FileTransfer.downloadFile({ url: `${apiBaseUrl()}${release.downloadPath}`, path: uri, progress: true });
    // A cut-off download must never reach the installer.
    const info = await Filesystem.stat({ path, directory: Directory.Cache });
    if (info.size !== release.size) throw new Error("incomplete");
    set({ status: "available", progress: 1 });
    await FileOpener.open({ filePath: uri, contentType: APK_TYPE, openWithDefault: true });
  } catch {
    set({ status: "error", error: "The update could not be downloaded or opened. Check your connection and try again." });
  } finally {
    void listener.remove();
  }
}
