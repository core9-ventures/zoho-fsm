import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { exifDay, exifGps } from "@/lib/ds/exif";

const photo = (exif?: sharp.Exif) => {
  const s = sharp({ create: { width: 4, height: 4, channels: 3, background: "red" } }).jpeg();
  return (exif ? s.withExif(exif) : s).toBuffer();
};

describe("what a camera writes in a photo", () => {
  it("gives the day it was taken, before the day it was saved", async () => {
    expect(exifDay(await photo({ IFD0: { DateTime: "2025:01:02 10:00:00" }, IFD2: { DateTimeOriginal: "2023:05:12 09:30:00" } }))).toBe("2023-05-12");
    expect(exifDay(await photo({ IFD0: { DateTime: "2025:01:02 10:00:00" } }))).toBe("2025-01-02");
  });

  it("gives nothing when there is none, or it is not a real day", async () => {
    expect(exifDay(await photo())).toBeNull();
    expect(exifDay(await photo({ IFD0: { DateTime: "2025:02:31 10:00:00" } }))).toBeNull();
    expect(exifDay(new Uint8Array([1, 2, 3]))).toBeNull();
    expect(exifGps(await photo({ IFD0: { DateTime: "2025:01:02 10:00:00" } }))).toBeNull();
  });
});
