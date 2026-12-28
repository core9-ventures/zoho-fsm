"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction } from "@/lib/ds/action";
import { moveSchema, type MoveInput } from "./moves.rules";
import { canMove, movesService } from "./moves.service";

/** What a move would do, before anything is changed. */
export async function previewMoveAction(input: MoveInput) {
  return runAction({ access: canMove, input: moveSchema }, input, ({ user, input }) => movesService.move(user, input, false));
}

export async function moveVehiclesAction(input: MoveInput) {
  const res = await runAction({ access: canMove, input: moveSchema }, input, ({ user, input }) => movesService.move(user, input, true));
  if (res.ok) revalidatePath("/", "layout");
  return res;
}

export async function undoMoveAction(batch: string) {
  const res = await runAction({ access: canMove, input: z.string().min(4).max(40) }, batch, ({ user, input }) => movesService.undo(user, input));
  if (res.ok) revalidatePath("/", "layout");
  return res;
}