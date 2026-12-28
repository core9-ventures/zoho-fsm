import { distanceKm } from "@/lib/geo";
import { installationParts, installationSlotLabel, INSTALLATION_TEMP_SLOTS } from "@/modules/installations/installations.schema";

/** Completed further away than this from the place on the record: somebody should look. */
export const FAR_KM = 2;

export type InstallationToCheck = {
  kind: string;
  hasTempSensor: boolean;
  customerId: string | null;
  simNo: string | null;
  imei: string | null;
  location: string | null;
  deviceType: string | null;
  clientApprovedBy: string | null;
  city: string | null;
  latitude: unknown;
  longitude: unknown;
  fillLatitude: unknown;
  fillLongitude: unknown;
};
/** The kinds of file on the record, by the label they were taken for. */
export type InstallationFile = { slot: string | null; kind: string };

/** What a person would send the record back for. Empty: nothing is wrong. */
export function installationProblems(r: InstallationToCheck, files: InstallationFile[]): string[] {
  const photos = files.filter((f) => f.kind === "PHOTO");
  const out: string[] = [];
  if (!photos.length) out.push("no photos");
  // Tampering has no fixed set of photos.
  else if (r.kind !== "TAMPERING") {
    const has = new Set(photos.map((p) => p.slot));
    const wanted = [...installationParts(r.kind).flatMap((p) => p.slots), ...(r.hasTempSensor ? INSTALLATION_TEMP_SLOTS : [])].map((s) => s.key);
    const missing = wanted.filter((k) => !has.has(k));
    if (missing.length === wanted.length) out.push("photos are not labelled");
    else if (missing.length) out.push(`missing photo ${missing.map(installationSlotLabel).join(", ")}`);
  }
  // The same fields the approval asks for (createInstallationSchema), so the bot never offers one that is refused.
  if (r.kind === "INSTALLATION") {
    if (!r.customerId) out.push("no company");
    if (!r.simNo?.trim()) out.push("no SIM number");
    if (!r.imei?.trim()) out.push("no IMEI number");
    if (!r.location?.trim()) out.push("no address");
    if (!r.deviceType?.trim()) out.push("no device type");
  }
  if (!r.clientApprovedBy?.trim()) out.push("no name of the client's person who approved");
  if (!r.city?.trim()) out.push("no city");
  if (r.latitude == null || r.longitude == null) out.push("no location");
  else if (r.fillLatitude != null && r.fillLongitude != null) {
    const km = distanceKm(Number(r.latitude), Number(r.longitude), Number(r.fillLatitude), Number(r.fillLongitude));
    if (km > FAR_KM) out.push(`filled in ${Math.round(km)} km from the place on the record`);
  }
  return out;
}
