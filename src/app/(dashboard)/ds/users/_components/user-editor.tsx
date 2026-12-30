"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Copy, KeyRound, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Field, NativeSelect } from "@/components/forms/field";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { CORE9_ONLY, isCore9Email } from "@/lib/ds/client-access";
import { HIDEABLE_FIELDS, PERMS, ROLE_PERMS } from "@/lib/ds/permissions";
import { accessFor, CLIENT_TITLE, DEPARTMENTS, TRANSPORTER_TITLE } from "@/lib/ds/role-titles";
import { isAdminRole, ROLE_LABEL, ROLES, type AppRole } from "@/lib/ds/roles";
import {
  decideRequestAction,
  resetPasswordAction,
  saveUserAction,
  setUserActiveAction,
} from "@/modules/ds/users/users.actions";
import type { UserInput } from "@/modules/ds/users/users.schema";

/** FSM merge: Super Admin is FieldServe's platform role, never given from these screens. */
const PICKABLE_ROLES = ROLES.filter((r) => r !== "SUPER_ADMIN");

type Options = {
  clients: { id: string; name: string }[];
  /** Fleets that can be ticked, per client. */
  fleets: { customerId: string; fleets: { key: string; label: string }[] }[];
  core9Domains: string[];
  transporters: string[];
  pages: { key: string; label: string }[];
  /** Dashboard tiles and widgets on shared screens, grouped for the checklist. */
  widgets: { group: string; items: { key: string; label: string }[] }[];
};

/** Show a temporary password once (legacy showTempPassword). */
function PasswordShown({ email, password, onClose }: { email: string; password: string; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Temporary password</DialogTitle>
          <DialogDescription>
            Give it to {email} privately. It is shown only now; they must choose their own at the first sign-in.
          </DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-2">
          <code className="bg-muted rounded px-3 py-2 font-mono text-lg">{password}</code>
          <Button
            size="icon"
            variant="outline"
            aria-label="Copy"
            onClick={() => navigator.clipboard.writeText(password).then(() => toast.success("Copied"))}
          >
            <Copy />
          </Button>
        </div>
        <DialogFooter>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function UserEditor({
  id,
  initial,
  options,
  trigger,
  triggerClassName,
  staff = null,
}: {
  id: string | null;
  initial: UserInput;
  options: Options;
  /** What the button that opens the form says. */
  trigger: React.ReactNode;
  /** How that button looks; by default a link-style name for an edit, a button for "Add user". */
  triggerClassName?: string;
  /** FieldServe's own staff: their FieldServe role (Admin, Dispatcher), which is changed on its Users page only. */
  staff?: string | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [d, setD] = useState<UserInput>(initial);
  const [shown, setShown] = useState<{ email: string; password: string } | null>(null);
  const [pending, start] = useTransition();
  const perms = d.perms ?? ROLE_PERMS[d.role as AppRole];
  const core9 = !!staff || isCore9Email(d.email, options.core9Domains);
  /** The full name is always first + last name, so lists and the audit trail show one spelling. */
  const setName = (p: { firstName?: string; lastName?: string }) => {
    const n = { firstName: d.firstName ?? "", lastName: d.lastName ?? "", ...p };
    setD({ ...d, ...n, fullName: [n.firstName.trim(), n.lastName.trim()].filter(Boolean).join(" ") });
  };
  const toggle = (list: string[], v: string, on: boolean) =>
    on ? [...new Set([...list, v])] : list.filter((x) => x !== v);
  const box = (label: string, on: boolean, change: (on: boolean) => void, disabled = false) => (
    <label key={label} className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={on} disabled={disabled} onChange={(e) => change(e.target.checked)} />
      {label}
    </label>
  );

  return (
    <>
      <Dialog open={open} onOpenChange={setOpen}>
        {/* Not `asChild`: on a long page the server sends this part late, and asChild then draws nothing. */}
        <DialogTrigger className={triggerClassName ?? (id ? "text-left hover:underline" : buttonVariants())}>
          {trigger}
        </DialogTrigger>
        <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{id ? "Edit user" : "Add user"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="First name">
                <Input value={d.firstName ?? ""} onChange={(e) => setName({ firstName: e.target.value })} />
              </Field>
              <Field label="Last name">
                <Input value={d.lastName ?? ""} onChange={(e) => setName({ lastName: e.target.value })} />
              </Field>
              <Field label="Work email">
                <Input value={d.email} disabled={!!id} onChange={(e) => setD({ ...d, email: e.target.value })} />
              </Field>
              <Field label="Username" hint="Optional. They can sign in with this or their email">
                <Input
                  value={d.username ?? ""}
                  autoCapitalize="none"
                  onChange={(e) => setD({ ...d, username: e.target.value })}
                />
              </Field>
              <Field label="Mobile" hint="Pakistan number, e.g. 0300 1234567 (saved as +92…)">
                <Input
                  value={d.mobile ?? ""}
                  inputMode="tel"
                  placeholder="+92 300 1234567"
                  onChange={(e) => setD({ ...d, mobile: e.target.value })}
                />
              </Field>
              <Field
                label="DriveSense role"
                hint="Same name as in the DriveSense portal. Picking one sets the access below"
              >
                <NativeSelect
                  value={d.roleTitle ?? ""}
                  onChange={(e) => {
                    const t = e.target.value;
                    if (!t) return setD({ ...d, roleTitle: null });
                    const a = accessFor(t);
                    setD({ ...d, roleTitle: t, role: a.role, perms: a.perms as UserInput["perms"] });
                  }}
                >
                  <option value="">(not set)</option>
                  {DEPARTMENTS.map((dep) => (
                    <optgroup key={dep.key} label={dep.label}>
                      {dep.names.map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                  <optgroup label="Transporter">
                    <option value={TRANSPORTER_TITLE}>{TRANSPORTER_TITLE}</option>
                  </optgroup>
                  <optgroup label="Client">
                    <option value={CLIENT_TITLE}>{CLIENT_TITLE}</option>
                  </optgroup>
                </NativeSelect>
              </Field>
              <Field
                label="Portal access level"
                hint={
                  staff
                    ? "Set on the Users page in Settings"
                    : "Picking one resets the permissions to its defaults"
                }
              >
                {staff ? (
                  <Input value={staff} disabled />
                ) : (
                <NativeSelect
                  value={d.role}
                  onChange={(e) => setD({ ...d, role: e.target.value as AppRole, perms: null })}
                >
                  {/* A FieldServe Admin shows as Super Admin (set on FieldServe's Users page, not here). */}
                  {(d.role === "SUPER_ADMIN" ? ROLES : PICKABLE_ROLES).map((r) => (
                    <option
                      key={r}
                      value={r}
                      disabled={(!core9 && isAdminRole(r)) || (r === "SUPER_ADMIN") !== (d.role === "SUPER_ADMIN")}
                    >
                      {ROLE_LABEL[r]}
                      {!core9 && isAdminRole(r) && " (Core9 staff only)"}
                    </option>
                  ))}
                </NativeSelect>
                )}
              </Field>
              <Field label="Note">
                <Input value={d.note ?? ""} onChange={(e) => setD({ ...d, note: e.target.value })} />
              </Field>
            </div>
            <section className="space-y-1.5">
              <p className="text-sm font-medium">What they can do</p>
              <div className="grid gap-1 sm:grid-cols-2">
                {PERMS.map((p) =>
                  box(
                    p.label,
                    perms.includes(p.key) && (core9 || !CORE9_ONLY.includes(p.key)),
                    (on) => setD({ ...d, perms: toggle([...perms], p.key, on) as UserInput["perms"] }),
                    !core9 && CORE9_ONLY.includes(p.key),
                  ),
                )}
              </div>
            </section>
            <section className="space-y-1.5">
              <p className="text-sm font-medium">Clients and fleets they can see</p>
              {core9 ? (
                <p className="text-muted-foreground text-sm">Core9 staff see every client and every fleet.</p>
              ) : (
                <>
                  <p className="text-muted-foreground text-xs">
                    A client user sees only what is ticked here. Tick the client, then the fleets assigned to them.
                  </p>
                  <div className="space-y-2">
                    {options.clients.map((c) => {
                      const on = d.clients.includes(c.id);
                      const choices = options.fleets.find((f) => f.customerId === c.id)?.fleets ?? [];
                      const none = !choices.some((f) => d.fleets.includes(f.key));
                      return (
                        <div key={c.id} className={on ? "rounded border p-2" : "px-2"}>
                          {box(c.name, on, (v) =>
                            setD({
                              ...d,
                              clients: toggle(d.clients, c.id, v),
                              fleets: v ? d.fleets : d.fleets.filter((f) => !f.startsWith(`${c.id}:`)),
                            }),
                          )}
                          {on && (
                            <div className="mt-1.5 flex flex-wrap gap-3 pl-6">
                              {choices.map((f) =>
                                box(f.label, d.fleets.includes(f.key), (v) =>
                                  setD({ ...d, fleets: toggle(d.fleets, f.key, v) }),
                                ),
                              )}
                              {none && (
                                <span className="w-full text-xs text-amber-700 dark:text-amber-400">
                                  No fleet ticked yet: they will not see any {c.name} vehicles.
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </section>
            <section className="space-y-1.5">
              <p className="text-sm font-medium">
                Transporters they can see <span className="text-muted-foreground font-normal">· none ticked = all</span>
              </p>
              <div className="grid max-h-40 gap-1 overflow-y-auto rounded border p-2 sm:grid-cols-2">
                {options.transporters.map((t) =>
                  box(t, d.transporters.includes(t), (on) =>
                    setD({ ...d, transporters: toggle(d.transporters, t, on) }),
                  ),
                )}
              </div>
            </section>
            <section className="space-y-1.5">
              <p className="text-sm font-medium">Pages they see</p>
              <div className="flex flex-wrap gap-3">
                {options.pages.map((p) =>
                  box(
                    p.label,
                    !d.hiddenPages.includes(p.key),
                    (on) => setD({ ...d, hiddenPages: toggle(d.hiddenPages, p.key, !on) }),
                    ["dashboard", "users", "admin"].includes(p.key),
                  ),
                )}
              </div>
            </section>
            <section className="space-y-1.5">
              <p className="text-sm font-medium">Details they see</p>
              <div className="flex flex-wrap gap-3">
                {HIDEABLE_FIELDS.map((f) =>
                  box(f.label, !d.hiddenFields.includes(f.key), (on) =>
                    setD({ ...d, hiddenFields: toggle(d.hiddenFields, f.key, !on) }),
                  ),
                )}
              </div>
            </section>
            <section className="space-y-1.5">
              <p className="text-sm font-medium">Widgets they see</p>
              {options.widgets
                .filter((g) => g.items.length)
                .map((g) => (
                  <div key={g.group} className="space-y-1">
                    <p className="text-muted-foreground text-xs">{g.group}</p>
                    <div className="flex flex-wrap gap-3">
                      {g.items.map((w) =>
                        box(w.label, !d.hiddenWidgets.includes(w.key), (on) =>
                          setD({ ...d, hiddenWidgets: toggle(d.hiddenWidgets, w.key, !on) }),
                        ),
                      )}
                    </div>
                  </div>
                ))}
            </section>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const res = await saveUserAction(id, d);
                  if (!res.ok) {
                    toast.error(res.error);
                    return;
                  }
                  setOpen(false);
                  toast.success(id ? "User updated" : "User added");
                  if (res.data.password) setShown({ email: res.data.email, password: res.data.password });
                  router.refresh();
                })
              }
            >
              {pending && <Loader2 className="animate-spin" />} {id ? "Save changes" : "Add user"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {shown && <PasswordShown {...shown} onClose={() => setShown(null)} />}
    </>
  );
}

/** `fresh`: the person has no password yet. */
export function UserRowActions({ id, active, fresh }: { id: string; active: boolean; fresh?: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [shown, setShown] = useState<{ email: string; password: string } | null>(null);
  return (
    <span className="flex gap-1">
      <Button
        size="sm"
        variant="ghost"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const res = await setUserActiveAction(id, !active);
            if (!res.ok) toast.error(res.error);
            router.refresh();
          })
        }
      >
        {active ? "Switch off" : "Switch on"}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const res = await resetPasswordAction(id);
            if (!res.ok) toast.error(res.error);
            else setShown(res.data);
          })
        }
      >
        <KeyRound /> {fresh ? "Give password" : "Reset password"}
      </Button>
      {shown && <PasswordShown {...shown} onClose={() => setShown(null)} />}
    </span>
  );
}

export function RequestActions({ id }: { id: string }) {
  const router = useRouter();
  const [role, setRole] = useState<AppRole>("VIEWER");
  const [pending, start] = useTransition();
  const [shown, setShown] = useState<{ email: string; password: string } | null>(null);
  const decide = (approve: boolean) =>
    start(async () => {
      const res = await decideRequestAction(id, approve, role);
      if (!res.ok) toast.error(res.error);
      else if (res.data.password) setShown({ email: res.data.email, password: res.data.password });
      router.refresh();
    });
  return (
    <span className="flex items-center gap-1">
      <NativeSelect className="w-36" value={role} onChange={(e) => setRole(e.target.value as AppRole)}>
        {PICKABLE_ROLES.map((r) => (
          <option key={r} value={r}>
            {ROLE_LABEL[r]}
          </option>
        ))}
      </NativeSelect>
      <Button size="sm" disabled={pending} onClick={() => decide(true)}>
        Approve
      </Button>
      <Button size="sm" variant="ghost" disabled={pending} onClick={() => decide(false)}>
        Decline
      </Button>
      {shown && <PasswordShown {...shown} onClose={() => setShown(null)} />}
    </span>
  );
}
