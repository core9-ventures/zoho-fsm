"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction } from "@/lib/ds/action";
import { clientSchema, clientsService, type ClientInput } from "./clients.service";

const superAdmin = (u: { role: string }) => u.role === "SUPER_ADMIN";

export async function createClientAction(input: ClientInput) {
  const r = await runAction({ access: superAdmin, input: clientSchema }, input, async ({ user, input }) => {
    const c = await clientsService.create(user, input);
    return { id: c.id };
  });
  revalidatePath("/ds", "layout");
  return r;
}

export async function setClientActiveAction(id: string, isActive: boolean) {
  const r = await runAction(
    { access: superAdmin, input: z.object({ id: z.string().min(1).max(40), isActive: z.boolean() }) },
    { id, isActive },
    ({ user, input }) => clientsService.setActive(user, input.id, input.isActive),
  );
  revalidatePath("/ds", "layout");
  return r;
}
