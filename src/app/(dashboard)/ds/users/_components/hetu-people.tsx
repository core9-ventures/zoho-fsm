"use client";

import { Loader2, UserPlus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { PeopleOf, Suggestion } from "@/modules/ds/users";
import { addFromHetuAction } from "@/modules/ds/users/users.actions";

/** The people found in DriveSense, to tick and add. Nobody is added without the button. */
export function HetuPeople({ of, name, list }: { of: PeopleOf; name: string; list: Suggestion[] }) {
  const router = useRouter();
  const [ticked, setTicked] = useState(() => new Set(list.filter((p) => p.tick).map((p) => p.id)));
  /** Emails typed for people who have none of their own in DriveSense. */
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState<string[]>([]);
  const [pending, start] = useTransition();
  const open = list.filter((p) => p.state !== "have");
  const ready = (p: Suggestion) => !!p.email || /^\S+@\S+\.\S+$/.test((typed[p.id] ?? "").trim());
  const chosen = open.filter((p) => ticked.has(p.id) && ready(p));
  const toggle = (id: string, on: boolean) =>
    setTicked((was) => {
      const next = new Set(was);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const add = () =>
    start(async () => {
      const res = await addFromHetuAction(of, chosen.map((p) => (p.email ? { id: p.id } : { id: p.id, email: typed[p.id].trim() })));
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setFailed(res.data.failed);
      const parts = [res.data.added && `${res.data.added} added`, res.data.updated && `${res.data.updated} given this client too`];
      toast.success(parts.filter(Boolean).join(", ") || "Nothing changed");
      router.refresh();
    });

  if (!list.length)
    return <p className="text-muted-foreground rounded-lg border p-6 text-sm">DriveSense lists nobody for {name}.</p>;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={pending || !chosen.length} onClick={add}>
          {pending ? <Loader2 className="animate-spin" /> : <UserPlus />} Add {chosen.length} {chosen.length === 1 ? "person" : "people"}
        </Button>
        <Button variant="outline" disabled={pending} onClick={() => setTicked(new Set(open.map((p) => p.id)))}>
          Tick all
        </Button>
        <Button variant="ghost" disabled={pending} onClick={() => setTicked(new Set())}>
          Untick all
        </Button>
        <span className="text-muted-foreground text-sm">
          {list.length} found, {list.length - open.length} already here
        </span>
      </div>
      {failed.length > 0 && (
        <ul className="border-destructive/40 rounded-lg border p-3 text-sm" role="alert">
          {failed.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
      )}
      <div className="bg-card rounded-xl border">
        <Table>
          <TableHeader>
            <TableRow>
              {["", "Name", "Role in DriveSense", "Role here", ...(of === "client" ? ["Fleets they will see"] : []), "Last DriveSense sign-in", ""].map((h, i) => (
                <TableHead key={i}>{h}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.map((p) => (
              <TableRow key={p.id} className={p.state === "have" ? "opacity-60" : ""}>
                <TableCell>
                  {p.state !== "have" && (
                    <Checkbox
                      aria-label={`Add ${p.name}`}
                      checked={ticked.has(p.id) && ready(p)}
                      disabled={pending || !ready(p)}
                      onCheckedChange={(v) => toggle(p.id, v === true)}
                    />
                  )}
                </TableCell>
                <TableCell>
                  <div className="font-medium">{p.name}</div>
                  {p.email ? (
                    <div className="text-muted-foreground text-xs">{p.email}</div>
                  ) : (
                    <Input
                      type="email"
                      aria-label={`Email of ${p.name}`}
                      placeholder="Their own Core9 email"
                      className="mt-1 h-8 w-56 text-xs"
                      disabled={pending}
                      value={typed[p.id] ?? ""}
                      onChange={(e) => {
                        setTyped({ ...typed, [p.id]: e.target.value });
                        toggle(p.id, true);
                      }}
                    />
                  )}
                </TableCell>
                <TableCell className="text-xs">{p.hetuRole || "None"}</TableCell>
                <TableCell className="text-xs">{p.roleTitle ?? "Viewer"}</TableCell>
                {of === "client" && (
                  <TableCell className="max-w-72 text-xs whitespace-normal">
                    {p.fleets.map((f) => f.slice(f.indexOf(":") + 1)).join(", ") || "None"}
                  </TableCell>
                )}
                <TableCell className="text-xs">{p.lastLogin ?? "Never"}</TableCell>
                <TableCell className="text-xs whitespace-normal">
                  {p.state === "have" ? <Badge variant="secondary">Already here</Badge>
                    : p.state === "add" ? <Badge variant="outline">Has an account, adds this client</Badge>
                    : <span className="text-muted-foreground">{[!p.email && "Shares one email with others in DriveSense", p.why].filter(Boolean).join(". ")}</span>}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
