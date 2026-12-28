import { describe, expect, it } from "vitest";
import { EstimateStatus, InvoiceStatus, WorkOrderStatus } from "@prisma/client";
import { explain, meaningOf, type ExplainKind } from "@/lib/explain";
import { ASSET_STATUSES, WARRANTY_STATES } from "@/modules/assets/assets.schema";
import { DEVICE_STATUSES } from "@/modules/devices/devices.schema";
import { ALL_TYPES, RAG_LABEL, REC_STATUS, STAGES } from "@/modules/ds/fleet/derive";
import { ND_TEST_STATUSES } from "@/modules/nd/nd.schema";

describe("status explanations", () => {
  it("has a meaning for every status a label can show", () => {
    const all: [ExplainKind, readonly string[]][] = [
      ["vehicle", ["Active", "Pending Installation", "Not in register", "Removed"]],
      ["service", Object.keys(RAG_LABEL)],
      ["device", STAGES],
      ["record", REC_STATUS],
      ["visit", ALL_TYPES],
      ["monitoring", ["WORKING", "SILENT", "OFFLINE", "NOT_FOUND", "WAITING", "OUT"]],
      ["fixedDevice", ["OK", "REDO", "REMOVAL", "NOT_FOUND", "WAITING"]],
      ["test", ND_TEST_STATUSES],
      ["job", Object.values(WorkOrderStatus)],
      ["stock", DEVICE_STATUSES],
      ["asset", ASSET_STATUSES],
      ["warranty", WARRANTY_STATES],
      ["estimate", Object.values(EstimateStatus)],
      ["invoice", Object.values(InvoiceStatus)],
    ];
    const missing = all.flatMap(([kind, keys]) => keys.filter((k) => !meaningOf(kind, k)).map((k) => `${kind}: ${k}`));
    expect(missing).toEqual([]);
  });

  it("adds this item's own facts, and stays quiet when it knows nothing", () => {
    expect(explain("service", "r", "Due by 31 Dec 2026.")["data-explain"]).toMatch(/last quarter.*Due by 31 Dec 2026\.$/);
    expect(explain(undefined, "Active")).toEqual({});
    expect(explain("vehicle", "Unknown")).toEqual({});
  });
});
