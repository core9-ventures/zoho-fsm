/** The Installations list (and its Excel export) can be narrowed to one city. */
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import type { CurrentUser } from "@/lib/auth";
import { installationListQuerySchema } from "@/modules/installations/installations.schema";
import { installationListWhere } from "@/modules/installations/installations.service";

const office = { id: "u1", role: "ADMIN", companyId: "c1" } as CurrentUser;

describe("city filter", () => {
  it("filters on the city, ignoring capitals", () => {
    const q = installationListQuerySchema.parse({ city: "Lahore" });
    expect(installationListWhere(office, q)).toMatchObject({ city: { equals: "Lahore", mode: "insensitive" } });
  });

  it("no city means every city", () => {
    const q = installationListQuerySchema.parse({ city: "" });
    expect(installationListWhere(office, q)).not.toHaveProperty("city");
  });
});
