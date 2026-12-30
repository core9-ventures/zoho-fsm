"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction } from "@/lib/ds/action";
import { canManageUsers } from "@/lib/ds/permissions";
import { ROLES } from "@/lib/ds/roles";
import { userSchema, type UserInput } from "./users.schema";
import { canAddFromHetu, hetuPeopleService, type Chosen, type PeopleOf } from "./hetu-people.service";
import { usersService } from "./users.service";

const done = <T>(r: T) => {
  revalidatePath("/ds/users");
  return r;
};

/** Returns the temporary password for a new person (shown once). */
export async function saveUserAction(id: string | null, input: UserInput) {
  return done(
    await runAction(
      { access: canManageUsers, input: z.object({ id: z.string().nullable(), data: userSchema }) },
      { id, data: input },
      async ({ user, input }) => {
        const r = await usersService.save(user, input.id, input.data);
        return { id: r.user.id, email: r.user.email, password: r.password };
      },
    ),
  );
}

/** Adds the ticked people of Hetu's list, without a password. */
export async function addFromHetuAction(of: PeopleOf, people: Chosen[]) {
  return done(
    await runAction(
      { access: canAddFromHetu, input: z.object({ of: z.enum(["client", "core9"]), people: z.array(z.object({ id: z.string().max(200), email: z.string().trim().toLowerCase().email("Enter a valid email address.").max(200).optional() })).min(1).max(500) }) },
      { of, people },
      ({ user, input }) => hetuPeopleService.add(user, input.of, input.people),
    ),
  );
}

export async function setUserActiveAction(id: string, on: boolean) {
  return done(
    await runAction(
      { access: canManageUsers, input: z.object({ id: z.string(), on: z.boolean() }) },
      { id, on },
      ({ user, input }) => usersService.setActive(user, input.id, input.on),
    ),
  );
}

export async function resetPasswordAction(id: string) {
  return done(
    await runAction({ access: canManageUsers, input: z.string() }, id, ({ user, input }) =>
      usersService.resetPassword(user, input),
    ),
  );
}

export async function decideRequestAction(id: string, approve: boolean, role: (typeof ROLES)[number]) {
  return done(
    await runAction(
      { access: canManageUsers, input: z.object({ id: z.string(), approve: z.boolean(), role: z.enum(ROLES) }) },
      { id, approve, role },
      ({ user, input }) => usersService.decideRequest(user, input.id, input.approve, input.role),
    ),
  );
}
