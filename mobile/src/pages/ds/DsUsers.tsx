import { useState } from "react";
import { Copy, KeyRound, Power } from "lucide-react";
import { useParams } from "react-router-dom";
import { ApiError, dsApi, type DsPerson } from "../../api";
import { ListScreen } from "../../components/ListScreen";
import { useAsync } from "../../data/useAsync";
import { Badge, Button, LoadError, Modal, Spinner } from "../../ui/kit";
import { useToast } from "../../ui/toast";
import { KV, PageHeader, Row, Section } from "../../ui/parts";
import { DsBar, useDs } from "./dsShared";

/** Users: the people of the DriveSense Users page (switching access and new passwords here; rights on the website). */
export function DsUsers() {
  const { version } = useDs();
  return (
    <ListScreen<DsPerson>
      title="Users"
      subtitle={(n) => `${n} people`}
      top={<DsBar />}
      searchPlaceholder="Name, email or role"
      filters={[
        {
          key: "active",
          label: "Access",
          options: [
            { value: "", label: "Everyone" },
            { value: "0", label: "Switched off" },
          ],
        },
      ]}
      fetchPage={(q) => dsApi.users(q)}
      itemKey={(p) => p.id}
      empty="No people match."
      version={version}
      renderItem={(p) => (
        <Row to={`/ds/users/${p.id}`}>
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-medium">{p.name}</p>
            <Badge tone={p.active ? "green" : "red"}>{p.active ? "Active" : "Switched off"}</Badge>
            {p.mustChangePassword && <Badge tone="amber">Must change password</Badge>}
          </div>
          <p className="text-muted-foreground text-sm">
            {p.role}
            {p.roleTitle ? ` · ${p.roleTitle}` : ""} · {p.clients.join(", ")}
          </p>
          <p className="text-muted-foreground text-xs">{p.lastLogin ? `Last sign-in ${p.lastLogin}` : "Never signed in"}</p>
        </Row>
      )}
    />
  );
}

export function DsUser() {
  const { id = "" } = useParams();
  const toast = useToast();
  const { data: loaded, error, loading, reload } = useAsync(() => dsApi.person(id), [id]);
  const [p, setP] = useState<DsPerson | null>(null);
  const [ask, setAsk] = useState<"" | "off" | "on" | "password">("");
  const [busy, setBusy] = useState(false);
  const [secret, setSecret] = useState<{ email: string; password: string } | null>(null);
  const person = p ?? loaded;
  if (!person) return loading ? <Spinner /> : error ? <LoadError error={error} onRetry={() => void reload()} /> : null;

  const run = async () => {
    setBusy(true);
    try {
      if (ask === "password") setSecret(await dsApi.resetPassword(person.id));
      else {
        setP(await dsApi.setActive(person.id, ask === "on"));
        toast.success(ask === "on" ? "Access switched on." : "Access switched off.");
      }
      setAsk("");
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader title={person.name} subtitle={person.email} back={{ to: "/ds/users", label: "Users" }} />
      <div className="flex flex-wrap gap-2">
        <Badge tone={person.active ? "green" : "red"}>{person.active ? "Active" : "Switched off"}</Badge>
        {person.mustChangePassword && <Badge tone="amber">Must change password</Badge>}
      </div>
      <Section>
        <KV
          rows={[
            ["Role", person.roleTitle ? `${person.role} · ${person.roleTitle}` : person.role],
            ["Rights", person.perms.join(", ") || "View only"],
            ["Clients", person.clients.join(", ")],
            ["Fleets", person.fleets.length ? person.fleets.join(", ") : "All"],
            ["Transporters", person.transporters.length ? person.transporters.join(", ") : "All"],
            ["Last sign-in", person.lastLogin ?? "Never"],
          ]}
        />
      </Section>
      {person.manageable ? (
        <div className="grid gap-2">
          <Button variant={person.active ? "danger" : "primary"} onClick={() => setAsk(person.active ? "off" : "on")}>
            <Power className="size-4" /> {person.active ? "Switch access off" : "Switch access on"}
          </Button>
          <Button variant="outline" onClick={() => setAsk("password")}>
            <KeyRound className="size-4" /> New temporary password
          </Button>
          <p className="text-muted-foreground text-xs">Role, rights, clients and fleets are changed on the website (Users › Edit).</p>
        </div>
      ) : (
        <p className="text-muted-foreground text-sm">Only someone with more access can change this person.</p>
      )}

      <Modal
        open={!!ask}
        title={ask === "password" ? "Make a new temporary password?" : ask === "off" ? "Switch access off?" : "Switch access on?"}
        description={
          ask === "password"
            ? `${person.name}'s current password stops working. They choose a new one when they next sign in.`
            : ask === "off"
              ? `${person.name} is signed out and can't sign in until access is switched on again.`
              : `${person.name} can sign in again.`
        }
        onClose={() => setAsk("")}
        footer={
          <>
            <Button variant={ask === "off" ? "danger" : "primary"} busy={busy} onClick={() => void run()}>
              {ask === "password" ? "Make password" : ask === "off" ? "Switch off" : "Switch on"}
            </Button>
            <Button variant="outline" onClick={() => setAsk("")}>
              Cancel
            </Button>
          </>
        }
      />
      <Modal
        open={!!secret}
        title="Temporary password"
        description="Shown only once. Give it to them in person or by phone."
        onClose={() => setSecret(null)}
        footer={
          <Button variant="outline" onClick={() => setSecret(null)}>
            Done
          </Button>
        }
      >
        {secret && (
          <div className="space-y-2">
            <p className="text-sm">{secret.email}</p>
            <button
              type="button"
              onClick={() => void navigator.clipboard?.writeText(secret.password).then(() => toast.success("Copied."))}
              className="bg-muted flex w-full items-center justify-between rounded-md px-3 py-2 font-mono text-base"
            >
              {secret.password} <Copy className="size-4" />
            </button>
          </div>
        )}
      </Modal>
    </div>
  );
}
