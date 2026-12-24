/** Public API of the delivery notes module (Core9 admins only). */
export {
  billingPack,
  challanPdf,
  loadNotes,
  loadStamps,
  packFor,
  resolveRecord,
  setBilled,
  setLink,
  uploadChallan,
  uploadNotes,
} from "./dnotes.service";
export * from "./dnotes.rules";
