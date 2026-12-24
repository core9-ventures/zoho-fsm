"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction } from "@/lib/ds/action";
import { isPortalAdmin } from "@/lib/ds/permissions";
import { saveLayout, staffNames } from "./admin.service";
import { EMBED_KEY, LOCKED_PAGES, NAV, type Layout } from "@/lib/ds/nav";
import { DESIGNS } from "@/lib/ds/design";
import { settings } from "@/modules/ds/invoicing";

const done = <T>(r: T) => {
  revalidatePath("/ds", "layout");
  return r;
};

export async function saveStaffNameAction(raw: string, name: string) {
  return done(
    await runAction(
      { access: isPortalAdmin, input: z.object({ raw: z.string().max(120), name: z.string().max(120) }) },
      { raw, name },
      ({ user, input }) => staffNames.save(user, input.raw, input.name),
    ),
  );
}

export async function removeStaffNameAction(key: string) {
  return done(
    await runAction({ access: isPortalAdmin, input: z.string().max(120) }, key, ({ user, input }) =>
      staffNames.remove(user, input),
    ),
  );
}

const layoutInput = z.object({
  order: z.array(z.string().max(30)).max(60),
  names: z.record(z.string().max(30), z.string().trim().max(40)),
  hidden: z.array(z.string().max(30)).max(60),
  embeds: z
    .array(
      z.object({
        key: z.string().regex(EMBED_KEY),
        name: z.string().trim().min(1, "Enter a menu name").max(40),
        url: z
          .string()
          .trim()
          .max(2000)
          .regex(/^https:\/\//i, "Enter a link that starts with https://"),
      }),
    )
    .max(20),
});

/**
 * Save the client's layout (legacy app.js laysave): menu order, renamed items, pages hidden for everyone (dashboard,
 * users and admin can never be hidden) and embedded pages.
 */
export async function saveLayoutAction(input: z.infer<typeof layoutInput>) {
  return done(
    await runAction({ access: isPortalAdmin, input: layoutInput }, input, async ({ db, user, input }) => {
      const keys = new Set([...NAV.map((n) => n.key), ...input.embeds.map((e) => e.key)]);
      const layout: Layout = {
        _order: input.order.filter((k) => keys.has(k)),
        _hidden: input.hidden.filter((k) => keys.has(k) && !LOCKED_PAGES.includes(k)),
        _embeds: input.embeds,
      };
      for (const [k, v] of Object.entries(input.names)) if (v && NAV.some((n) => n.key === k)) layout[k] = v;
      return saveLayout(db, user, layout);
    }),
  );
}

/** The design everyone on this client sees unless they pick their own (Admin › Brand). */
export async function saveDefaultDesignAction(design: string) {
  return done(
    await runAction(
      { access: isPortalAdmin, input: z.enum(DESIGNS.map(([k]) => k) as [string, ...string[]]) },
      design,
      ({ db, user, input }) => settings.set(db, user, "design", { default: input }, "Changed the default design"),
    ),
  );
}
