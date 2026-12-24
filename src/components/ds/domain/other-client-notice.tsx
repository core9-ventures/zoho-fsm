"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { pickFleetAction, switchClientAction } from "@/modules/ds/auth/auth.actions";

/** Shown instead of "not found" while one fleet is picked: the vehicle or device may be in another fleet. */
export function FleetFilterNotice({
  what,
  label,
  fleet,
}: {
  what: "vehicle" | "device";
  label: string;
  fleet: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Card className="mx-auto mt-10 max-w-lg">
      <CardContent className="space-y-3 py-6 text-center">
        <p className="text-muted-foreground text-sm">Not in the fleets you picked</p>
        <p>
          The {what} <span className="font-mono font-semibold">{label}</span> is not in {fleet}, the fleets you are
          looking at.
        </p>
        <Button
          disabled={pending}
          onClick={() =>
            start(async () => {
              if ((await pickFleetAction([])).ok) router.refresh();
            })
          }
        >
          Show all fleets
        </Button>
      </CardContent>
    </Card>
  );
}

/** Shown instead of "not found" when the vehicle or device belongs to another client this person can open. */
export function OtherClientNotice({
  what,
  label,
  client,
}: {
  what: "vehicle" | "device";
  label: string;
  client: { id: string; name: string };
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Card className="mx-auto mt-10 max-w-lg">
      <CardContent className="space-y-3 py-6 text-center">
        <p className="text-muted-foreground text-sm">Not in this client</p>
        <p>
          The {what} <span className="font-mono font-semibold">{label}</span> belongs to{" "}
          <span className="font-semibold">{client.name}</span>.
        </p>
        <Button
          disabled={pending}
          onClick={() =>
            start(async () => {
              if ((await switchClientAction(client.id)).ok) router.refresh();
              else toast.error("Could not switch client.");
            })
          }
        >
          Switch to {client.name}
        </Button>
      </CardContent>
    </Card>
  );
}
