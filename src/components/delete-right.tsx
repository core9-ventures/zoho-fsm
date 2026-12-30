"use client";

import { createContext, useContext } from "react";
import { may, type AppPermission, type PermissionResource } from "@/lib/permissions";

type Rights = Parameters<typeof may>[0];

const RightsContext = createContext<Rights | null>(null);

/** Tells every screen below it what the signed-in person may delete (set once, in the office layout). */
export function DeleteRightProvider({ user, children }: { user: Rights; children: React.ReactNode }) {
  return <RightsContext.Provider value={user}>{children}</RightsContext.Provider>;
}

/** Should the delete button show? Only for the Super Admin and the people they allow; the server checks it again. */
export function useMayDelete(resource: PermissionResource): boolean {
  const user = useContext(RightsContext);
  return !!user && may(user, `${resource}:delete` as AppPermission);
}
