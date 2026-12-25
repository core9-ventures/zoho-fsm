import { describe, expect, it } from "vitest";
import { accessOf, core9DomainsFor } from "@/lib/ds/client-access";

const domains = ["core9.test"];
const person = (role: "SUPER_ADMIN" | "MASTER_ADMIN" | "VIEWER", email: string) => ({
  email,
  role,
  perms: [],
  permsCustom: false,
  clients: [],
  fleets: [],
});

describe("who counts as Core9 staff", () => {
  it("a FieldServe Admin keeps full access whatever their email domain", () => {
    const email = "admin@other.test";
    const a = accessOf(person("SUPER_ADMIN", email), core9DomainsFor("ADMIN", email, domains), ["ul", "nestle"]);
    expect(a.role).toBe("SUPER_ADMIN");
    expect(a.core9).toBe(true);
    expect(a.clients).toEqual(["ul", "nestle"]);
  });

  it("a DriveSense admin outside Core9 still gets the Viewer access only", () => {
    const email = "someone@client.test";
    const a = accessOf(person("MASTER_ADMIN", email), core9DomainsFor("MASTER_ADMIN", email, domains), ["ul"]);
    expect(a.role).toBe("VIEWER");
    expect(a.core9).toBe(false);
    expect(a.clients).toEqual([]);
  });

  it("a customer login is never Core9, even with a Core9 email", () => {
    expect(core9DomainsFor("CUSTOMER", "x@core9.test", domains)).toEqual([]);
  });
});