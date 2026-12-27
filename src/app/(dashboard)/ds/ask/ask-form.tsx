"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { askForVisitAction } from "@/modules/ds/ask/ask.actions";
import { ASK_FOR, type AskInput } from "@/modules/ds/ask/ask.schema";

const NEED: Record<(typeof ASK_FOR)[number], string> = {
  REPAIR: "Something is broken",
  MAINTENANCE: "Service is due",
  INSTALLATION: "Install a device",
  INSPECTION: "Check the vehicle",
  OTHER: "Something else",
};
const BLANK: AskInput = { vehicle: "", category: "REPAIR", details: "", phone: "", day: "" };
const SELECT = "border-input bg-background focus-visible:ring-ring h-9 w-full rounded-md border px-3 text-sm outline-none focus-visible:ring-2";

export function AskForm({ vehicles, today }: { vehicles: { id: string; plate: string }[]; today: string }) {
  const router = useRouter();
  const [v, setV] = useState(BLANK);
  const [plate, setPlate] = useState("");
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [busy, start] = useTransition();
  const set = (k: keyof AskInput) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  const wrong = (k: string) => errors[k] && <p className="text-destructive text-sm">{errors[k][0]}</p>;

  const send = () =>
    start(async () => {
      const found = vehicles.find((x) => x.plate.toLowerCase() === plate.trim().toLowerCase());
      if (!found) return setErrors({ vehicle: ["Choose one of your vehicles from the list."] });
      const res = await askForVisitAction({ ...v, vehicle: found.id });
      if (!res.ok) {
        setErrors(res.fieldErrors ?? {});
        toast.error(res.error);
        return;
      }
      setErrors({});
      setV(BLANK);
      setPlate("");
      toast.success(`Request ${res.data.number} is with the Core9 team.`);
      router.refresh();
    });

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor="ask-vehicle">Vehicle</Label>
        <Input id="ask-vehicle" list="ask-vehicles" autoComplete="off" placeholder="Type the plate" value={plate} onChange={(e) => setPlate(e.target.value)} />
        <datalist id="ask-vehicles">
          {vehicles.map((x) => (
            <option key={x.id} value={x.plate} />
          ))}
        </datalist>
        {wrong("vehicle")}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="ask-need">What do you need?</Label>
        <select id="ask-need" className={SELECT} value={v.category} onChange={set("category")}>
          {ASK_FOR.map((k) => (
            <option key={k} value={k}>
              {NEED[k]}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="ask-details">Details</Label>
        <Textarea id="ask-details" rows={4} value={v.details} onChange={set("details")} placeholder="What is wrong, and where the vehicle is" />
        {wrong("details")}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="ask-day">Day that suits you (optional)</Label>
          <Input id="ask-day" type="date" min={today} value={v.day} onChange={set("day")} />
          {wrong("day")}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="ask-phone">Phone for this visit (optional)</Label>
          <Input id="ask-phone" type="tel" value={v.phone} onChange={set("phone")} />
          {wrong("phone")}
        </div>
      </div>
      <Button type="submit" disabled={busy}>
        {busy ? "Sending" : "Send request"}
      </Button>
    </form>
  );
}
