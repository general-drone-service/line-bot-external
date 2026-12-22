/**
 * Usage: timeout 600 bash -o pipefail -c '<reader> | node --import tsx scripts/cs-analysis/feedback-report-cli.ts <from> <to> <out dir>'
 * Months are YYYY-MM. The reader prints one JSON row per line (user_id, role, content, created_at) and last
 * {"end":true,"rows":<count>}. There is no timeout in here: `timeout` stops both programs if either one hangs.
 *
 * <out dir> holds nothing but reports. NEVER delete, move or rename one; hand out copies. Deleting the newest report
 * cannot be detected and would publish its month again. A killed run leaves .report.tmp, and later runs stop at it
 * until someone has looked.
 *
 * Prints one fixed code. Errors are dropped on purpose, name included: they can quote customer text.
 */
import fs from "node:fs"
import { publishReport, type Outcome } from "./feedback-report"

const [from = "", to = "", outDir = ""] = process.argv.slice(2)
let outcome: Outcome = "failed"
try {
  if (outDir) outcome = publishReport(() => fs.readFileSync(0, "utf8"), { from, to }, outDir)
} catch {}
console.log(`feedback-report: ${outcome}`)
process.exitCode = ["ok", "failed", "too-few-customers", "already-published", "history-mismatch"].indexOf(outcome)
