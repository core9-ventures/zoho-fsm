"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { View } from "@/lib/ds/roles";
import { setMyViewAction } from "@/lib/ds/view.actions";

/** Admins only: look at the short menu technicians work with, or go back. It opens that view's home page. */
export function useView() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const pick = (v: View) =>
    start(async () => {
      const res = await setMyViewAction(v);
      if (!res.ok) toast.error(res.error);
      else router.push(v === "tech" ? "/ds/field" : "/home");
    });
  return { pending, pick };
}

/** Shown only while an admin looks at the technician view, so nobody is left in it by accident. */
export function BackToOffice() {
  const { pending, pick } = useView();
  return (
    <Button size="sm" disabled={pending} onClick={() => pick("admin")}>
      <Undo2 /> Office view
    </Button>
  );
}
