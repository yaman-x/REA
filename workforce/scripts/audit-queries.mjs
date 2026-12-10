/*
 * Phase 15 audit — database query counts per request (N+1 detection).
 *
 * Requires the dev server to run with DEBUG=prisma:query and the volume fixture
 * from scripts/audit-perf.mjs (200 employees, 4000 shifts).
 *
 * Run: DEBUG_LOG=/tmp/dev15-debug.log node scripts/audit-queries.mjs
 */
import { readFileSync, statSync } from "node:fs";

const LOG = process.env.DEBUG_LOG ?? "/tmp/dev15-debug.log";
const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3001";

async function login(email) {
  const response = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: "Employee123!" }),
  });
  const match = /wf_session=([^;]+)/.exec(response.headers.get("set-cookie") ?? "");
  return match ? `wf_session=${match[1]}` : null;
}

function readFrom(offset) {
  const buffer = readFileSync(LOG);
  return buffer.subarray(offset).toString("utf8");
}

async function countQueries(label, path, cookie) {
  // Warm-up: compilation and lazy connections happen once.
  await fetch(`${BASE}${path}`, { headers: { Cookie: cookie }, redirect: "manual" }).then((row) => row.text());
  await new Promise((resolve) => setTimeout(resolve, 400));

  const startOffset = statSync(LOG).size;
  const started = performance.now();
  const response = await fetch(`${BASE}${path}`, { headers: { Cookie: cookie }, redirect: "manual" });
  await response.text();
  const elapsed = performance.now() - started;

  let chunk = "";
  let stable = 0;
  for (let index = 0; index < 40; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 150));
    const next = readFrom(startOffset);
    if (next.length === chunk.length) stable += 1;
    else stable = 0;
    chunk = next;
    if (stable >= 2) break;
  }

  const queries = (chunk.match(/prisma:query/g) ?? []).length;
  const result = { label, path, status: response.status, queries, ms: Number(elapsed.toFixed(1)) };
  console.log(JSON.stringify(result));
  return result;
}

async function main() {
  const manager = await login("audit.perf.manager@audit.test");
  const worker = await login("audit.perf.worker@audit.test");
  if (!manager || !worker) throw new Error("volume fixture is missing; run audit-perf.mjs first");

  const payPeriod = await fetch(`${BASE}/api/manage/timesheets`, { headers: { Cookie: manager } })
    .then((row) => row.json())
    .then((json) => json.data?.selectedPeriod?.id);
  const date = "2026-12-16";

  const targets = [
    ["manager attendance board (200 rows)", `/api/manage/attendance?date=${date}`, manager],
    ["manager swap queue (empty)", "/api/manage/swaps", manager],
    ["manager timesheet queue (2800 rows)", `/api/manage/timesheets?payPeriodId=${payPeriod}`, manager],
    ["employee notifications page 1", "/api/notifications?page=1", worker],
    ["employee timesheets", "/api/timesheets", worker],
    ["manager dashboard page", "/app/manage", manager],
    ["manager attendance page", "/app/manage/attendance", manager],
    ["employee schedule month page", "/app/schedule?view=month", worker],
    ["employee dashboard page", "/app", worker],
  ];

  const results = [];
  for (const [label, path, cookie] of targets) {
    results.push(await countQueries(label, path, cookie));
  }

  const summary = {
    maxQueries: Math.max(...results.map((row) => row.queries)),
    slowest: results.reduce((worst, row) => (row.ms > worst.ms ? row : worst), results[0]),
    results,
  };
  console.log(JSON.stringify({ maxQueries: summary.maxQueries, slowest: summary.slowest }, null, 2));
  process.stdout.write(`\nJSON:${JSON.stringify(summary)}\n`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
