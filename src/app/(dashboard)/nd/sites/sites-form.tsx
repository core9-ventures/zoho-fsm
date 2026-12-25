"use client";

import { useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { saveTrackedSitesAction } from "@/modules/nd/nd.actions";

type Site = { code: string; name: string };

/** "Every plant", or a switch per plant. */
export function SitesForm({ sites, tracked }: { sites: Site[]; tracked: string[] }) {
  const [all, setAll] = useState(tracked.length === 0);
  const [picked, setPicked] = useState(new Set(tracked));
  const [search, setSearch] = useState("");
  const [pending, start] = useTransition();
  const shown = sites.filter((s) => `${s.name} ${s.code}`.toLowerCase().includes(search.trim().toLowerCase()));

  const toggle = (code: string, on: boolean) =>
    setPicked((old) => {
      const next = new Set(old);
      if (on) next.add(code);
      else next.delete(code);
      return next;
    });
  const save = () =>
    start(async () => {
      const res = await saveTrackedSitesAction(all ? [] : [...picked]);
      if (!res.ok) return void toast.error(res.error);
      toast.success(all ? "ND follows every plant." : `ND follows ${picked.size} plant${picked.size === 1 ? "" : "s"}.`);
    });

  return (
    <Card>
      <CardContent className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <Label htmlFor="all-sites">Track every plant</Label>
            <p className="text-muted-foreground text-sm">Turn off to choose the plants yourself. New plants are then not added by themselves.</p>
          </div>
          <Switch id="all-sites" checked={all} onCheckedChange={setAll} />
        </div>
        {!all && (
          <>
            {sites.length > 8 && (
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search plant" aria-label="Search plant" />
            )}
            <ul className="max-h-[50svh] divide-y overflow-y-auto rounded-lg border">
              {shown.map((s) => (
                <li key={s.code} className="flex items-center justify-between gap-3 px-3 py-2.5">
                  <Label htmlFor={`site-${s.code}`} className="flex-1 font-normal">
                    {s.name}
                  </Label>
                  <Switch id={`site-${s.code}`} checked={picked.has(s.code)} onCheckedChange={(on) => toggle(s.code, on)} />
                </li>
              ))}
              {shown.length === 0 && <li className="text-muted-foreground px-3 py-6 text-center text-sm">No plant found.</li>}
            </ul>
          </>
        )}
        <div className="flex items-center justify-between gap-3">
          <p className="text-muted-foreground text-sm">{all ? `All ${sites.length} plants` : `${picked.size} of ${sites.length} plants chosen`}</p>
          <Button onClick={save} disabled={pending || (!all && picked.size === 0)}>
            {pending && <Loader2 className="animate-spin" />} Save
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
