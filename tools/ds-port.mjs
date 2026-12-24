#!/usr/bin/env node
/**
 * ds-port: copies ds-job (DriveSense service portal) source files into FSM and applies the mechanical rewrites of the
 * merge. Read src/lib/ds/PORTING.md first.
 *
 *   node tools/ds-port.mjs <ds-job path> <fsm path> [<ds-job path> <fsm path> ...]   copy file or folder, then rewrite
 *   node tools/ds-port.mjs --module fleet            src/modules/fleet            -> src/modules/ds/fleet
 *   node tools/ds-port.mjs --page fleet              src/app/(dashboard)/fleet    -> src/app/(dashboard)/ds/fleet
 *   node tools/ds-port.mjs --print records           src/app/(print)/records      -> src/app/(ds-print)/ds/records
 *   node tools/ds-port.mjs --api billing             src/app/api/v1/billing       -> src/app/api/v1/ds/billing
 *   node tools/ds-port.mjs --component domain/vehicle-form.tsx  src/components/<x> -> src/components/ds/<x>
 *   node tools/ds-port.mjs --rewrite <fsm path> ...  rewrite files already in FSM, in place (no copy)
 *
 * Options:
 *   --force   overwrite FSM files that already exist (default: an existing file is skipped, so hand fixes survive)
 *   --dry     show what would change, write nothing
 *   --from <dir>  ds-job repo root (default: $DSJOB_ROOT or the usual OneDrive checkout)
 *
 * ds-job paths are relative to the ds-job repo root (or absolute); FSM paths are relative to the FSM root. Every
 * rewrite is idempotent: running it again on a ported file changes nothing. Each file's changes are printed.
 * A line with the comment `ds-port: keep` (or the line below such a comment) is never rewritten: use it for imports
 * of FSM's own code ("@/lib/auth") in ported files.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const FSM_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_DS_ROOT =
  process.env.DSJOB_ROOT ||
  "C:/Users/Kazim Raza/OneDrive - CORE9 VENTURES (PRIVATE) LIMITED/Documents/GitHub/ds_UL-portal";

// ---------------------------------------------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------------------------------------------

/** ds-job components that are byte-for-byte FSM's: keep pointing at FSM's copy. */
const SHARED_COMPONENTS = /^@\/components\/(ui|data-table|forms)\/|^@\/components\/(coming-soon|confirm-dialog)$/;

/** First URL segments of ds-job pages: a path starting with one of these gets the /ds prefix. */
const DS_PAGES = new Set([
  "dashboard",
  "field",
  "visit",
  "fleet",
  "devices",
  "inventory",
  "installation",
  "service",
  "invoicing",
  "reports",
  "activity",
  "users",
  "admin",
  "records",
  "embed",
  "help",
]);

/** ds-job API routes that FSM does not have: /api/v1/<x> -> /api/v1/ds/<x>. */
const DS_API = new Set([
  "billing",
  "boards",
  "exports",
  "imports",
  "reports",
  "records",
  "search",
  "stream",
  "assistant",
  "admin",
  "access-requests",
  "brand",
]);

/** Prisma delegate methods: `<x>.record.<method>` is a model call. */
const PRISMA_METHODS = new Set([
  "findUnique",
  "findUniqueOrThrow",
  "findFirst",
  "findFirstOrThrow",
  "findMany",
  "create",
  "createMany",
  "createManyAndReturn",
  "update",
  "updateMany",
  "updateManyAndReturn",
  "upsert",
  "delete",
  "deleteMany",
  "count",
  "aggregate",
  "groupBy",
  "fields",
]);
const DELEGATES = { record: "serviceRecord", client: "customer", clientSetting: "customerSetting" };
/** Model types from @prisma/client, and the Prisma.<Model>WhereInput style namespace types. */
const MODEL_TYPES = { Record: "ServiceRecord", Client: "Customer", ClientSetting: "CustomerSetting" };

/** Calls whose first argument is a page path. */
const NAV_CALLS = new Set(["redirect", "permanentRedirect", "revalidatePath", "push", "replace", "prefetch"]);

function rewriteSpecifier(spec) {
  if (spec.startsWith("@/lib/") && !spec.startsWith("@/lib/ds/")) return "@/lib/ds/" + spec.slice(6);
  if (spec.startsWith("@/components/") && !spec.startsWith("@/components/ds/") && !SHARED_COMPONENTS.test(spec))
    return "@/components/ds/" + spec.slice(13);
  if (spec.startsWith("@/modules/") && !spec.startsWith("@/modules/ds/")) return "@/modules/ds/" + spec.slice(10);
  if (spec.startsWith("@/app/(dashboard)/")) return "@/app/(dashboard)/ds/" + spec.slice(18);
  if (spec.startsWith("@/app/(print)/")) return "@/app/(ds-print)/ds/" + spec.slice(14);
  if (spec.startsWith("@/app/api/v1/") && !spec.startsWith("@/app/api/v1/ds/")) {
    const seg = spec.slice(13).split("/")[0];
    if (DS_API.has(seg)) return "@/app/api/v1/ds/" + spec.slice(13);
  }
  if (spec.startsWith("@/types/") && !spec.startsWith("@/types/ds/")) return "@/types/ds/" + spec.slice(8);
  return spec;
}

/** A URL-ish string: "/fleet/x" -> "/ds/fleet/x", "/api/v1/billing" -> "/api/v1/ds/billing". */
function rewritePath(text, { exactRoot = false } = {}) {
  if (!text.startsWith("/")) return text;
  if (exactRoot && text === "/") return "/ds";
  const api = /^\/api\/v1\/([a-z-]+)(?=$|[/?#])/.exec(text);
  if (api) return DS_API.has(api[1]) ? `/api/v1/ds/${text.slice(8)}` : text;
  const seg = /^\/([a-z-]+)(?=$|[/?#])/.exec(text);
  if (seg && DS_PAGES.has(seg[1])) return "/ds" + text;
  return text;
}

// ---------------------------------------------------------------------------------------------------------------
// Rewriter (TypeScript AST: edits are exact, never inside comments)
// ---------------------------------------------------------------------------------------------------------------

function rewriteSource(fileName, text) {
  const kind = fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : fileName.endsWith(".ts") ? ts.ScriptKind.TS : null;
  if (!kind) return { text, notes: [] };
  const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, kind);
  const edits = [];
  const notes = [];
  const inShim = /[\\/]src[\\/]lib[\\/]ds[\\/]/.test(fileName);
  const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;
  const lines = text.split("\n");
  /** A line marked `ds-port: keep` (on it or the line above) is FSM code on purpose: never rewritten. */
  const keepLine = (pos) => {
    const l = lineOf(pos) - 1;
    return /ds-port: keep/.test(lines[l] ?? "") || /ds-port: keep/.test(lines[l - 1] ?? "");
  };
  const edit = (node, replacement, why, start = node.getStart(sf), end = node.getEnd()) => {
    if (text.slice(start, end) === replacement || keepLine(start)) return;
    edits.push({ start, end, replacement });
    notes.push(`L${lineOf(start)} ${why}: ${text.slice(start, end).replace(/\s+/g, " ").slice(0, 70)} -> ${replacement.replace(/\s+/g, " ").slice(0, 70)}`);
  };
  const quote = (node) => text[node.getStart(sf)];

  const isModuleSpecifier = (node) => {
    const p = node.parent;
    if (!p) return false;
    if ((ts.isImportDeclaration(p) || ts.isExportDeclaration(p)) && p.moduleSpecifier === node) return true;
    if (ts.isExternalModuleReference(p)) return true;
    if (ts.isCallExpression(p) && p.arguments[0] === node) {
      const e = p.expression;
      if (e.kind === ts.SyntaxKind.ImportKeyword) return true;
      if (ts.isIdentifier(e) && e.text === "require") return true;
      if (ts.isPropertyAccessExpression(e) && ["mock", "doMock", "importActual"].includes(e.name.text)) return true;
    }
    if (ts.isImportTypeNode?.(p.parent)) return true;
    return false;
  };

  const prismaImport = (node) =>
    ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && node.moduleSpecifier.text === "@prisma/client";

  /** Is this string a page path in a navigation spot (href, redirect, router.push…)? */
  const navContext = (node) => {
    let p = node.parent;
    while (p && (ts.isParenthesizedExpression(p) || ts.isConditionalExpression(p) || ts.isBinaryExpression(p))) p = p.parent;
    if (!p) return false;
    if (ts.isJsxAttribute(p) || ts.isJsxExpression(p)) {
      const attr = ts.isJsxAttribute(p) ? p : p.parent;
      return ts.isJsxAttribute(attr) && ["href", "action", "formAction"].includes(attr.name.getText(sf));
    }
    if (ts.isPropertyAssignment(p)) return ["href", "pathname"].includes(p.name.getText(sf));
    if (ts.isCallExpression(p)) {
      const e = p.expression;
      const name = ts.isIdentifier(e) ? e.text : ts.isPropertyAccessExpression(e) ? e.name.text : "";
      return NAV_CALLS.has(name);
    }
    return false;
  };

  function visit(node) {
    // 1. Import paths.
    if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && isModuleSpecifier(node)) {
      // src/lib/ds is the shim layer: its @/lib/<x> imports are FSM's own on purpose (ported ds-job lib files import
      // each other with ./relative paths).
      const next = inShim && node.text.startsWith("@/lib/") ? node.text : rewriteSpecifier(node.text);
      if (next !== node.text) edit(node, quote(node) + next + quote(node), "import");
      return;
    }

    // 2. Model types from @prisma/client: import { Record } -> import { ServiceRecord as Record }.
    if (prismaImport(node) && node.importClause?.namedBindings && ts.isNamedImports(node.importClause.namedBindings)) {
      for (const el of node.importClause.namedBindings.elements) {
        const imported = (el.propertyName ?? el.name).text;
        if (MODEL_TYPES[imported]) {
          const local = el.name.text;
          edit(el, `${el.isTypeOnly ? "type " : ""}${MODEL_TYPES[imported]} as ${local}`, "prisma type");
        }
      }
      return;
    }

    // 3. Prisma.RecordWhereInput -> Prisma.ServiceRecordWhereInput (also Client*, ClientSetting*).
    if (ts.isQualifiedName(node) && ts.isIdentifier(node.left) && node.left.text === "Prisma") {
      const m = /^(ClientSetting|Client|Record)(?=[A-Z])/.exec(node.right.text);
      if (m) edit(node.right, MODEL_TYPES[m[1]] + node.right.text.slice(m[1].length), "prisma type");
    }

    // 4. db.record.findMany -> db.serviceRecord.findMany (client, clientSetting likewise).
    if (
      ts.isPropertyAccessExpression(node) &&
      DELEGATES[node.name.text] &&
      ts.isPropertyAccessExpression(node.parent) &&
      node.parent.expression === node &&
      PRISMA_METHODS.has(node.parent.name.text)
    ) {
      edit(node.name, DELEGATES[node.name.text], "model");
    }

    // 5. clientId as a property name -> customerId (variables keep their names).
    if (ts.isPropertyAccessExpression(node) && node.name.text === "clientId") edit(node.name, "customerId", "field");
    if ((ts.isPropertyAssignment(node) || ts.isPropertySignature(node) || ts.isPropertyDeclaration(node)) && node.name) {
      if (ts.isIdentifier(node.name) && node.name.text === "clientId") edit(node.name, "customerId", "field");
      if (ts.isStringLiteral(node.name) && node.name.text === "clientId") edit(node.name, `${quote(node.name)}customerId${quote(node.name)}`, "field");
    }
    if (ts.isJsxAttribute(node) && ts.isIdentifier(node.name) && node.name.text === "clientId")
      edit(node.name, "customerId", "field");
    if (ts.isShorthandPropertyAssignment(node) && node.name.text === "clientId")
      edit(node, "customerId: clientId", "field");
    if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
      const prop = node.propertyName ?? node.name;
      if (ts.isIdentifier(prop) && prop.text === "clientId") {
        if (node.propertyName) edit(node.propertyName, "customerId", "field");
        else edit(node.name, "customerId: clientId", "field", node.name.getStart(sf), node.name.getEnd());
      }
    }
    if (
      (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) &&
      node.text === "clientId" &&
      !(node.parent && (ts.isPropertyAssignment(node.parent) || ts.isPropertySignature(node.parent)) && node.parent.name === node)
    ) {
      edit(node, `${quote(node)}customerId${quote(node)}`, "field");
    }

    // 6. Page and API paths.
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      const t = node.text;
      if (t.startsWith("/")) {
        const next = rewritePath(t, { exactRoot: navContext(node) });
        if (next !== t) edit(node, quote(node) + next + quote(node), "path");
      }
    } else if (ts.isTemplateExpression(node)) {
      const head = node.head.rawText ?? node.head.text;
      if (head.startsWith("/")) {
        // `/fleet/${id}` -> `/ds/fleet/${id}`; `/${x}` alone is left for a person to judge.
        const next = rewritePath(head);
        if (next !== head) {
          const start = node.head.getStart(sf) + 1; // after the backtick; head.text is the raw text for plain paths
          edit(node.head, next, "path", start, start + head.length);
        }
      }
    }

    ts.forEachChild(node, visit);
  }
  visit(sf);

  // Overlapping edits (e.g. shorthand inside a rewritten parent) keep the outermost, first one.
  edits.sort((a, b) => a.start - b.start || b.end - a.end);
  const chosen = [];
  for (const e of edits) if (!chosen.length || e.start >= chosen[chosen.length - 1].end) chosen.push(e);
  let out = text;
  for (const e of chosen.reverse()) out = out.slice(0, e.start) + e.replacement + out.slice(e.end);
  return { text: out, notes };
}

/** Plain-text rewrites for non-TS files (CSS, MD, JSON): import paths only. */
function rewriteOther(text) {
  return text.replace(/@\/(lib|components|modules)\/[\w./-]+/g, (m) => rewriteSpecifier(m));
}

// ---------------------------------------------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------------------------------------------

const args = process.argv.slice(2);
const opts = { force: false, dry: false, from: DEFAULT_DS_ROOT };
const pairs = [];
const inPlace = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  const next = () => {
    const v = args[++i];
    if (v === undefined) throw new Error(`${a} needs a value`);
    return v;
  };
  if (a === "--force") opts.force = true;
  else if (a === "--dry") opts.dry = true;
  else if (a === "--from") opts.from = next();
  else if (a === "--module") { const m = next(); pairs.push([`src/modules/${m}`, `src/modules/ds/${m}`]); }
  else if (a === "--page") { const p = next(); pairs.push([`src/app/(dashboard)/${p}`, `src/app/(dashboard)/ds/${p}`]); }
  else if (a === "--print") { const p = next(); pairs.push([`src/app/(print)/${p}`, `src/app/(ds-print)/ds/${p}`]); }
  else if (a === "--api") { const p = next(); pairs.push([`src/app/api/v1/${p}`, `src/app/api/v1/ds/${p}`]); }
  else if (a === "--component") { const c = next(); pairs.push([`src/components/${c}`, `src/components/ds/${c}`]); }
  else if (a === "--lib") { const l = next(); pairs.push([`src/lib/${l}`, `src/lib/ds/${l}`]); }
  else if (a === "--rewrite") { while (args[i + 1] && !args[i + 1].startsWith("--")) inPlace.push(args[++i]); }
  else if (a === "--help" || a === "-h") { console.log(fs.readFileSync(fileURLToPath(import.meta.url), "utf8").split("*/")[0]); process.exit(0); }
  else { const b = args[++i]; if (!b) throw new Error(`"${a}" needs an FSM target path`); pairs.push([a, b]); }
}
if (!pairs.length && !inPlace.length) {
  console.error("Nothing to do. Run with --help.");
  process.exit(1);
}

const walk = (p) =>
  fs.statSync(p).isDirectory() ? fs.readdirSync(p).flatMap((n) => walk(path.join(p, n))) : [p];
const rel = (p) => path.relative(FSM_ROOT, p).split(path.sep).join("/");
const stats = { copied: 0, skipped: 0, rewritten: 0, unchanged: 0 };

function processFile(srcFile, dstFile, copying) {
  if (copying && fs.existsSync(dstFile) && !opts.force) {
    console.log(`skip   ${rel(dstFile)} (exists; --force to overwrite)`);
    stats.skipped++;
    return;
  }
  const raw = fs.readFileSync(srcFile);
  const isText = /\.(tsx?|mjs|js|css|md|json)$/.test(srcFile);
  let out = raw;
  let notes = [];
  if (isText) {
    const text = raw.toString("utf8").replace(/\r\n/g, "\n"); // FSM files use LF
    const r = /\.tsx?$/.test(srcFile) ? rewriteSource(dstFile, text) : { text: rewriteOther(text), notes: [] };
    out = r.text;
    notes = r.notes;
  }
  const changed = copying || notes.length > 0;
  if (!opts.dry && changed) {
    fs.mkdirSync(path.dirname(dstFile), { recursive: true });
    fs.writeFileSync(dstFile, out);
  }
  console.log(`${copying ? "copy  " : notes.length ? "fix   " : "same  "} ${rel(dstFile)}${notes.length ? ` (${notes.length} changes)` : ""}`);
  for (const n of notes) console.log(`         ${n}`);
  if (copying) stats.copied++;
  if (notes.length) stats.rewritten++;
  else if (!copying) stats.unchanged++;
}

for (const [src, dst] of pairs) {
  const srcAbs = path.isAbsolute(src) ? src : path.join(opts.from, src);
  const dstAbs = path.isAbsolute(dst) ? dst : path.join(FSM_ROOT, dst);
  if (!fs.existsSync(srcAbs)) {
    console.error(`missing ${srcAbs}`);
    process.exitCode = 1;
    continue;
  }
  if (!path.resolve(dstAbs).startsWith(FSM_ROOT)) throw new Error(`target outside FSM: ${dstAbs}`);
  if (fs.statSync(srcAbs).isDirectory())
    for (const f of walk(srcAbs)) processFile(f, path.join(dstAbs, path.relative(srcAbs, f)), true);
  else processFile(srcAbs, dstAbs, true);
}
for (const p of inPlace) {
  const abs = path.isAbsolute(p) ? p : path.join(FSM_ROOT, p);
  for (const f of walk(abs)) if (/\.(tsx?|css|md)$/.test(f)) processFile(f, f, false);
}
console.log(
  `\n${opts.dry ? "[dry run] " : ""}copied ${stats.copied}, rewritten ${stats.rewritten}, skipped ${stats.skipped}, unchanged ${stats.unchanged}`,
);
