import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { sp, type SP } from "@/components/ds/domain/list-tools";
import { HetuPeople } from "./_components/hetu-people";
import { RequestActions, UserEditor, UserRowActions } from "./_components/user-editor";
import { Kpi, LinkTabs, PageHeader, urlWith } from "@/components/ds/domain/widgets";
import { Pencil } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { dbFor, requireUser } from "@/lib/ds/auth";
import { accessOf, core9DomainsFor, FSM_STAFF_ROLES, fleetsOf, NO_FLEET } from "@/lib/ds/client-access";
import { clientTag } from "@/lib/ds/clients";
import { env } from "@/lib/ds/env";
import { applyLayout, NAV } from "@/lib/ds/nav";
import { getLayout } from "@/modules/ds/admin";
import { listBoards } from "@/modules/ds/boards";
import { DASH_TILES } from "@/lib/ds/widgets";
import { canManageUsers } from "@/lib/ds/permissions";
import { ROLE_LABEL } from "@/lib/ds/roles";
import { ROLE_LABEL as FSM_ROLE_LABEL } from "@/lib/roles"; // ds-port: keep (FSM's role names)
import { AppError } from "@/lib/ds/errors";
import { formatIn } from "@/lib/ds/tz";
import { canAddFromHetu, hetuPeopleService, usersService, withinReach, type PeopleOf } from "@/modules/ds/users";
import { ScreenWidgets } from "@/components/overview/screen-widgets";

export const metadata: Metadata = { title: "Users" };

const PATH = "/ds/users";

/** Users & sign-in (legacy users.js:56-133), Super Admin or `users` permission. */
export default async function UsersPage({ searchParams }: { searchParams: Promise<SP> }) {
  const params = await searchParams;
  const user = await requireUser();
  if (!canManageUsers(user)) redirect("/ds/dashboard");
  const tab = sp(params, "tab") || "people";
  const tz = user.client.timeZone;
  const [people, requests, owners, layout, fleets] = await Promise.all([
    usersService.list(user),
    usersService.requests(user),
    // Every transporter of the client, whatever fleets the top bar is showing.
    dbFor(user).vehicle.findMany({ select: { transporter: true }, distinct: ["transporter"] }),
    getLayout(dbFor(user)),
    usersService.fleetOptions(user),
  ]);
  const shared = (await listBoards(dbFor(user), user)).filter((b) => b.ownerId === null);
  const options = {
    // The ds-job client key ("ul"): what User.clients and User.fleets store.
    clients: user.clients.map((c) => ({ id: c.key, name: c.name })),
    fleets,
    core9Domains: env.CORE9_DOMAINS,
    transporters: [...new Set(owners.map((v) => v.transporter).filter((t): t is string => !!t))].sort(),
    pages: applyLayout(NAV, layout).map((n) => ({ key: n.key, label: n.label })),
    widgets: [
      { group: "Dashboard", items: DASH_TILES },
      ...shared.map((b) => ({
        group: `Screen · ${b.name}`,
        items: ((b.widgets ?? []) as { id: string; title?: string }[]).map((w, i) => ({
          key: w.id,
          label: w.title || `Widget ${i + 1}`,
        })),
      })),
    ],
  };
  const clientIds = user.clients.map((c) => c.key);
  const tagOf = (key: string) => clientTag(user.clients.find((c) => c.key === key) ?? { id: key, name: key });
  const pending = requests.filter((r) => r.status === "Pending");
  const on = people.filter((p) => p.isActive);
  const monthAgo = new Date(Date.now() - 30 * 864e5);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Client access"
        note="Who can sign in, what they can do, and which clients and fleets they see."
        actions={
          <UserEditor
            id={null}
            options={options}
            initial={{
              email: "",
              fullName: "",
              firstName: "",
              lastName: "",
              username: "",
              mobile: "",
              roleTitle: null,
              role: "STANDARD_USER",
              perms: null,
              clients: [user.client.key],
              transporters: [],
              fleets: [],
              hiddenPages: [],
              hiddenFields: [],
              hiddenWidgets: [],
              note: "",
            }}
            trigger="Add user"
          />
        }
      />
      <LinkTabs
        tabs={[
          { key: "people", label: "People", count: people.length },
          { key: "requests", label: "Access requests", count: pending.length },
          ...(canAddFromHetu(user) ? [{ key: "hetu", label: "Add from DriveSense" }] : []),
          { key: "log", label: "Sign-in log" },
        ]}
        current={tab}
        hrefFor={(k) => urlWith(PATH, { tab: k === "people" ? "" : k })}
      />
      <div className="num-strip">
        <Kpi label="People" value={people.length} hint={`${on.filter((p) => p.passwordHash).length} can sign in`} href={PATH} />
        <Kpi label="Switched off" value={people.length - on.length} hint="Cannot sign in" />
        <Kpi
          label="Signed in, last 30 days"
          value={on.filter((p) => p.lastLoginAt && p.lastLoginAt > monthAgo).length}
          tone="g"
        />
        <Kpi
          label="Waiting on a password"
          value={on.filter((p) => !p.passwordHash || p.mustChangePassword).length}
          hint="No password yet, or must change it"
          tone={on.some((p) => !p.passwordHash || p.mustChangePassword) ? "a" : ""}
        />
        <Kpi
          label="Access requests"
          value={pending.length}
          hint="Waiting for a decision"
          href={urlWith(PATH, { tab: "requests" })}
          tone={pending.length ? "a" : ""}
        />
      </div>
      <ScreenWidgets counters={false} />

      {tab === "people" && (
        <Card className="py-0">
          <CardContent className="px-0">
            <Table>
              <TableHeader>
                <TableRow>
                  {[
                    "Name",
                    "Role",
                    "Permissions",
                    "Clients and fleets",
                    "Transporters",
                    "Sign-in",
                    "Last sign-in",
                    "",
                  ].map((h) => (
                    <TableHead key={h}>{h}</TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {people.map((p) => {
                  const access = accessOf(p, core9DomainsFor(p.fsmRole, p.email, env.CORE9_DOMAINS), clientIds);
                  // FieldServe's own staff show their FieldServe role (Admin, Dispatcher).
                  const staff = FSM_STAFF_ROLES.includes(p.fsmRole) ? FSM_ROLE_LABEL[p.fsmRole] : null;
                  const roleName = staff ?? ROLE_LABEL[access.role];
                  const reach = withinReach(user, p);
                  const name = (
                    <>
                      <div className="font-medium">{p.fullName}</div>
                      <div className="text-muted-foreground text-xs">{p.email}</div>
                    </>
                  );
                  const initial = {
                    email: p.email,
                    fullName: p.fullName,
                    firstName: p.firstName ?? p.fullName.split(" ")[0] ?? "",
                    lastName: p.lastName ?? p.fullName.split(" ").slice(1).join(" "),
                    username: p.username ?? "",
                    mobile: p.mobile ?? "",
                    roleTitle: p.roleTitle ?? null,
                    role: p.role,
                    perms: p.permsCustom ? (p.perms as UserEditorPerms) : null,
                    clients: p.clients,
                    transporters: p.transporters,
                    fleets: p.fleets,
                    hiddenPages: p.hiddenPages,
                    hiddenFields: p.hiddenFields,
                    hiddenWidgets: p.hiddenWidgets,
                    note: p.note ?? "",
                  };
                  return (
                    <TableRow key={p.id} className={p.isActive ? "" : "opacity-60"}>
                      <TableCell>
                        {reach ? <UserEditor id={p.id} options={options} initial={initial} trigger={name} staff={staff} /> : name}
                      </TableCell>
                      <TableCell>
                        {p.roleTitle ?? roleName}
                        {p.roleTitle && <div className="text-muted-foreground text-xs">{roleName}</div>}
                      </TableCell>
                      <TableCell className="text-xs">{access.perms.join(", ") || "—"}</TableCell>
                      <TableCell className="text-xs">
                        {access.core9 ? (
                          "All (Core9)"
                        ) : access.clients.length ? (
                          access.clients.map((c) => {
                            const own = fleetsOf(c, p.fleets).map((f) => (f === NO_FLEET ? "No fleet type" : f));
                            return (
                              <div key={c}>
                                <span className="font-medium">{tagOf(c)}:</span>{" "}
                                {own.join(", ") || (
                                  <span className="text-amber-700 dark:text-amber-400">no fleet yet</span>
                                )}
                              </div>
                            );
                          })
                        ) : (
                          <span className="text-amber-700 dark:text-amber-400">No client yet</span>
                        )}
                      </TableCell>
                      <TableCell className="text-xs">
                        {p.transporters.length ? p.transporters.join(", ") : "All"}
                      </TableCell>
                      <TableCell>
                        {!p.isActive ? (
                          <Badge variant="secondary">Off</Badge>
                        ) : !p.passwordHash ? (
                          <Badge variant="outline">No password yet</Badge>
                        ) : p.lockedUntil && p.lockedUntil > new Date() ? (
                          <Badge variant="destructive">Locked</Badge>
                        ) : p.mustChangePassword ? (
                          <Badge variant="outline">Must change password</Badge>
                        ) : (
                          <Badge className="border-0 bg-emerald-600/15 text-emerald-700">Active</Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-xs">{p.lastLoginAt ? formatIn(p.lastLoginAt, tz) : "Never"}</TableCell>
                      <TableCell>
                        {reach && (
                          <span className="flex items-center gap-1">
                            {/* The name opens the same form; a plain button so nobody has to guess. */}
                            <UserEditor
                              id={p.id}
                              options={options}
                              initial={initial}
                              staff={staff}
                              trigger={
                                <>
                                  <Pencil /> Edit rights
                                </>
                              }
                              triggerClassName={buttonVariants({ size: "sm", variant: "outline" })}
                            />
                            <UserRowActions id={p.id} active={p.isActive} fresh={!p.passwordHash} />
                          </span>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {tab === "requests" &&
        (requests.length ? (
          <Card className="py-0">
            <CardContent className="px-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    {["Asked", "Person", "Note", "Status", ""].map((h) => (
                      <TableHead key={h}>{h}</TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {requests.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="text-xs">{formatIn(r.createdAt, tz)}</TableCell>
                      <TableCell>
                        <div>{r.name}</div>
                        <div className="text-muted-foreground text-xs">{r.email}</div>
                      </TableCell>
                      <TableCell className="max-w-64 whitespace-normal">{r.note}</TableCell>
                      <TableCell>{r.status}</TableCell>
                      <TableCell>{r.status === "Pending" && <RequestActions id={r.id} />}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        ) : (
          <p className="text-muted-foreground rounded-lg border p-6 text-sm">No access requests.</p>
        ))}

      {tab === "hetu" && canAddFromHetu(user) && <FromHetu user={user} of={sp(params, "who") === "core9" ? "core9" : "client"} />}
      {tab === "log" && <SignInLog user={user} />}
    </div>
  );
}

type UserEditorPerms = NonNullable<Parameters<typeof UserEditor>[0]["initial"]["perms"]>;

/** Hetu's own user list, for the open client or for Core9's people. */
async function FromHetu({ user, of }: { user: Awaited<ReturnType<typeof requireUser>>; of: PeopleOf }) {
  const name = of === "core9" ? "Core9" : user.client.name;
  const found = await hetuPeopleService
    .suggestions(user, of)
    .catch((err) => (err instanceof AppError ? err.message : Promise.reject(err)));
  return (
    <div className="space-y-4">
      <LinkTabs
        tabs={[
          { key: "client", label: `${user.client.name} people` },
          { key: "core9", label: "Core9 people" },
        ]}
        current={of}
        hrefFor={(k) => urlWith(PATH, { tab: "hetu", who: k === "core9" ? k : "" })}
      />
      <p className="text-muted-foreground max-w-3xl text-sm">
        {of === "core9"
          ? "Everyone with a Core9 email in DriveSense. They see every client. Nobody is made an admin here: raise a person's rights on the People tab."
          : `Everyone who holds ${name}'s fleets in DriveSense. They see ${name} only, and only those fleets. Open another client at the top to do the next one.`}{" "}
        A new account has no password and gets no email: press Give password on the People tab when the person should start.
      </p>
      {typeof found === "string" ? (
        <p className="text-muted-foreground rounded-lg border p-6 text-sm">{found}</p>
      ) : (
        <>
          {/* A new list (another client, or after adding) starts with its own ticks. */}
          <HetuPeople key={`${of}:${user.client.id}`} of={of} name={name} list={found.list} />
          {found.noEmail > 0 && (
            <p className="text-muted-foreground text-xs">
              {found.noEmail} DriveSense logins, of all clients, have no email address and are left out: an account here needs one.
            </p>
          )}
        </>
      )}
    </div>
  );
}

async function SignInLog({ user }: { user: Awaited<ReturnType<typeof requireUser>> }) {
  const log = await usersService.loginLog(user);
  return (
    <Card className="py-0">
      <CardContent className="px-0">
        <Table>
          <TableHeader>
            <TableRow>
              {["When", "Username", "Result", "Note", "IP"].map((h) => (
                <TableHead key={h}>{h}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {log.map((l) => (
              <TableRow key={l.id}>
                <TableCell className="text-xs">{formatIn(l.at, user.client.timeZone)}</TableCell>
                <TableCell>{l.username}</TableCell>
                <TableCell>
                  {l.ok ? (
                    <Badge className="border-0 bg-emerald-600/15 text-emerald-700">Signed in</Badge>
                  ) : (
                    <Badge variant="destructive">Refused</Badge>
                  )}
                </TableCell>
                <TableCell className="text-muted-foreground text-xs">{l.note}</TableCell>
                <TableCell className="font-mono text-xs">{l.ip}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
