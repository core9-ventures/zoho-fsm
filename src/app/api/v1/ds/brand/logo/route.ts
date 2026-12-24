import { route } from "@/lib/ds/api";
import { BadRequestError, NotFoundError } from "@/lib/ds/errors";
import { isPortalAdmin } from "@/lib/ds/permissions";
import { deleteStoredFile, readStoredFile, saveFile } from "@/lib/ds/storage";
import { getBrand, saveBrand } from "@/modules/ds/admin";

const LOGO_TYPES = new Set(["image/png", "image/webp", "image/jpeg"]);

/** GET /api/v1/brand/logo — the client's logo (Admin › Brand) for the menu. */
export const GET = route({}, async ({ db }) => {
  const brand = await getBrand(db);
  if (!brand.logoKey) throw new NotFoundError("Logo", "brand");
  const data = await readStoredFile(brand.logoKey).catch(() => {
    throw new NotFoundError("Logo", "brand");
  });
  return new Response(new Uint8Array(data), {
    headers: {
      "Content-Type": brand.contentType ?? "image/png",
      "Cache-Control": "private, max-age=86400",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "X-Content-Type-Options": "nosniff",
    },
  });
});

/** POST /api/v1/brand/logo (multipart: file) — upload a new logo; PNG/WEBP/JPEG, kept as sent (transparency). */
export const POST = route({ access: isPortalAdmin, rateLimitPerMinute: 10 }, async ({ db, user, req }) => {
  const file = (await req.formData()).get("file");
  if (!(file instanceof File)) throw new BadRequestError("Choose a logo file.");
  if (!LOGO_TYPES.has(file.type)) throw new BadRequestError("Use a PNG, WEBP or JPEG picture.");
  if (file.size > 2 * 1024 * 1024) throw new BadRequestError("The logo can be at most 2 MB.");
  const old = await getBrand(db);
  const stored = await saveFile(user.client.companyId, file, { compress: false });
  await saveBrand(
    db,
    user,
    { logoKey: stored.key, contentType: stored.contentType, updatedAt: Date.now() },
    "Uploaded a logo",
  );
  if (old.logoKey) await deleteStoredFile(old.logoKey).catch(() => {});
  return { ok: true };
});

/** DELETE /api/v1/brand/logo — back to the default logo. */
export const DELETE = route({ access: isPortalAdmin }, async ({ db, user }) => {
  const old = await getBrand(db);
  await saveBrand(db, user, {}, "Reset the logo");
  if (old.logoKey) await deleteStoredFile(old.logoKey).catch(() => {});
  return { ok: true };
});
