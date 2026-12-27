import { distanceKm, mapLink, type Place } from "@/lib/geo";

/** "Started at 31.52, 74.35 (within 12 m) on ... · 0.4 km from the site · View where": where a technician was. */
export function PlaceLine({
  label,
  place: p,
  when,
  site,
  siteName = "the site",
}: {
  label: string;
  place: Place;
  /** The time in the company's own time zone. */
  when: string;
  site?: { lat: number; lng: number } | null;
  siteName?: string;
}) {
  if (p.lat == null || p.lng == null)
    return (
      <p className="text-muted-foreground text-sm">
        {label} on {when} · <span className="font-medium text-amber-600">location was off</span>
      </p>
    );
  const away = site ? distanceKm(p.lat, p.lng, site.lat, site.lng) : null;
  return (
    <p className="text-muted-foreground text-sm">
      {label} at {p.lat.toFixed(5)}, {p.lng.toFixed(5)}
      {p.accuracy != null ? ` (within ${p.accuracy} m)` : ""} on {when}
      {away != null && (
        <>
          {" · "}
          <span className={away > 1 ? "font-medium text-amber-600" : "text-emerald-600"}>
            {away < 0.1 ? `at ${siteName}` : `${away.toFixed(1)} km from ${siteName}`}
          </span>
        </>
      )}
      {" · "}
      <a href={mapLink(p.lat, p.lng)} target="_blank" rel="noreferrer" className="text-primary underline">
        View where
      </a>
    </p>
  );
}
