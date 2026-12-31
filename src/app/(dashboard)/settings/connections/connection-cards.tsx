"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { ChevronDown, CircleCheck, CircleDashed, LayoutGrid, Loader2, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Field } from "@/components/forms/field";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { removeConnectionAction, saveConnectionAction, testConnectionAction } from "@/modules/connections/connections.actions";
import { CONNECTIONS, type ConnectionCard, type ConnectionDef } from "@/modules/connections/connections.defs";

function statusOf(c: ConnectionCard) {
  if (c.state === "off") return { icon: CircleDashed, tone: "text-muted-foreground", text: "Not connected" };
  if (c.state === "locked") return { icon: TriangleAlert, tone: "text-destructive", text: "Enter the login again" };
  if (c.test && !c.test.ok) return { icon: TriangleAlert, tone: "text-destructive", text: "Not working" };
  if (c.test?.ok) return { icon: CircleCheck, tone: "text-emerald-600 dark:text-emerald-400", text: "Working" };
  return { icon: CircleCheck, tone: "text-muted-foreground", text: "Set on the server" };
}

/** What is kept is the list of hidden cards, so a connection that is added later shows by itself. */
const HIDDEN_KEY = "fieldserve.connections.hidden";

/** Which cards this person took off the page, in this browser only. */
function useHidden() {
  const [hidden, setHidden] = useState<string[]>([]);
  useEffect(() => {
    try {
      const had: unknown = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? "[]");
      if (Array.isArray(had)) setHidden(had.filter((k) => CONNECTIONS.some((d) => d.key === k)));
    } catch {
      /* storage unavailable or not readable: every card shows */
    }
  }, []);
  const keep = (next: string[]) => {
    setHidden(next);
    try {
      localStorage.setItem(HIDDEN_KEY, JSON.stringify(next));
    } catch {
      /* storage unavailable: it holds until the page is left */
    }
  };
  return [hidden, keep] as const;
}

/** The whole page in one line. Hidden cards count too: a broken connection must not go unseen. */
function summaryOf(cards: ConnectionCard[]): string {
  const count = new Map<string, number>();
  for (const c of cards) count.set(statusOf(c).text, (count.get(statusOf(c).text) ?? 0) + 1);
  return ["Not working", "Enter the login again", "Working", "Set on the server", "Not connected"]
    .filter((s) => count.has(s))
    .map((s) => `${count.get(s)} ${s.toLowerCase()}`)
    .join(", ");
}

export function ConnectionCards({ cards }: { cards: ConnectionCard[] }) {
  const router = useRouter();
  const [hidden, setHidden] = useHidden();
  const [open, setOpen] = useState<string[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<ConnectionDef | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const edited = CONNECTIONS.find((d) => d.key === editing);

  const test = (key: string) => {
    setTesting(key);
    start(async () => {
      const res = await testConnectionAction(key);
      setTesting(null);
      if (!res.ok) toast.error(res.error);
      else if (res.data.ok) toast.success(res.data.note);
      else toast.error(res.data.note, { duration: 10_000 });
      router.refresh();
    });
  };
  const remove = (def: ConnectionDef) =>
    start(async () => {
      const res = await removeConnectionAction(def.key);
      if (res.ok) toast.success(`${def.name}: login removed.`);
      else toast.error(res.error);
      setRemoving(null);
      router.refresh();
    });

  const show = (key: string, on: boolean) => setHidden(on ? hidden.filter((k) => k !== key) : [...hidden, key]);
  const shown = CONNECTIONS.filter((d) => !hidden.includes(d.key));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Connections</h1>
          <p className="text-muted-foreground text-sm">
            {summaryOf(cards)}. Passwords are kept encrypted and are never shown again.
          </p>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline">
              <LayoutGrid aria-hidden /> Cards {shown.length} of {CONNECTIONS.length} <ChevronDown aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-72">
            <DropdownMenuLabel>Cards on this page</DropdownMenuLabel>
            {CONNECTIONS.map((d) => {
              const s = statusOf(cards.find((c) => c.key === d.key)!);
              return (
                <DropdownMenuCheckboxItem
                  key={d.key}
                  checked={!hidden.includes(d.key)}
                  onCheckedChange={(on) => show(d.key, on === true)}
                  // Stays open, to tick several.
                  onSelect={(e) => e.preventDefault()}
                >
                  {d.name}
                  <span className={`ml-auto text-xs ${s.tone}`}>{s.text}</span>
                </DropdownMenuCheckboxItem>
              );
            })}
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={!hidden.length} onSelect={(e) => { e.preventDefault(); setHidden([]); }}>
              Show all cards
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {!shown.length && (
        <div className="text-muted-foreground flex flex-col items-center gap-3 rounded-xl border border-dashed p-10 text-sm">
          No card is ticked.
          <Button size="sm" variant="outline" onClick={() => setHidden([])}>
            Show all cards
          </Button>
        </div>
      )}
      <div className="grid items-start gap-3 md:grid-cols-2">
        {shown.map((def) => {
          const card = cards.find((c) => c.key === def.key)!;
          const s = statusOf(card);
          const more = open.includes(def.key);
          const failing = !!card.test && !card.test.ok;
          return (
            <section key={def.key} className="bg-card flex flex-col gap-3 rounded-xl border p-4">
              <div className="flex items-center gap-2.5">
                <Checkbox
                  id={`show-${def.key}`}
                  checked
                  aria-label={`Show ${def.name} on this page`}
                  title="Untick to take this card off the page"
                  onCheckedChange={() => {
                    show(def.key, false);
                    toast.success(`${def.name} is off the page. Tick it under Cards to bring it back.`);
                  }}
                />
                <h2 className="min-w-0 truncate font-semibold">{def.name}</h2>
                <span className={`ml-auto flex shrink-0 items-center gap-1.5 text-sm font-medium ${s.tone}`}>
                  <s.icon className="size-4" aria-hidden /> {s.text}
                </span>
              </div>
              {/* A problem is never folded away. */}
              {failing && !more && <p className="text-destructive text-sm">{card.test!.note}</p>}
              {more && (
                <div id={`about-${def.key}`} className="space-y-2 text-sm">
                  <p className="text-muted-foreground">{def.use}</p>
                  {card.test && (
                    <p>
                      {card.test.note} <span className="text-muted-foreground">Tested {card.test.at}</span>
                    </p>
                  )}
                  {card.changedBy && (
                    <p className="text-muted-foreground text-xs">
                      Entered by {card.changedBy}, {card.changedAt}
                    </p>
                  )}
                  {def.apis && card.tokenFrom && <ApiDetails def={def} card={card} />}
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant={card.state === "off" ? "default" : "outline"} disabled={busy} onClick={() => setEditing(def.key)}>
                  {card.state === "off" ? "Set up" : "Change"}
                </Button>
                {(card.state === "saved" || card.state === "server") && (
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => test(def.key)}>
                    {testing === def.key && <Loader2 className="animate-spin" />} Test
                  </Button>
                )}
                {more && (card.state === "saved" || card.state === "locked") && (
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => setRemoving(def)}>
                    Remove
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  className="ml-auto"
                  aria-expanded={more}
                  aria-controls={more ? `about-${def.key}` : undefined}
                  aria-label={`Details of ${def.name}`}
                  onClick={() => setOpen(more ? open.filter((k) => k !== def.key) : [...open, def.key])}
                >
                  Details <ChevronDown className={`transition-transform ${more ? "rotate-180" : ""}`} aria-hidden />
                </Button>
              </div>
            </section>
          );
        })}
      </div>

      {edited && <EditDialog key={edited.key} def={edited} card={cards.find((c) => c.key === edited.key)!} onClose={() => setEditing(null)} />}

      <AlertDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove the {removing?.name} login?</AlertDialogTitle>
            <AlertDialogDescription>
              The app stops reading from it, unless the server has a login of its own. Data that is already here stays.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction disabled={busy} onClick={(e) => { e.preventDefault(); if (removing) remove(removing); }}>
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** Where the token comes from, and the calls the app makes there. */
function ApiDetails({ def, card }: { def: ConnectionDef; card: ConnectionCard }) {
  return (
    <div className="space-y-3 border-t pt-3 text-sm">
      <p>
        <span className="font-medium">Token</span>{" "}
        <span className="text-muted-foreground">
          {card.tokenFrom === "drivesense" ? `Taken from ${def.tokenOf}, always the newest one` : "From this app's own Hetu account"}
        </span>
      </p>
      <div className="space-y-1.5">
        <h3 className="font-medium">APIs in use</h3>
        <p className="text-muted-foreground text-xs break-all">{card.shown[def.fields[0].key]}</p>
        <ul className="space-y-1.5">
          {def.apis!.map((a) => (
            <li key={a.path} className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-muted-foreground w-9 shrink-0 text-xs">{a.method}</span>
              <code className="text-xs break-all">{a.path}</code>
              <span className="text-muted-foreground text-xs">{a.use}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function EditDialog({ def, card, onClose }: { def: ConnectionDef; card: ConnectionCard; onClose: () => void }) {
  const router = useRouter();
  const [values, setValues] = useState<Record<string, string>>(card.shown);
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const kept = card.state === "saved";
  const address = values[def.fields[0].key] ?? "";

  const save = (anyway: boolean) =>
    start(async () => {
      setErrors({});
      const res = await saveConnectionAction({ key: def.key, values, anyway });
      if (!res.ok) {
        setErrors(res.fieldErrors ?? {});
        setFailed(null);
        if (!res.fieldErrors) toast.error(res.error);
        return;
      }
      if (!res.data.saved) return setFailed(res.data.note);
      if (res.data.ok) toast.success(`${def.name} is connected. ${res.data.note}`);
      else toast.warning(`${def.name} is saved, but it does not work yet.`);
      onClose();
      router.refresh();
    });

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent>
        <form
          autoComplete="off"
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            save(false);
          }}
        >
          <DialogHeader>
            <DialogTitle>{def.name}</DialogTitle>
            <DialogDescription>{def.note ?? `${def.use}.`}</DialogDescription>
          </DialogHeader>
          {def.fields.map((f) => {
            const Control = f.secret ? PasswordInput : Input;
            return (
              <Field
                key={f.key}
                label={f.optional ? `${f.label} (optional)` : f.label}
                htmlFor={f.key}
                error={errors[f.key]?.[0]}
                hint={f.secret && kept && !(def.pair && !card.shown[def.pair[0]]) ? "Leave empty to keep the saved one." : f.hint}
              >
                <Control
                  id={f.key}
                  autoComplete={f.secret ? "new-password" : "off"}
                  spellCheck={false}
                  placeholder={f.placeholder}
                  value={values[f.key] ?? ""}
                  aria-invalid={!!errors[f.key]}
                  onChange={(e) => {
                    setValues({ ...values, [f.key]: e.target.value });
                    setFailed(null);
                  }}
                />
              </Field>
            );
          })}
          {/^http:\/\//i.test(address) && (
            <p className="text-sm text-amber-700 dark:text-amber-400">
              This address starts with http, so the password travels unprotected. Use https if the system has it.
            </p>
          )}
          {failed && (
            <p role="alert" className="border-destructive/40 text-destructive rounded-md border p-3 text-sm">
              Not saved. {failed}
            </p>
          )}
          <DialogFooter>
            {failed && (
              <Button type="button" variant="ghost" disabled={busy} onClick={() => save(true)}>
                Save anyway
              </Button>
            )}
            <Button type="submit" disabled={busy}>
              {busy && <Loader2 className="animate-spin" />} Test and save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
