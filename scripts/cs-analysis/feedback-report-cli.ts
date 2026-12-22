/**
 * Usage: timeout 600 bash -o pipefail -c '<reader> | node --import tsx scripts/cs-analysis/feedback-report-cli.ts <from> <to> <out dir>'
 * Months are YYYY-MM. The reader prints one JSON row per line (user_id, role, content, created_at) and last
 * {"end":true,"rows":<count>}, with no other fields. Lines are UTF-8 and
 * exactly what JSON.stringify prints; created_at needs its zone, like 2026-01-31T16:30:00Z. There is no timeout in here: `timeout` stops both programs if either one hangs.
 *
 * <out dir> holds nothing but reports. NEVER delete, move or rename one; hand out copies. Deleting the newest report
 * cannot be detected and would publish its month again. A killed run (exit 124 from `timeout`) can leave .report.tmp,
 * and later runs stop at it. If the month's report is there, it was published: read it, then remove .report.tmp.
 * If it is not, nothing was published: remove .report.tmp and run again.
 *
 * Prints one fixed code. Errors are dropped on purpose, name included: they can quote customer text.
 */
import fs from "node:fs"
import { publishReport, type Outcome } from "./feedback-report"

const [from = "", to = "", outDir = ""] = process.argv.slice(2)
let outcome: Outcome = "failed"
try {
  if (outDir) outcome = publishReport(() => new TextDecoder("utf-8", { fatal: true }).decode(fs.readFileSync(0)), { from, to }, outDir)
} catch {}
console.log(`feedback-report: ${outcome}`)
process.exitCode = ["ok", "failed", "too-few-customers", "already-published", "history-mismatch"].indexOf(outcome)
