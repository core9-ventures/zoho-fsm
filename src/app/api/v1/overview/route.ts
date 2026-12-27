import { z } from "zod";
import { publicRoute } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { ForbiddenError } from "@/lib/errors";
import { widgetsFor } from "@/lib/menu";
import { dashOf, viewerOf } from "@/modules/overview";

const query = z.object({ page: z.string().max(60) });

/**
 * GET /api/v1/overview?page=work/jobs — the counters and charts shown on the screens of one sub-module.
 * Signed-in people only (checked here, not by one permission: a sub-module can hold pages of several). The person's own
 * menu decides which sub-modules they may ask for and which numbers are in the answer.
 */
export const GET = publicRoute({ query }, async ({ req, query: { page } }) => {
  const user = await requireUser(req.headers);
  const { shell, ds, menu, context } = await viewerOf(user);
  if (!menu.some((m) => m.pages.some((p) => p.key === page)) || !widgetsFor(user, shell))
    throw new ForbiddenError("This page is not available to you.");
  const dash = await dashOf(page, context);
  return { dash, scope: [ds?.client.name, ds?.viewFleets.join(", ")].filter(Boolean).join(" · ") };
});