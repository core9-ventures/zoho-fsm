"use server";

import { revalidatePath } from "next/cache";
import { askSchema, type AskInput } from "./ask.schema";
import { askService } from "./ask.service";
import { runAction } from "@/lib/ds/action";
import { isCustomer } from "@/lib/ds/roles";

/** A client's own person asks Core9 for a visit. */
export async function askForVisitAction(input: AskInput) {
  const res = await runAction({ access: isCustomer, input: askSchema }, input, ({ user, input }) => askService.send(user, input));
  if (res.ok) {
    revalidatePath("/ds/ask");
    revalidatePath("/requests");
  }
  return res;
}
