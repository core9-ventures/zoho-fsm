"use client";

import { Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { setDeleteRightsAction } from "@/modules/users/users.actions";
import type { UserDto } from "@/modules/users/users.schema";

/** Super Admin only: may this person delete, and are they a Super Admin too? */
export function DeleteRightsDialog({
  user,
  open,
  onOpenChange,
}: {
  user: UserDto;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [canDelete, setCanDelete] = useState(user.canDelete);
  const [superAdmin, setSuperAdmin] = useState(user.superAdmin);
  const [busy, setBusy] = useState(false);
  // Only a built-in Admin can be the Super Admin.
  const mayBeSuper = user.role === "ADMIN" && !user.customRoleId;

  useEffect(() => {
    if (open) {
      setCanDelete(user.canDelete);
      setSuperAdmin(user.superAdmin);
    }
  }, [open, user.canDelete, user.superAdmin]);

  const save = async () => {
    setBusy(true);
    const res = await setDeleteRightsAction(user.id, { canDelete, superAdmin });
    setBusy(false);
    if (!res.ok) return void toast.error(res.error);
    toast.success(
      superAdmin
        ? `${user.fullName} is a Super Admin.`
        : canDelete
          ? `${user.fullName} can delete now.`
          : `${user.fullName} cannot delete anything.`,
    );
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete rights of {user.fullName}</DialogTitle>
          <DialogDescription>Without these, no delete button shows for them. It applies at once.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <label htmlFor="can-delete" className="flex cursor-pointer items-start gap-3">
            <Checkbox
              id="can-delete"
              className="mt-0.5"
              checked={canDelete || superAdmin}
              disabled={superAdmin}
              onCheckedChange={(v) => setCanDelete(v === true)}
            />
            <span>
              <span className="block text-sm font-medium">Can delete</span>
              <span className="text-muted-foreground block text-xs">
                {user.customRoleName
                  ? `Only in the areas where the ${user.customRoleName} role has the Delete tick (Roles page).`
                  : user.role === "DISPATCHER"
                    ? "In every area they can open, except invoices (Admin only)."
                    : "In every area they can open."}
              </span>
            </span>
          </label>
          {mayBeSuper && (
            <label htmlFor="super-admin" className="flex cursor-pointer items-start gap-3">
              <Checkbox
                id="super-admin"
                className="mt-0.5"
                checked={superAdmin}
                onCheckedChange={(v) => setSuperAdmin(v === true)}
              />
              <span>
                <span className="block text-sm font-medium">Super Admin</span>
                <span className="text-muted-foreground block text-xs">
                  Can delete anything, and chooses who else can delete. Give this to very few people.
                </span>
              </span>
            </label>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => void save()} disabled={busy}>
            {busy && <Loader2 className="animate-spin" />} Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
