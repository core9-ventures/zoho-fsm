/** The longest side of an uploaded photo. The server shrinks to the same size; doing it here saves mobile data. */
const MAX_EDGE = 1920;
const QUALITY = 0.8;

/**
 * Turns a canvas into a JPEG straight away. `canvas.toBlob` waits for the page to be idle, which on some phones
 * (camera preview running) takes up to a minute; `toDataURL` encodes on the spot.
 */
export function canvasToJpeg(canvas: HTMLCanvasElement, quality: number): Blob | null {
  try {
    const url = canvas.toDataURL("image/jpeg", quality);
    const comma = url.indexOf(",");
    if (!url.startsWith("data:image/jpeg") || comma < 0) return null;
    const bin = atob(url.slice(comma + 1));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: "image/jpeg" });
  } catch {
    return null;
  }
}

/**
 * Turns a photo from the camera (often 4-10 MB) into a smaller upright JPEG before upload. If the phone cannot
 * do it, the original is sent (the server compresses it as well).
 */
export async function shrinkPhoto(file: File): Promise<File> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const width = Math.round(bitmap.width * scale);
    const height = Math.round(bitmap.height * scale);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    const blob = canvasToJpeg(canvas, QUALITY);
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], `${file.name.replace(/\.[^.]+$/, "") || "photo"}.jpg`, { type: "image/jpeg" });
  } catch {
    return file;
  }
}

/** How long a video is, in seconds (null when the phone cannot tell). */
export function videoSeconds(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.preload = "metadata";
    const done = (v: number | null) => {
      URL.revokeObjectURL(url);
      resolve(v);
    };
    video.onloadedmetadata = () => done(Number.isFinite(video.duration) ? video.duration : null);
    video.onerror = () => done(null);
    video.src = url;
  });
}
