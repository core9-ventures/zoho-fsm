"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction } from "@/lib/ds/action";
import { canUseInventoryBot, inventoryBot } from "./inventory.service";

const access = canUseInventoryBot;
const serial = z.string().trim().min(1).max(60);

export async function readDeviceListAction(form: FormData) {
  const res = await runAction({ access, input: z.instanceof(File) }, form.get("file"), ({ user, db, input }) => inventoryBot.readList(user, db, input));
  if (res.ok) revalidatePath("/ds", "layout");
  return res;
}

export async function approveDeviceListAction() {
  const res = await runAction({ access, input: z.undefined() }, undefined, ({ user, db }) => inventoryBot.approve(user, db));
  if (res.ok) revalidatePath("/ds", "layout");
  return res;
}

export async function decideDevicesAction(input: { serials: string[]; what: "off" | "keep" | "owner" | "drop" }) {
  const schema = z.object({ serials: z.array(serial).min(1).max(5000), what: z.enum(["off", "keep", "owner", "drop"]) });
  const res = await runAction({ access, input: schema }, input, ({ user, db, input }) => inventoryBot.decide(user, db, input.serials, input.what));
  if (res.ok) revalidatePath("/ds", "layout");
  return res;
}

export async function setOwnersAction(input: { serials: string[]; whose: "client" | "core9" }) {
  const schema = z.object({ serials: z.array(serial).min(1).max(5000), whose: z.enum(["client", "core9"]) });
  const res = await runAction({ access, input: schema }, input, ({ user, db, input }) => inventoryBot.owners(user, db, input.serials, input.whose));
  if (res.ok) revalidatePath("/ds", "layout");
  return res;
}

export async function sortRemovedAction(input: { serials: string[]; to: "Available" | "Awaiting Repair" }) {
  const schema = z.object({ serials: z.array(serial).min(1).max(5000), to: z.enum(["Available", "Awaiting Repair"]) });
  const res = await runAction({ access, input: schema }, input, ({ user, db, input }) => inventoryBot.sort(user, db, input.serials, input.to));
  if (res.ok) revalidatePath("/ds", "layout");
  return res;
}

export async function reserveSpareAction(input: { serial: string; vid: string }) {
  const res = await runAction({ access, input: z.object({ serial, vid: serial }) }, input, ({ user, db, input }) => inventoryBot.reserve(user, db, input.serial, input.vid));
  if (res.ok) revalidatePath("/ds", "layout");
  return res;
}
