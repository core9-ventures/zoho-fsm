import { z } from "zod";
import { ok, route } from "@/lib/ds/api";
import { canManageUsers } from "@/lib/ds/permissions";
import { person, requirePhonePage } from "@/modules/ds/mobile";
import { usersService } from "@/modules/ds/users";

/** POST /api/v1/ds/m/users/{id}/active { on } — switch a person's access on or off. */
export const POST = route(
  { access: canManageUsers, body: z.object({ on: z.boolean() }) },
  async ({ user, params, body }) => {
    await requirePhonePage(user, "users");
    await usersService.setActive(user, params.id, body.on);
    return ok(await person(user, params.id), body.on ? "Access switched on." : "Access switched off.");
  },
);
