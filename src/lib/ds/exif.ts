/**
 * GPS position from a JPEG's EXIF block (old portal: forms.js exifGPS, which read it in the browser before upload).
 * Read on the server before the photo is compressed (compression drops EXIF). Returns null when there is none.
 */
export const exifGps = (buf: Uint8Array) => inExif(buf, readGps);

/** The day a photo was taken ("YYYY-MM-DD"), as the camera wrote it. Null when it says none. */
export const exifDay = (buf: Uint8Array) => inExif(buf, readDay);

function inExif<T>(buf: Uint8Array, read: (dv: DataView, tiff: number) => T | null): T | null {
  try {
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    if (dv.getUint16(0) !== 0xffd8) return null; // not a JPEG
    let off = 2;
    while (off + 4 <= dv.byteLength) {
      const marker = dv.getUint16(off);
      const size = dv.getUint16(off + 2);
      if (marker === 0xffe1 && dv.getUint32(off + 4) === 0x45786966) return read(dv, off + 10); // "Exif"
      if ((marker & 0xff00) !== 0xff00 || marker === 0xffda) return null; // start of image data: no EXIF
      off += 2 + size;
    }
  } catch {
    /* damaged EXIF: nothing known */
  }
  return null;
}

function tiff(dv: DataView, t: number) {
  const le = dv.getUint16(t) === 0x4949;
  const u16 = (o: number) => dv.getUint16(t + o, le);
  const u32 = (o: number) => dv.getUint32(t + o, le);
  const entries = (ifd: number) => {
    const n = u16(ifd);
    const out = new Map<number, { type: number; count: number; at: number }>();
    for (let i = 0; i < n; i++) {
      const e = ifd + 2 + i * 12;
      out.set(u16(e), { type: u16(e + 2), count: u32(e + 4), at: e + 8 });
    }
    return out;
  };
  return { u32, entries };
}

function readDay(dv: DataView, t: number) {
  const { u32, entries } = tiff(dv, t);
  const main = entries(u32(4));
  const sub = main.get(0x8769);
  // When it was taken; else when the file was last written by the camera.
  const e = (sub && entries(u32(sub.at)).get(0x9003)) ?? main.get(0x0132);
  if (!e || e.type !== 2 || e.count < 10) return null;
  const at = t + u32(e.at);
  const text = String.fromCharCode(...Array.from({ length: 10 }, (_, i) => dv.getUint8(at + i)));
  const day = /^(20\d\d):(\d\d):(\d\d)$/.exec(text)?.slice(1).join("-");
  const d = new Date(`${day}T00:00:00Z`);
  return day && !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day ? day : null;
}

function readGps(dv: DataView, t: number) {
  const { u32, entries } = tiff(dv, t);
  const gpsPtr = entries(u32(4)).get(0x8825);
  if (!gpsPtr) return null;
  const gps = entries(u32(gpsPtr.at));
  const ref = (tag: number) => {
    const e = gps.get(tag);
    return e ? String.fromCharCode(dv.getUint8(t + e.at)) : "";
  };
  const dms = (tag: number) => {
    const e = gps.get(tag);
    if (!e || e.type !== 5 || e.count < 3) return NaN;
    const base = u32(e.at);
    const rat = (i: number) => u32(base + i * 8) / (u32(base + i * 8 + 4) || 1);
    return rat(0) + rat(1) / 60 + rat(2) / 3600;
  };
  let lat = dms(2);
  let lng = dms(4);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) return null;
  if (ref(1) === "S") lat = -lat;
  if (ref(3) === "W") lng = -lng;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat: +lat.toFixed(6), lng: +lng.toFixed(6) };
}
