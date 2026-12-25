/**
 * Makes one stored photo ready to show: turned upright, compressed, with a small preview. Used for photos that were not
 * made ready on upload (moved in from the old portal, or older than server-side compression) and when somebody turns a
 * photo by hand. No Next.js or server-only imports, so the import scripts use it too.
 *
 * The new files get new names and the row is switched over in one step, so an interrupted run never loses a photo and a
 * browser never shows an old copy.
 */
import { randomUUID } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { compressPhoto, type Turn } from "@/lib/photo";

export type StoredPhoto = { id: string; fileName: string; storageKey: string; thumbKey: string | null };
export type PhotoState = "READY" | "MISSING" | "UNREADABLE";
export type PhotoChange = {
  photoState: PhotoState;
  storageKey?: string;
  thumbKey?: string;
  contentType?: string;
  sizeBytes?: number;
  fileName?: string;
};
/** Saves the change only while the row still points at `fromKey`; false when somebody else was first. */
export type SavePhoto = (id: string, fromKey: string, change: PhotoChange) => Promise<boolean>;

const withoutExtension = (name: string) => {
  const ext = path.posix.extname(name);
  return ext ? name.slice(0, -ext.length) : name;
};

export async function preparePhoto(
  root: string,
  photo: StoredPhoto,
  save: SavePhoto,
  turn: Turn = 0,
): Promise<PhotoState> {
  const base = path.resolve(root);
  const at = (key: string) => {
    const full = path.resolve(base, key);
    if (!full.startsWith(base + path.sep)) throw new Error("The file key points outside the upload folder.");
    return full;
  };

  let bytes: Buffer;
  try {
    bytes = await readFile(at(photo.storageKey));
  } catch (err) {
    // Only a file that is not there is "missing": a busy or unreachable disk is tried again later.
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    await save(photo.id, photo.storageKey, { photoState: "MISSING" });
    return "MISSING";
  }

  let made;
  try {
    made = await compressPhoto(bytes, turn);
  } catch {
    await save(photo.id, photo.storageKey, { photoState: "UNREADABLE" });
    return "UNREADABLE";
  }

  const stem = `${withoutExtension(photo.storageKey).split("~")[0]}~${randomUUID().slice(0, 8)}`;
  const storageKey = `${stem}.jpg`;
  const thumbKey = `${stem}.thumb.jpg`;
  await mkdir(path.dirname(at(storageKey)), { recursive: true });
  await writeFile(at(storageKey), made.data, { flag: "wx" });
  await writeFile(at(thumbKey), made.thumb, { flag: "wx" });
  const remove = (key: string | null) => (key ? unlink(at(key)).catch(() => undefined) : undefined);
  const saved = await save(photo.id, photo.storageKey, {
    photoState: "READY",
    storageKey,
    thumbKey,
    contentType: "image/jpeg",
    sizeBytes: made.data.length,
    fileName: /\.jpe?g$/i.test(photo.fileName) ? photo.fileName : `${withoutExtension(photo.fileName)}.jpg`,
  });
  await Promise.all(saved ? [remove(photo.storageKey), remove(photo.thumbKey)] : [remove(storageKey), remove(thumbKey)]);
  return "READY";
}
