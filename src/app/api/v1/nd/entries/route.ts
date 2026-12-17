import { ok, route } from "@/lib/api";
import { BadRequestError } from "@/lib/errors";
import { createNdEntrySchema, ndEntryListQuerySchema, ndService } from "@/modules/nd";

const ND_ROLES = ["ADMIN", "DISPATCHER", "GATE_STAFF"] as const;

/** GET /api/v1/nd/entries — vehicle test entries (gate staff: their plant only). */
export const GET = route({ roles: ND_ROLES, query: ndEntryListQuerySchema }, async ({ db, user, query }) =>
  ndService.listEntries(db, user, query),
);

const fileOf = (form: FormData, name: string) => {
  const v = form.get(name);
  return v instanceof File && v.size > 0 ? v : undefined;
};

/**
 * POST /api/v1/nd/entries — multipart: site, vehicleNo, note, bilty (file, required), other (file, optional).
 * Starts the vehicle test at once.
 */
export const POST = route({ roles: ND_ROLES, rateLimitPerMinute: 30 }, async ({ db, user, req }) => {
  const form = await req.formData().catch(() => {
    throw new BadRequestError("Send the entry as multipart/form-data.");
  });
  const input = createNdEntrySchema.parse({
    site: form.get("site") ?? "",
    vehicleNo: form.get("vehicleNo") ?? "",
    note: form.get("note") ?? "",
  });
  return ok(
    await ndService.createEntry(db, user, input, { BILTY: fileOf(form, "bilty"), OTHER: fileOf(form, "other") }),
    "Entry saved. The vehicle test has started.",
    201,
  );
});
