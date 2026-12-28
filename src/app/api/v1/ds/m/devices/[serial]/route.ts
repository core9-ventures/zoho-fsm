import { route } from "@/lib/ds/api";
import { device, requirePhonePage } from "@/modules/ds/mobile";

/** GET /api/v1/ds/m/devices/{serial} — one device and its moves. */
export const GET = route({}, async ({ user, params }) => {
  await requirePhonePage(user, "devices");
  return device(user, params.serial);
});
