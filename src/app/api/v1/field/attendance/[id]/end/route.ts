import { ok, route } from "@/lib/api";
import { attendanceForm, attendanceService, endSchema } from "@/modules/attendance";

/** POST /api/v1/field/attendance/{id}/end — multipart: lat, lng, accuracy, job (done | later), "file" (the selfie). */
export const POST = route({ roles: ["TECHNICIAN"], rateLimitPerMinute: 30 }, async ({ db, user, params, req }) => {
  const { file, fix, text } = await attendanceForm(req);
  return ok(await attendanceService.end(db, user, params.id, endSchema.parse({ fix, job: text("job") }), file), "Your attendance has ended.");
});
