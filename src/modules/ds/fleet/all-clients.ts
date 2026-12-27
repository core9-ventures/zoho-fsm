/**
 * Vehicle, visit and case codes are unique inside a client only. On "All clients" the rows of several clients are read
 * together, so a code that stands in two of them gets its client's key added ("ABC-123~mg") on the row and on
 * everything that points to it. Codes used once stay as they are, so their links keep working. Pure.
 */
type Row = { customerId: string | null };
type Rows<V, R, T, D> = { vehicles: V[]; records: R[]; tickets: T[]; devices: D[] };

export function apart<
  V extends Row & { code: string },
  R extends Row & { code: string; vid: string | null },
  T extends Row & { code: string; vid: string | null; parent: string | null },
  D extends Row & { vid: string | null },
>(rows: Rows<V, R, T, D>, keyOf: (customerId: string) => string): Rows<V, R, T, D> {
  const shared = (list: (Row & { code: string })[]) => {
    const owner = new Map<string, string | null>();
    const twice = new Set<string>();
    for (const r of list) {
      if (owner.has(r.code) && owner.get(r.code) !== r.customerId) twice.add(r.code);
      owner.set(r.code, r.customerId);
    }
    return <C extends string | null>(row: Row, code: C) =>
      (code && twice.has(code) ? `${code}~${keyOf(row.customerId ?? "")}` : code) as C;
  };
  const vehicle = shared(rows.vehicles);
  const record = shared(rows.records);
  const ticket = shared(rows.tickets);
  return {
    vehicles: rows.vehicles.map((v) => ({ ...v, code: vehicle(v, v.code) })),
    records: rows.records.map((r) => ({ ...r, code: record(r, r.code), vid: vehicle(r, r.vid) })),
    tickets: rows.tickets.map((t) => ({ ...t, code: ticket(t, t.code), vid: vehicle(t, t.vid), parent: ticket(t, t.parent) })),
    devices: rows.devices.map((d) => ({ ...d, vid: vehicle(d, d.vid) })),
  };
}
