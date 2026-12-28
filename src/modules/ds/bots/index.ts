/** Public API of the bots on the screens. The daily job imports ./inventory.rules only (no page code). */
export { canUseInventoryBot, inventoryBot, LONG_REPAIR_DAYS } from "./inventory.service";
export type { PlanRow } from "./inventory.rules";
