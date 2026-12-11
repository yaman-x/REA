/*
 * Migration safety check.
 *
 * Scans prisma/migrations for statements that take a strong lock or rewrite a
 * table, then compares the affected tables with PostgreSQL's row estimates.
 * A change on a large table is reported as a blocking risk.
 *
 * Usage:
 *   node scripts/migration-check.mjs            # report only
 *   node scripts/migration-check.mjs --strict   # exit 1 when a large table is hit
 *   node scripts/migration-check.mjs --since 20261210160000_shift_no_overlap
 *   node scripts/migration-check.mjs --threshold 10000
 *
 * `--since` limits the scan to migrations newer than the named one.
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { PrismaClient } from "@prisma/client";

const args = process.argv.slice(2);
const strict = args.includes("--strict");
const sinceIndex = args.indexOf("--since");
const since = sinceIndex >= 0 ? args[sinceIndex + 1] : null;
const thresholdIndex = args.indexOf("--threshold");
const threshold = thresholdIndex >= 0 ? Number(args[thresholdIndex + 1]) : 10_000;

const dir = new URL("../prisma/migrations/", import.meta.url);
const names = readdirSync(dir)
  .filter((name) => existsSync(new URL(`${name}/migration.sql`, dir)))
  .sort();

const selected = since ? names.slice(names.indexOf(since) + 1) : names;

const patterns = [
  { re: /ALTER\s+TABLE\s+(?:ONLY\s+)?(?:"?\w+"?\.)?"?(\w+)"?[^;]*?ADD\s+COLUMN[^;]*?NOT\s+NULL(?![^;]*DEFAULT)/gis, risk: "ADD COLUMN NOT NULL without DEFAULT" },
  { re: /ALTER\s+TABLE\s+(?:ONLY\s+)?(?:"?\w+"?\.)?"?(\w+)"?[^;]*?ALTER\s+COLUMN[^;]*?TYPE/gi, risk: "ALTER COLUMN TYPE (table rewrite)" },
  { re: /ALTER\s+TABLE\s+(?:ONLY\s+)?(?:"?\w+"?\.)?"?(\w+)"?[^;]*?SET\s+NOT\s+NULL/gis, risk: "SET NOT NULL (full scan)" },
  { re: /ALTER\s+TABLE\s+(?:ONLY\s+)?(?:"?\w+"?\.)?"?(\w+)"?[^;]*?ADD\s+CONSTRAINT[^;]*?(?:CHECK|FOREIGN\s+KEY|EXCLUDE)/gis, risk: "ADD CONSTRAINT (table scan under lock)" },
  { re: /ALTER\s+TABLE\s+(?:ONLY\s+)?(?:"?\w+"?\.)?"?(\w+)"?[^;]*?DROP\s+COLUMN/gi, risk: "DROP COLUMN (metadata lock)" },
  { re: /CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?!CONCURRENTLY)/gi, risk: "CREATE INDEX without CONCURRENTLY (write lock)" },
  { re: /CREATE\s+EXTENSION/gi, risk: "CREATE EXTENSION (use IF NOT EXISTS; needs privileges)" },
];

const prisma = new PrismaClient();
let estimates = new Map();
try {
  const rows = await prisma.$queryRaw`
    SELECT c.relname AS name, c.reltuples::bigint AS estimate
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r'
  `;
  estimates = new Map(rows.map((row) => [row.name, Number(row.estimate)]));
} catch (error) {
  console.warn(`[migration-check] no database reachable (${error.message.split("\n")[0]}); row estimates unavailable`);
}

const findings = [];
for (const name of selected) {
  const sql = readFileSync(new URL(`${name}/migration.sql`, dir), "utf8");
  for (const { re, risk } of patterns) {
    for (const match of sql.matchAll(re)) {
      const table = match[1] ?? "(all tables)";
      const estimate = estimates.get(table);
      findings.push({ migration: name, table, risk, rows: estimate ?? null });
    }
  }
}

if (findings.length === 0) {
  console.log(`[migration-check] ${selected.length} migration(s) scanned; no lock-heavy statements found.`);
} else {
  console.log(`[migration-check] ${selected.length} migration(s) scanned; ${findings.length} statement(s) need review:`);
  for (const row of findings) {
    const size = row.rows == null ? "unknown rows" : `${row.rows} rows (estimate)`;
    console.log(`  - ${row.migration}: ${row.risk} on ${row.table} — ${size}`);
  }
}

const blocking = findings.filter((row) => row.rows != null && row.rows > threshold);
if (blocking.length > 0) {
  console.log(`\n[migration-check] ${blocking.length} statement(s) touch a table above ${threshold} rows.`);
  console.log("Plan a maintenance window or split the change (backfill, then constraint VALIDATE) before applying.");
}
await prisma.$disconnect();
if (strict && blocking.length > 0) process.exitCode = 1;
