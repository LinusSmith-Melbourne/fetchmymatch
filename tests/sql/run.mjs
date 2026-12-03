/* Database rule tests. Each .sql file is one DO block that acts as different users,
   collects results and finally raises 'TEST RESULTS (rolled back): ...' so nothing is kept.
   A result containing "FAIL" fails the run. */
import { readdirSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { sql, close } from "../helpers/db.mjs";

const dir = dirname(fileURLToPath(import.meta.url));
let failed = 0;
for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) {
  let message = "";
  try { await sql(readFileSync(join(dir, f), "utf8")); message = "no TEST RESULTS raised"; }
  catch (e) { message = String(e.message || e); }
  const m = message.match(/TEST RESULTS \(rolled back\): ([\s\S]*?)(\n|\\n|CONTEXT|$)/);
  if (!m) { failed++; console.log(`✗ ${f}: ${message.slice(0, 400)}`); continue; }
  const checks = m[1].split(/;\s*/).filter(Boolean);
  const bad = checks.filter((c) => /FAIL/.test(c));
  failed += bad.length;
  console.log(`${bad.length ? "✗" : "✓"} ${f} (${checks.length} checks)`);
  checks.forEach((c) => console.log(`    ${/FAIL/.test(c) ? "✗" : "·"} ${c}`));
}
await close();
if (failed) { console.log(`\n${failed} failing check(s)`); process.exit(1); }
console.log("\nAll database rule checks passed.");
