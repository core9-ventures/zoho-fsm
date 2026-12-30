import { describe, expect, it } from "vitest";
import { isOpenList } from "@/lib/open-list";

describe("the circled counter", () => {
  const on = (href: string, search: string) => isOpenList(href, "/ds/inventory", search);

  it("is the one whose list is open, also sorted, searched or scrolled further", () => {
    expect(on("/ds/inventory?stage=Available", "stage=Available")).toBe(true);
    expect(on("/ds/inventory?stage=Available", "sort=serial&dir=asc&stage=Available&page=3&search=6")).toBe(true);
    expect(on("/ds/inventory?stage=Available,Repaired", "stage=Available%2CRepaired")).toBe(true);
  });

  it("is never a wider or another list", () => {
    expect(on("/ds/inventory?stage=Available", "stage=Available%2CRepaired")).toBe(false);
    expect(on("/ds/inventory?tab=alerts", "tab=alerts&status=NEW")).toBe(false);
    expect(on("/ds/fleet?stage=Available", "stage=Available")).toBe(false);
    expect(on("/ds/inventory", "")).toBe(false);
  });
});
