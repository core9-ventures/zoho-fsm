import sharp from "sharp";

/**
 * Photo compression, done on the server for every photo that is uploaded, so the disk (and every
 * download) stays small however the photo was taken:
 *  - the picture is turned upright using its camera orientation, then the camera's hidden data
 *    (location, device, time) is dropped;
 *  - it is shrunk to at most PHOTO_MAX_EDGE pixels on its long side and saved as a JPEG;
 *  - a small thumbnail is made for lists and grids.
 *
 * 1920 px at quality 80 keeps small print (an odometer, a serial number) readable and is typically
 * 250-500 KB instead of 3-6 MB. No Next.js imports, so scripts can use it too.
 */
export const PHOTO_MAX_EDGE = 1920;
export const PHOTO_QUALITY = 80;
export const THUMB_EDGE = 400;
export const THUMB_QUALITY = 70;

export type CompressedPhoto = { data: Buffer; thumb: Buffer; width: number; height: number };

/** A quarter, half or three-quarter turn clockwise. */
export type Turn = 0 | 90 | 180 | 270;

/** A company logo: small, still see-through where it was, without hidden data. Throws when it is not a JPG, PNG or WEBP. */
export async function logoPicture(input: Buffer): Promise<Buffer> {
  const { format } = await sharp(input).metadata();
  if (format !== "jpeg" && format !== "png" && format !== "webp") throw new Error(`Unsupported image format: ${format}`);
  return sharp(input, { failOn: "error" })
    .rotate()
    .resize({ width: 800, height: 400, fit: "inside", withoutEnlargement: true })
    .png()
    .toBuffer();
}

/**
 * Throws when the bytes are not a readable image. `turn` turns the picture clockwise, after its camera orientation was
 * applied: for photos that lost that orientation and still lie on their side.
 */
export async function compressPhoto(input: Buffer, turn: Turn = 0): Promise<CompressedPhoto> {
  // Decide by what the bytes really are, not by what the upload claims: an SVG, GIF, PDF or TIFF that
  // is labeled "image/png" must never reach the image decoder.
  const { format, orientation } = await sharp(input).metadata();
  if (format !== "jpeg" && format !== "png" && format !== "webp")
    throw new Error(`Unsupported image format: ${format}`);

  // Two turns are two steps: the camera's own first, then the one asked for.
  const source =
    turn && orientation && orientation > 1 ? await sharp(input).rotate().jpeg({ quality: 95 }).toBuffer() : input;
  const picture = sharp(source, { failOn: "error" });
  const main = await (turn ? picture.rotate(turn) : picture.rotate())
    .resize({ width: PHOTO_MAX_EDGE, height: PHOTO_MAX_EDGE, fit: "inside", withoutEnlargement: true })
    // A transparent PNG becomes white instead of black when saved as JPEG.
    .flatten({ background: "#ffffff" })
    // A photo turned by hand was compressed before: keep more of it, so turning again does not wear it out.
    .jpeg({ quality: turn ? 90 : PHOTO_QUALITY, mozjpeg: true })
    .toBuffer({ resolveWithObject: true });

  const thumb = await sharp(main.data)
    .resize({ width: THUMB_EDGE, height: THUMB_EDGE, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: THUMB_QUALITY, mozjpeg: true })
    .toBuffer();

  return { data: main.data, thumb, width: main.info.width, height: main.info.height };
}
