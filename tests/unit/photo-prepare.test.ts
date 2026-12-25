/** Straightening a stored photo: the files on the disk and the one row change that switches them over. */
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { preparePhoto, type PhotoChange, type StoredPhoto } from "@/modules/photos/photos.prepare";

let root: string;
let row: StoredPhoto;
let state: PhotoChange | null;
const save = async (_id: string, fromKey: string, change: PhotoChange) => {
  if (row.storageKey !== fromKey) return false;
  state = change;
  row = { ...row, storageKey: change.storageKey ?? row.storageKey, thumbKey: change.thumbKey ?? row.thumbKey };
  return true;
};
const size = async () => {
  const m = await sharp(await readFile(path.join(root, row.storageKey))).metadata();
  return [m.width, m.height, m.orientation];
};
/** Left half red, right half blue, so a turn can be told from its opposite. */
const twoColours = () =>
  sharp({ create: { width: 400, height: 200, channels: 3, background: "#ff0000" } })
    .composite([
      { input: { create: { width: 200, height: 200, channels: 3, background: "#0000ff" } }, left: 200, top: 0 },
    ])
    .jpeg({ quality: 95 });
const topColour = async () => {
  const [r, , b] = await sharp(await readFile(path.join(root, row.storageKey)))
    .extract({ left: 90, top: 20, width: 1, height: 1 })
    .raw()
    .toBuffer();
  return r > b ? "red" : "blue";
};

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "photos-"));
  row = { id: "p1", fileName: "IMG.png", storageKey: "a.png", thumbKey: null };
  state = null;
});
afterEach(() => rm(root, { recursive: true, force: true }));

describe("preparePhoto", () => {
  it("turns a photo upright by its camera tag, makes a preview and removes the original", async () => {
    await writeFile(path.join(root, "a.png"), await twoColours().withMetadata({ orientation: 6 }).toBuffer());
    expect(await preparePhoto(root, row, save)).toBe("READY");
    expect(await size()).toEqual([200, 400, undefined]);
    expect(await topColour()).toBe("red");
    expect(state?.fileName).toBe("IMG.jpg");
    expect((await readdir(root)).sort()).toEqual([row.storageKey, row.thumbKey].sort());
  });

  it("turns a photo by hand, clockwise, and again from there", async () => {
    await writeFile(path.join(root, "a.png"), await twoColours().toBuffer());
    await preparePhoto(root, row, save, 90);
    expect(await size()).toEqual([200, 400, undefined]);
    expect(await topColour()).toBe("red");
    await preparePhoto(root, row, save, 180);
    expect(await topColour()).toBe("blue");
    expect(await readdir(root)).toHaveLength(2);
  });

  it("applies the camera tag first and then the turn asked for", async () => {
    await writeFile(path.join(root, "a.png"), await twoColours().withMetadata({ orientation: 6 }).toBuffer());
    await preparePhoto(root, row, save, 180);
    expect(await size()).toEqual([200, 400, undefined]);
    expect(await topColour()).toBe("blue");
  });

  it("says so when the file is missing or not a picture, and keeps the file", async () => {
    expect(await preparePhoto(root, row, save)).toBe("MISSING");
    await writeFile(path.join(root, "a.png"), "not a picture");
    expect(await preparePhoto(root, row, save)).toBe("UNREADABLE");
    expect(await readdir(root)).toEqual(["a.png"]);
  });

  it("changes nothing when somebody else was first", async () => {
    await writeFile(path.join(root, "a.png"), await twoColours().toBuffer());
    await preparePhoto(root, row, async () => false);
    expect(await readdir(root)).toEqual(["a.png"]);
  });

  it("refuses a key outside the upload folder", async () => {
    await expect(preparePhoto(root, { ...row, storageKey: "../x.png" }, save)).rejects.toThrow("outside");
  });
});
