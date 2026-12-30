import { ok, route } from "@/lib/api";
import { attendanceForm, attendanceService, startSchema } from "@/modules/attendance";

/** GET /api/v1/field/attendance — where I am on duty, where I may start, and my last two weeks. */
export const GET = route({ roles: ["TECHNICIAN"] }, ({ db, user }) => attendanceService.mine(db, user));

/** POST /api/v1/field/attendance — multipart: placeId or workOrderId, lat, lng, accuracy, "file" (the selfie). */
export const POST = route({ roles: ["TECHNICIAN"], rateLimitPerMinute: 30 }, async ({ db, user, req }) => {
  const { file, fix, text } = await attendanceForm(req);
  const input = startSchema.parse({ fix, placeId: text("placeId"), workOrderId: text("workOrderId") });
  return ok(await attendanceService.start(db, user, input, file), "You are on duty.", 201);
});
