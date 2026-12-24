import "server-only";
import sharp from "sharp";

/** FSM's photo helpers, plus ds-job's uprightIfRotated (FSM does not have it). */
export * from "@/lib/photo";

/**
 * A picture that still carries a camera rotation (EXIF orientation 2-8) comes back turned upright with the rotation flag
 * gone; null when it is already upright or is not a JPEG/PNG/WEBP. Used when a file is served, so pictures stored before
 * uploads were straightened show upright everywhere (viewer, thumbnails, challan PDF).
 */
export async function uprightIfRotated(input: Buffer): Promise<Buffer | null> {
  const meta = await sharp(input).metadata();
  if (!meta.orientation || meta.orientation === 1) return null;
  if (meta.format !== "jpeg" && meta.format !== "png" && meta.format !== "webp") return null;
  const img = sharp(input, { failOn: "error" }).rotate();
  return meta.format === "jpeg" ? img.jpeg({ quality: 90, mozjpeg: true }).toBuffer() : img.toBuffer();
}
