/** Where a phone was at a moment, and how sure it is (metres). The position is null when location was off. */
export type Place = { at: string; lat: number | null; lng: number | null; accuracy: number | null };
export type Fix = { lat: number; lng: number; accuracy: number };

/** Straight-line distance between two points, in kilometres. */
export function distanceKm(aLat: number, aLng: number, bLat: number, bLng: number) {
  const r = (x: number) => (x * Math.PI) / 180;
  const h =
    Math.sin(r(bLat - aLat) / 2) ** 2 + Math.cos(r(aLat)) * Math.cos(r(bLat)) * Math.sin(r(bLng - aLng) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/**
 * The position in an alert ("longitude,latitude", as DriveSense and Hetu send it), or null. In Pakistan the two can not
 * be mixed up, so the other order is read too.
 */
export function alertPosition(text: string | null | undefined): { lat: number; lng: number } | null {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(text ?? "");
  if (!m) return null;
  const [a, b] = [Number(m[1]), Number(m[2])];
  const inPakistan = (lat: number, lng: number) => lat >= 23 && lat <= 38 && lng >= 60 && lng <= 78;
  if (inPakistan(b, a)) return { lat: b, lng: a };
  return inPakistan(a, b) ? { lat: a, lng: b } : null;
}

export const mapLink = (lat: number, lng: number) =>
  `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}`;

/** Reads where the phone is right now (the browser asks permission); null when it is blocked or unavailable. */
export function readFix(timeout: number, maximumAge = 0): Promise<Fix | null> {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout, maximumAge },
    );
  });
}
