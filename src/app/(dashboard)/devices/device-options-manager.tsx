"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { ListPlus, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { createDeviceOptionAction, updateDeviceOptionAction } from "@/modules/device-options/device-options.actions";
import type { DeviceOptionGroup, DeviceOptionItem, DeviceOptions } from "@/modules/device-options/device-options.schema";

/** One entry: rename it, or turn it off so the forms stop offering it (old records keep it). */
function OptionRow({ item }: { item: DeviceOptionItem }) {
  const router = useRouter();
  const [name, setName] = useState(item.name);
  const [pending, start] = useTransition();
  const changed = name.trim() !== item.name;

  function save(change: { name?: string; isActive?: boolean }, done: string) {
    start(async () => {
      const res = await updateDeviceOptionAction({ id: item.id, ...change });
      if (!res.ok) {
        toast.error(res.fieldErrors?.name?.[0] ?? res.fieldErrors?.isActive?.[0] ?? res.error);
        setName(item.name);
        return;
      }
      toast.success(done);
      router.refresh();
    });
  }

  return (
    <li className="flex items-center gap-2">
      <Input
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && changed) save({ name }, "Renamed.");
        }}
        maxLength={60}
        disabled={pending}
        aria-label={`Name of ${item.name}`}
        className={item.isActive ? "" : "text-muted-foreground line-through"}
      />
      {changed && (
        <Button type="button" size="sm" onClick={() => save({ name }, "Renamed.")} disabled={pending || !name.trim()}>
          Save
        </Button>
      )}
      <Switch
        checked={item.isActive}
        disabled={pending}
        onCheckedChange={(on) => save({ isActive: on }, on ? "Turned on." : "Turned off.")}
        aria-label={`${item.name} is offered on the forms`}
      />
    </li>
  );
}

function Group({ group, title, hint, items }: { group: DeviceOptionGroup; title: string; hint: string; items: DeviceOptionItem[] }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();

  function add() {
    if (!name.trim()) return;
    start(async () => {
      const res = await createDeviceOptionAction({ group, name });
      if (!res.ok) {
        setError(res.fieldErrors?.name?.[0] ?? res.error);
        return;
      }
      setError("");
      setName("");
      toast.success(`"${res.data.name}" added.`);
      router.refresh();
    });
  }

  return (
    <section className="space-y-3">
      <div>
        <h3 className="font-semibold">{title}</h3>
        <p className="text-muted-foreground text-xs">{hint}</p>
      </div>
      <ul className="space-y-2">
        {items.map((i) => (
          <OptionRow key={`${i.id}:${i.name}:${i.isActive}`} item={i} />
        ))}
      </ul>
      <form
        className="flex items-start gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <div className="flex-1">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={`Add a ${title.toLowerCase()}…`}
            maxLength={60}
            aria-invalid={!!error}
            aria-label={`New ${title.toLowerCase()}`}
          />
          {error && <p className="text-destructive mt-1 text-xs">{error}</p>}
        </div>
        <Button type="submit" variant="outline" disabled={pending || !name.trim()}>
          <Plus className="size-4" /> Add
        </Button>
      </form>
    </section>
  );
}

/** The office edits the two dropdowns of the installation forms: Device model and Device type. */
export function DeviceOptionsManager({ options }: { options: DeviceOptions }) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button type="button" variant="outline">
          <ListPlus className="size-4" /> Device & city options
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85svh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Device & city options</DialogTitle>
          <DialogDescription>
            The lists technicians choose from on the installation form. Add an entry, rename it, or turn it off. A
            rename also changes it on the records already saved; a turned-off entry is no longer offered, but old
            records keep it.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-6">
          <Group group="MODEL" title="Device model" hint="For example GPS tracker, Dashcam, DMS camera." items={options.models} />
          <Group group="TYPE" title="Device type" hint="Who the device is from: Core9 is the default; add others if needed." items={options.types} />
          <Group group="CITY" title="City" hint="The cities technicians pick on the installation form." items={options.cities} />
        </div>
      </DialogContent>
    </Dialog>
  );
}
