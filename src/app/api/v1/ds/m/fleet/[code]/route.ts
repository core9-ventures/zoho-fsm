import { route } from "@/lib/ds/api";
import { requirePhonePage, vehicle } from "@/modules/ds/mobile";

/** GET /api/v1/ds/m/fleet/{code} — one vehicle: details, hardware, devices and its history. */
export const GET = route({}, async ({ user, params }) => {
  await requirePhonePage(user, "fleet");
  return vehicle(user, params.code);
});
