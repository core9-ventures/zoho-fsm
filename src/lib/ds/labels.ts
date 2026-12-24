/**
 * Plain words for staff. Only what is shown changes: the stored values and every rule keep their technical names
 * ("Redo Service", "Allocated", "Not in register"), so imports, filters and links keep working.
 */
const PLAIN: Record<string, string> = {
  "Redo Service": "Extra visit (same quarter)",
  Redo: "Extra visit",
  Allocated: "Booked for a vehicle",
  "Not in register": "Missing from the device list",
  "Not in device register": "Missing from the device list",
  "Lifecycle stage": "Where is it",
};

export const plain = (s: string): string => PLAIN[s] ?? s;
