import "server-only";
import { spawn } from "node:child_process";
import sharp from "sharp";
import { logger } from "@/lib/logger";
import { withSaved } from "@/lib/saved-settings";
import { hetuAccounts, hetuRead, type HetuSettings } from "@/modules/ds/integrations/hetu-sql";
import { vehicleKey } from "@/modules/nd/nd.source";
import { fileUrl, isPicture, isVideo, type Shot } from "./camera.rules";

/**
 * Where the camera bot gets its pictures: the files of the alerts, listed in each client's own ADMS database, and one
 * frame of a video. Everything here only reads.
 */

const COLUMNS_SQL = `SELECT COLUMN_NAME AS name FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = 'dbo' AND TABLE_NAME = 'VehicleAlarmFileData'`;
const PATHS = ["FilePath", "FileUrl", "FileURL", "Path"];
const CHANNELS = ["ChannelNum", "ChannelNo", "Channel"];

/** The columns can differ per database, so they are looked up. Only names from the lists above get into the query. */
export function admsShotsSql(columns: string[], most = 3): string | null {
  const find = (names: string[]) => names.find((n) => columns.some((c) => c.toLowerCase() === n.toLowerCase()));
  const path = find(PATHS);
  if (!path || !find(["AlarmNo"])) return null;
  const channel = find(CHANNELS);
  const ch = channel ? `ISNULL(TRY_CONVERT(int, f.${channel}), 0)` : "0";
  const video = `CASE WHEN f.${path} LIKE '%.mp4' THEN 1 ELSE 0 END`;
  return `WITH s AS (
SELECT a.LicenseNum, CONVERT(varchar(19), a.StartDateTime, 120) AS At, f.${path} AS Path, ${ch} AS Channel,
ROW_NUMBER() OVER (PARTITION BY a.LicenseNum, ${ch}, ${video} ORDER BY a.StartDateTime DESC) AS N
FROM dbo.VehicleAlarm a JOIN dbo.VehicleAlarmFileData f ON f.AlarmNo = a.AlarmNo
WHERE a.StartDateTime >= CONVERT(datetime, @since, 120) AND ISNULL(a.IsDeleted, 0) = 0
AND (f.${path} LIKE '%.jpg' OR f.${path} LIKE '%.jpeg' OR f.${path} LIKE '%.png' OR f.${path} LIKE '%.mp4'))
SELECT LicenseNum, At, Path, Channel FROM s WHERE N <= ${most}`;
}

type Row = { LicenseNum: string | null; At: string | null; Path: string | null; Channel: number | null };
async function accountShots(settings: HetuSettings, since: string, most: number): Promise<Row[]> {
  const sql = admsShotsSql((await hetuRead<{ name: string }>(settings, COLUMNS_SQL)).map((c) => c.name), most);
  if (!sql) throw new Error("The table of alert files has no known columns.");
  return hetuRead<Row>(settings, sql, { since });
}

/** The newest alert pictures of every vehicle (`most` per camera), all databases at the same time. A database that does not answer is left out. */
export async function admsShots(since: string, most = 3): Promise<Map<string, Shot[]>> {
  const out = new Map<string, Shot[]>();
  const accounts = hetuAccounts();
  const answers = await Promise.allSettled(accounts.map((a) => accountShots(a.settings, since, most)));
  answers.forEach((a, i) => {
    if (a.status === "rejected") return logger.error({ err: String(a.reason), account: accounts[i].name }, "camera.files_not_read");
    for (const r of a.value) {
      const key = vehicleKey(r.LicenseNum ?? "");
      const path = r.Path?.trim() ?? "";
      if (!key || !r.At || !(isPicture(path) || isVideo(path))) continue;
      out.set(key, [...(out.get(key) ?? []), { channel: r.Channel ?? 0, at: r.At, path, video: isVideo(path) }]);
    }
  });
  return out;
}

/** The server that holds the files: its own setting, or the address of the Hetu API. */
export function filesBase(): string | null {
  const e: Record<string, string | undefined> = withSaved(process.env);
  if (e.HETU_FILES_URL) return e.HETU_FILES_URL;
  try {
    return e.HETU_API_URL ? new URL("/", e.HETU_API_URL).toString() : null;
  } catch {
    return null;
  }
}

const MAX_BYTES = 12 * 1024 * 1024;
/** Small enough for the AI, large enough to judge a camera. Throws when it is not a picture. */
const shrink = (b: Buffer) => sharp(b).rotate().resize(896, 896, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 78 }).toBuffer();

export async function loadPicture(url: string): Promise<Buffer | null> {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(20_000) });
    if (!r.ok || Number(r.headers.get("content-length") ?? 0) > MAX_BYTES) return null;
    const bytes = Buffer.from(await r.arrayBuffer());
    return bytes.length > MAX_BYTES ? null : await shrink(bytes);
  } catch {
    return null;
  }
}

/** One picture out of a video or a live stream, with ffmpeg. Null when there is none, or when the server has no ffmpeg. */
export function frameOf(url: string, seconds = 1): Promise<Buffer | null> {
  if (!/^https?:\/\//i.test(url)) return Promise.resolve(null);
  return new Promise((resolve) => {
    const p = spawn(
      "ffmpeg",
      ["-nostdin", "-loglevel", "error", "-protocol_whitelist", "http,https,tcp,tls,crypto", "-i", url, "-ss", String(seconds), "-frames:v", "1", "-f", "image2pipe", "-c:v", "mjpeg", "pipe:1"],
      { stdio: ["ignore", "pipe", "ignore"], timeout: 40_000, killSignal: "SIGKILL" },
    );
    const parts: Buffer[] = [];
    p.stdout.on("data", (b: Buffer) => parts.push(b));
    p.on("error", (err) => {
      logger.warn({ err: String(err) }, "camera.ffmpeg_missing");
      resolve(null);
    });
    p.on("close", () => (parts.length ? shrink(Buffer.concat(parts)).then(resolve, () => resolve(null)) : resolve(null)));
  });
}

export async function loadShot(s: Shot): Promise<Buffer | null> {
  const base = filesBase();
  const url = fileUrl(base ?? "", s.path);
  if (!url) return null;
  return s.video ? frameOf(url) : loadPicture(url);
}

/** For the test in Connections: opens one real alert picture from this address. Null when no database lists one. */
export async function tryFiles(base: string, since: string): Promise<boolean | null> {
  const shots = [...(await admsShots(since)).values()].flat().filter((s) => !s.video);
  if (!shots.length) return null;
  for (const s of shots.slice(0, 3)) {
    const url = fileUrl(base, s.path);
    if (url && (await loadPicture(url))) return true;
  }
  return false;
}
