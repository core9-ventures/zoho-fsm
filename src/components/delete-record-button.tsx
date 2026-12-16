"use client";

import { Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/lib/action-result";

/**
 * The Delete button of a record page or list row, with a confirmation. Render it only for Admins: the server
 * refuses everyone else anyway. `action` is the record's delete server action with its id bound.
 */
export function DeleteRecordButton({
  action,
  name,
  description,
  redirectTo,
  withLabel = false,
}: {
  action: () => Promise<ActionResult<unknown>>;
  /** What is deleted, as the user knows it ("SR-0012", "LEA-1234"). */
  name: string;
  description: string;
  /** Where to go once it is gone (a detail page goes back to its list); a list row just refreshes. */
  redirectTo?: string;
  withLabel?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  // A row that opens on click must not see clicks in here (the dialog is in a portal, but React still bubbles them).
  return (
    <span className="contents" onClick={(e) => e.stopPropagation()}>
      <Button
        type="button"
        variant={withLabel ? "outline" : "ghost"}
        size={withLabel ? "default" : "sm"}
        aria-label={`Delete ${name}`}
        title="Delete (Admin only)"
        onClick={() => setOpen(true)}
      >
        <Trash2 />
        {withLabel && "Delete"}
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={`Delete ${name}?`}
        description={description}
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          const res = await action();
          if (!res.ok) {
            toast.error(res.error);
            return false;
          }
          toast.success(`${name} deleted.`);
          if (redirectTo) router.push(redirectTo);
          else router.refresh();
        }}
      />
    </span>
  );
}
