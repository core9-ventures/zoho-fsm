/**
 * GPS position from a JPEG's EXIF block (old portal: forms.js exifGPS, which read it in the browser before upload).
 * Read on the server before the photo is compressed (compression drops EXIF). Returns null when there is none.
 */
export function exifGps(buf: Uint8Array): { lat: number; lng: number } | null {
  try {
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    if (dv.getUint16(0) !== 0xffd8) return null; // not a JPEG
    let off = 2;
    while (off + 4 <= dv.byteLength) {
      const marker = dv.getUint16(off);
      const size = dv.getUint16(off + 2);
      if (marker === 0xffe1 && dv.getUint32(off + 4) === 0x45786966) return readTiff(dv, off + 10); // "Exif"
      if ((marker & 0xff00) !== 0xff00 || marker === 0xffda) return null; // start of image data: no EXIF
      off += 2 + size;
    }
  } catch {
    /* damaged EXIF: no position */
  }
  return null;
}

function readTiff(dv: DataView, t: number) {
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
