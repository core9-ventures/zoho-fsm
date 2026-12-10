/**
 * Shapes shared by every Excel import (server and the upload dialog): the check report that is shown before anything
 * is saved, and the answer after saving. No server imports here.
 */

export const EXCEL_MAX_ROWS = 5000;
export const EXCEL_MAX_BYTES = 5 * 1024 * 1024;
export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** A row that cannot be imported, with the spreadsheet row number (1 = the header). */
export type ImportRowIssue = { row: number; label: string; reason: string };

/** One value that differs between what is stored and what the file says. */
export type ImportChange = { field: string; old: string; new: string };

/** A record that already exists with other values: the office picks which version stays. */
export type ImportChoice = {
  /** Sent back in `update` when the office chooses "Use new". */
  key: string;
  row: number;
  label: string;
  /** "Customer", "Site", "Asset": what the record is. */
  what: string;
  changes: ImportChange[];
};

/** The report of a dry run: nothing has been saved yet. */
export type ImportReport = {
  total: number;
  /** What would be added, for the summary tiles, e.g. { label: "new customers", count: 4 }. */
  added: { label: string; count: number }[];
  unchangedCount: number;
  choices: ImportChoice[];
  invalid: ImportRowIssue[];
};

/** The answer after saving. */
export type ImportOutcome = {
  /** A sentence for the toast, e.g. "4 customers and 9 sites added, 1 updated." */
  message: string;
  invalid: ImportRowIssue[];
};
