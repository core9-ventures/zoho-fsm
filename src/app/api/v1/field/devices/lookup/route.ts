import { z } from "zod";
import { route } from "@/lib/api";
import { devicesService } from "@/modules/devices";

/**
 * GET /api/v1/field/devices/lookup?deviceId= — the stock entry of that Device ID (SIM, type, IMEI and whether it is
 * free), or null when it is not in stock. Fills a new-installation form.
 */
export const GET = route(
  { roles: ["TECHNICIAN"], query: z.object({ deviceId: z.string().trim().min(1).max(60) }) },
  ({ db, query }) => devicesService.lookup(db, query.deviceId),
);
