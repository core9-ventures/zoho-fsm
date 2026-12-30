import { route } from "@/lib/api";
import { requirePermission } from "@/lib/auth";
import { BadRequestError } from "@/lib/errors";
import { companiesService } from "@/modules/companies";

/** GET /api/v1/company/logo: the uploaded logo of the caller's company. */
export const GET = route({}, async ({ db, user }) => {
  const data = await companiesService.readLogo(db, user);
  return new Response(new Uint8Array(data), {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "private, max-age=86400",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "X-Content-Type-Options": "nosniff",
    },
  });
});

/** POST /api/v1/company/logo (multipart: file): a new logo, PNG, JPG or WEBP. */
export const POST = route({ roles: ["ADMIN"], rateLimitPerMinute: 10 }, async ({ db, user, req }) => {
  requirePermission(user, "settings:edit");
  const file = (await req.formData()).get("file");
  if (!(file instanceof File) || !file.size) throw new BadRequestError("Choose a logo file.");
  return companiesService.setLogo(db, user, file);
});

/** DELETE /api/v1/company/logo: take the logo away. */
export const DELETE = route({ roles: ["ADMIN"] }, async ({ db, user }) => {
  requirePermission(user, "settings:edit");
  return companiesService.setLogo(db, user, null);
});
