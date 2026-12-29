"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { connectionsService } from "./connections.service";
import { runAction } from "@/lib/action";

const PATH = "/settings/connections";
const roles = ["ADMIN", "SUPER_ADMIN"] as const;
const key = z.string().min(1).max(40);

export async function saveConnectionAction(input: { key: string; values: Record<string, string>; anyway?: boolean }) {
  const res = await runAction(
    { roles, builtinOnly: true, input: z.object({ key, values: z.record(z.string().max(60), z.string().max(4000)), anyway: z.boolean().optional() }) },
    input,
    ({ user, input }) => connectionsService.save(user, input),
  );
  // Every screen that shows live or sample data can change.
  if (res.ok && res.data.saved) revalidatePath("/", "layout");
  return res;
}

export async function testConnectionAction(name: string) {
  const res = await runAction({ roles, builtinOnly: true, input: key }, name, ({ user, input }) => connectionsService.test(user, input));
  if (res.ok) revalidatePath(PATH);
  return res;
}

export async function removeConnectionAction(name: string) {
  const res = await runAction({ roles, builtinOnly: true, input: key }, name, ({ user, input }) => connectionsService.remove(user, input));
  if (res.ok) revalidatePath("/", "layout");
  return res;
}
