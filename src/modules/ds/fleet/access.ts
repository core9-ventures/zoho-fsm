/**
 * Who may see what (Field Serve Module, "Client access").
 *
 * - UL's portal counts only UL's fleet: vehicles of other customers (Wall's, Magnum) are kept out of every number,
 *   list and report, together with their records, cases and devices.
 * - The UL viewer is a customer: Core9's own stock and repair list are not theirs to see. A Core9 device fitted to a UL
 *   vehicle stays visible, because it is working on their vehicle.
 */

/** Transporter names that belong to another customer, per ds-job client id (ClientRef.key). */
export const OTHER_CUSTOMERS: Record<string, RegExp> = {
  ul: /\b(magnum|wall'?s?)\b/i,
};

export const isOtherCustomer = (clientId: string, transporter: string | null | undefined) =>
  !!transporter && !!OTHER_CUSTOMERS[clientId]?.test(transporter);

export const isCore9Owned = (ownership: string | null | undefined) => /core9/i.test(ownership ?? "");

/** Core9 stock, or a Core9 device on its way to repair: hidden from a customer (anyone not Core9 staff). */
export const hiddenFromViewer = (d: { ownership?: string | null; stage?: string | null }) =>
  isCore9Owned(d.ownership) && d.stage !== "Installed";
