/**
 * Usage: node --import tsx scripts/cs-analysis/feedback-inbox-cli.ts <report .md> <out dir>
 * Writes <today>.jsonl for marketing and <month>-note.txt, whose text goes with it. Keep one <out dir> for every month,
 * outside the report folder, and NEVER delete, move or rename a file in it; hand out copies. The notes are the record of
 * what was delivered. One month a day: after "day-taken" run again the next day.
 * A killed run can leave .inbox.tmp, and later runs print "failed" until it is gone. Look at the note in <out dir> for
 * the month in .inbox.tmp: its first line names the .jsonl. Both there: the month is complete, remove only .inbox.tmp.
 * A note without its .jsonl: remove that note and .inbox.tmp, then run again. No note: remove .inbox.tmp and run again.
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
