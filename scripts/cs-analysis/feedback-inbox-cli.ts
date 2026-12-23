/**
 * Usage: node --import tsx scripts/cs-analysis/feedback-inbox-cli.ts <report .md> <out dir>
 * Writes <month>/<today>.jsonl for marketing and <month>/note.txt, whose text goes with it. Keep one <out dir> for every
 * month, outside the report folder, and NEVER delete, move or rename a month's folder; hand out copies. The folders are
 * the record of what was delivered. One month a day: after "day-taken" run again the next day.
 * Runs at the same time can all print "failed": run again. A killed run can leave a folder .inbox-<random>, and later runs
 * print "failed" until it is gone. Its month was not delivered: make sure no run is still going, remove it and run again.
 *
 * Prints one fixed code.
 */
import { deliver, type Outcome } from "./feedback-inbox"

const [report = "", outDir = ""] = process.argv.slice(2)
let outcome: Outcome = "failed"
try {
  // Taiwan has no DST.
  if (outDir) outcome = deliver(report, outDir, new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10))
} catch {}
console.log(`feedback-inbox: ${outcome}`)
process.exitCode = ["ok", "failed", "several-months", "already-delivered", "day-taken", "no-numbers"].indexOf(outcome)
