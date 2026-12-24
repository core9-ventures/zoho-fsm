import "server-only";
import type { AppDb } from "./db";
import type { Layout } from "./nav";

/*
 * The two client settings the ds layout reads on every page (ds-job: modules/admin getLayout/getBrand, read through
 * modules/invoicing `settings.get`). Kept here, read-only, so the layout works before the admin module is ported;
 * the admin module may re-export these.
 */

export type Brand = { logoKey?: string; contentType?: string; updatedAt?: number };

async function setting<T>(db: AppDb, key: string, fallback: T): Promise<T> {
  const row = await db.customerSetting.findFirst({ where: { key } });
  return (row?.value as T) ?? fallback;
}

/** Admin › Layout: menu order, renamed items, hidden pages, embedded pages. */
export const getLayout = (db: AppDb) => setting<Layout>(db, "labels", {});
/** Admin › Brand: the client's logo. */
export const getBrand = (db: AppDb) => setting<Brand>(db, "brand", {});
