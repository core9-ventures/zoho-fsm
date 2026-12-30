import { describe, expect, it } from "vitest";
import { pageOf } from "@/components/ds/domain/list-tools";
import { MOST_ROWS, pagedQuerySchema, soFar, toSkipTake } from "@/lib/pagination";

describe("lists that grow while scrolling", () => {
  it("asks the database for every page up to the open one", () => {
    expect(toSkipTake(soFar(pagedQuerySchema.parse({})))).toEqual({ skip: 0, take: 20 });
    expect(toSkipTake(soFar(pagedQuerySchema.parse({ page: "3" })))).toEqual({ skip: 0, take: 60 });
    expect(soFar(pagedQuerySchema.parse({ page: "99999", search: "x" }))).toMatchObject({ pageSize: MOST_ROWS, search: "x" });
  });

  it("keeps the first rows when more are loaded", () => {
    const rows = Array.from({ length: 120 }, (_, i) => i);
    expect(pageOf(rows, {}).items).toEqual(rows.slice(0, 50));
    expect(pageOf(rows, { page: "2" }).items).toEqual(rows.slice(0, 100));
    expect(pageOf(rows, { page: "9" }).items).toEqual(rows);
  });
});
