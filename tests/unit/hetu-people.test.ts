import { describe, expect, it } from "vitest";
import { accessFor, isRoleTitle } from "@/lib/ds/role-titles";
import {
  clientPeople, core9People, core9Title, HETU_USER_GROUPS_SQL, HETU_USERS_SQL, hetuPeople, type HetuUserRow,
} from "@/modules/ds/users/hetu-people";
import { assertReadOnly } from "@/modules/ds/integrations/hetu-sql";

const now = new Date("2026-12-28T08:00:00Z");
const row = (UserId: number, Email: string | null, more: Partial<HetuUserRow> = {}): HetuUserRow => ({
  UserId, Email, UserName: `user${UserId}`, FirstName: "Person", LastName: String(UserId), RoleName: "Client_UL Pak", LastLogin: "2026-12-20", ...more,
});
const clients = [
  { key: "ul", name: "Unilever Pakistan", fleets: ["P BSL LH", "S BSL KHI", "PC HO"] },
  { key: "mg", name: "Magnum (Wall's) Pakistan", fleets: ["TSD Primary"] },
  { key: "al", name: "Allied Logistics", fleets: ["Allied Karachi"] },
];
const read = (users: HetuUserRow[], groups: [number, string][]) =>
  hetuPeople([{ account: "ul", users, groups: groups.map(([UserId, Name]) => ({ UserId, Name })) }]);
const of = (key: string, people: ReturnType<typeof read>["people"], existing: Parameters<typeof clientPeople>[4] = []) =>
  clientPeople(people, key, clients, ["core9.test"], existing, now);

describe("people from DriveSense (Hetu)", () => {
  it("only reads, and never the password column", () => {
    for (const q of [HETU_USERS_SQL, HETU_USER_GROUPS_SQL]) {
      expect(() => assertReadOnly(q)).not.toThrow();
      expect(q).not.toMatch(/password|\*/i);
    }
  });

  it("makes one person per email, cleans it, and counts logins without one", () => {
    const r = read(
      [row(1, " A@Trans.test, "), row(2, "a@trans.test", { RoleName: "Read Only", LastLogin: "2026-12-25" }), row(3, null), row(4, null, { UserName: "b@trans.test" })],
      [[1, "P_BSL_LH"], [2, "S_BSL_KHI"]],
    );
    expect(r.people.map((p) => p.email)).toEqual(["a@trans.test", "b@trans.test"]);
    expect(r.people[0]).toMatchObject({ role: "Read Only", lastLogin: "2026-12-25" });
    expect(r.people[0].groups).toHaveLength(2);
    expect(r.noEmail).toBe(1);
  });

  it("one address on many logins is not one person: each is listed and needs an own email", () => {
    const { people } = read([1, 2, 3, 4].map((n) => row(n, "all@core9.test", { FirstName: `Name${n}` })), []);
    const list = core9People(people, ["core9.test"], [], now);
    expect(list).toHaveLength(4);
    expect(new Set(list.map((p) => p.id)).size).toBe(4);
    expect(list.every((p) => p.email === "" && !p.tick)).toBe(true);
  });

  it("gives a client's person that client's fleets only, each client on its own", () => {
    const { people } = read([row(1, "a@trans.test")], [[1, "P_BSL_LH"], [1, "Allied_Karachi"], [1, "Removed_Devices_Unilever"], [1, "P_Unknown"]]);
    expect(of("ul", people)).toMatchObject([{ fleets: ["ul:P BSL LH"], state: "new", tick: true, roleTitle: "Client_Viewer" }]);
    expect(of("al", people)[0].fleets).toEqual(["al:Allied Karachi"]);
    expect(of("mg", people)).toEqual([]);
  });

  it("leaves unticked: another client's email, a long unused login, and someone without fleets", () => {
    const { people } = read(
      [row(1, "x@magnumice.test"), row(2, "y@trans.test", { LastLogin: "2026-06-01" }), row(3, "z@unilever.test")],
      [[1, "PC_HO"], [2, "PC_HO"]],
    );
    expect(of("ul", people).map((p) => [p.tick, p.why])).toEqual([
      [false, "Email of Magnum (Wall's) Pakistan"],
      [false, "Not signed in to DriveSense for 90 days"],
      [false, "No fleet of this client found in DriveSense"],
    ]);
    expect(of("mg", people)).toMatchObject([{ email: "x@magnumice.test", fleets: [], tick: false }]);
  });

  it("knows who is already here, and who only needs this client", () => {
    const { people } = read([row(1, "a@trans.test")], [[1, "P_BSL_LH"]]);
    expect(of("ul", people, [{ email: "a@trans.test", clients: ["ul"], fleets: ["ul:P BSL LH"] }])[0]).toMatchObject({ state: "have", tick: false });
    expect(of("ul", people, [{ email: "a@trans.test", clients: ["al"], fleets: [] }])[0]).toMatchObject({ state: "add", tick: true });
  });

  it("keeps Core9's people out of the clients and makes none of them an admin", () => {
    const { people } = read([row(1, "s@core9.test", { RoleName: "Core9_Admin" }), row(2, "a@trans.test")], [[1, "P_BSL_LH"], [2, "P_BSL_LH"]]);
    expect(of("ul", people).map((p) => p.email)).toEqual(["a@trans.test"]);
    expect(core9People(people, ["core9.test"], [], now)).toMatchObject([{ email: "s@core9.test", roleTitle: null, tick: true }]);
    for (const role of ["Core9_Admin", "Admin_Support_UL", "Safety_UL Pak", "Dev Team", "Operations", "AI_Models", "Marketing"]) {
      const title = core9Title(role);
      if (!title) continue;
      expect(isRoleTitle(title)).toBe(true);
      expect(accessFor(title)).toEqual({ role: "STANDARD_USER", perms: ["create", "pics"] });
    }
  });
});
