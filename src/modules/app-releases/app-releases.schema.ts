import { z } from "zod";

/** The Android app is the only one released this way for now. */
export const APK_MAX_MB = 150;

/** "1.2.3": three whole numbers, the same as `version` in mobile/package.json. */
export const versionNameSchema = z
  .string()
  .trim()
  .regex(/^\d{1,3}\.\d{1,3}\.\d{1,3}$/, "Use three numbers like 1.2.0.");

export const publishReleaseSchema = z.object({
  versionName: versionNameSchema,
  notes: z.string().trim().max(1000).default(""),
  /** A required update blocks the app until it is installed. */
  required: z.boolean().default(false),
});
export type PublishReleaseInput = z.infer<typeof publishReleaseSchema>;

/** One published APK. */
export type AppRelease = {
  versionName: string;
  notes: string;
  required: boolean;
  /** Bytes. */
  size: number;
  /** SHA-256 of the APK file, hex. */
  sha256: string;
  publishedAt: string;
  publishedBy: string;
};

/** What the phone receives from GET /api/v1/app/latest. */
export type LatestRelease = (AppRelease & { downloadPath: string }) | null;

/** Compares "1.10.0" and "1.9.0" as numbers: negative when a is older, 0 when equal, positive when a is newer. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}
