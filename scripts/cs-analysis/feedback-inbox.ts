/**
 * Turns one published monthly report into the topic file marketing reads (growth-os/inbox/bot/ in the marketing repo;
 * its growth-os/check.sh defines the six fields). Reads the finished report only, never a conversation.
 * Marketing never reads a file name twice, so the file is named by the day it is handed over and is never changed.
 */
import fs from "node:fs"
import path from "node:path"
import { isAllowedOutput } from "./feedback-report-check"

const REPORT_FILE = /^(20\d{2}-(?:0[1-9]|1[0-2]))_(20\d{2}-(?:0[1-9]|1[0-2]))\.md$/
const TOPIC_LINE = /^\| (.+) \| (\d+|少於 3|幾乎全部) \| \S+ \|$/

export type Outcome = "ok" | "failed" | "several-months" | "already-delivered" | "day-taken" | "no-numbers"

const exists = (e: unknown) => (e as NodeJS.ErrnoException).code === "EEXIST"

/** Writes `<today>.jsonl` and `<month>-note.txt` to `outDir`. `today` is YYYY-MM-DD in Asia/Taipei. */
export function deliver(reportPath: string, outDir: string, today: string): Outcome {
  const [, from, to] = REPORT_FILE.exec(path.basename(reportPath)) ?? []
  if (!from || to >= today.slice(0, 7)) return "failed"
  if (from !== to) return "several-months"
  const report = fs.readFileSync(reportPath, "utf8")
  if (!isAllowedOutput(report, from, to)) return "failed"

  const topics = report.split("\n").flatMap((line) => {
    const m = TOPIC_LINE.exec(line)
    return m && m[1] !== "主題" ? [{ topic: m[1], cell: m[2] }] : []
  })
  const rows = topics.flatMap(({ topic, cell }, i) =>
    /^\d+$/.test(cell) ? [JSON.stringify({ id: `bot-${from}-${String(i + 1).padStart(2, "0")}`, period: from, source_type: "bot", du: "全部", topic, count: Number(cell) })] : []
  )
  if (rows.length === 0) return "no-numbers"
  const hidden = (cell: string) => topics.filter((t) => t.cell === cell).map((t) => t.topic).join("、") || "無"
  const note = [
    `${today}.jsonl 是 ${from} 整月的客服 bot 主題統計。檔名是交檔日，不是資料日；資料月份看每列的 period。`,
    "這個檔產出後不追加、不修改。",
    `幾乎全部客戶都提到，但不提供數字，所以檔案裡沒有這些主題：${hidden("幾乎全部")}。`,
    `少於 3 位客戶提到（也可能是 0），不提供數字，所以檔案裡沒有這些主題：${hidden("少於 3")}。`,
    "count 是客戶數，不是訊息數。同一位客戶可算進多個主題，各列不能相加。",
    "只涵蓋下班時間由 bot 回覆的 LINE 文字對話，不代表全部客戶。",
    "",
  ].join("\n")

  fs.mkdirSync(outDir, { recursive: true, mode: 0o700 })
  // Any other file in the report folder stops the next month's report.
  if (fs.realpathSync(outDir) === fs.realpathSync(path.dirname(reportPath))) return "failed"

  // Both files are written whole in here and then linked in place, so a cut-off file never gets a real name.
  // It also stops a second run, and any run after a killed one.
  const temp = path.join(outDir, ".inbox.tmp")
  fs.mkdirSync(temp, { mode: 0o700 })
  try {
    const publish = (name: string) => fs.linkSync(path.join(temp, name), path.join(outDir, name))
    const noteFile = `${from}-note.txt`
    const topicFile = `${today}.jsonl`
    fs.writeFileSync(path.join(temp, noteFile), note, { mode: 0o600 })
    fs.writeFileSync(path.join(temp, topicFile), rows.join("\n") + "\n", { mode: 0o600 })
    // The note is named by month, so it is also the record that the month was delivered; it goes first.
    try {
      publish(noteFile)
    } catch (e) {
      if (exists(e)) return "already-delivered"
      throw e
    }
    try {
      publish(topicFile)
    } catch (e) {
      fs.rmSync(path.join(outDir, noteFile))
      if (exists(e)) return "day-taken"
      throw e
    }
    return "ok"
  } finally {
    fs.rmSync(temp, { recursive: true })
  }
}
