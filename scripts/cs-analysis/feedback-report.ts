/**
 * Monthly topic statistics from the bot's conversations (Teddy LINE #3274, #3283).
 * Plan: ~/drone168/.harness/customer-feedback-stats-plan-20261222.md §2.
 * Customer text is read here and must not leave this process: not to a file, a log, an error message or a model.
 * Every report passes feedback-report-check.ts before it is written, and every failure prints one fixed code.
 * There is no database access here; the caller passes the rows in.
 */
import fs from "node:fs"
import path from "node:path"
import { isAllowedOutput } from "./feedback-report-check"

/** Topic names are the only words a report can carry besides the fixed layout. */
const TOPICS: [name: string, pattern: RegExp][] = [
  ["價格與報價方式", /價格|價錢|多少錢|費用|報價|估價|單價|預算|便宜|太貴|很貴|貴嗎|怎麼算/],
  ["服務範圍", /太陽能|防水|油漆|塗層|廠房|透天|服務|有做|有沒有做|有在做|可以洗|能洗|哪些地區/],
  ["施工安全", /安全(?!申報|檢查)|危險|掉下來|墜落|保險|意外|風險/],
  ["噪音與住戶影響", /噪音|很吵|吵嗎|太吵|隱私|住戶|打擾|干擾|停車|淨空|關窗|逃生/],
  ["工期與預約", /幾天|多久|工期|預約|什麼時候|何時|時段|週末|假日|下雨|改期|場勘|勘查|看現場/],
  ["清潔效果與工法", /水垢|水痕|髒|汙|污|青苔|黴|霉|壁癌|洗不|洗得|藥劑|清潔劑|高壓|泡沫|工法|乾淨/],
  ["外牆檢測與法規申報", /檢測|巡檢|打診|空鼓|熱像|申報|法規|簽證|剝落|龜裂|漏水|滲水/],
  ["抱怨與不滿", /失望|不滿|抱怨|投訴|客訴|太慢|沒人回|沒有人回|很差|生氣|不開心|退費/],
]
const OTHER = "其他"
const MIN_CUSTOMERS = 10
const MIN_GROUP = 3
/** What src/lib/ai/image.ts stores for a photo; it says nothing about the topic. */
const PHOTO = "[客戶傳送了一張照片]"
const MONTH = /^20\d{2}-(?:0[1-9]|1[0-2])$/
const REPORT_FILE = /^(20\d{2}-(?:0[1-9]|1[0-2]))_(20\d{2}-(?:0[1-9]|1[0-2]))\.md$/
/** One report file name per line, oldest first. */
const LEDGER = "published.txt"
const LOCK = ".lock"

export interface Period {
  /** First and last month, "YYYY-MM" in Asia/Taipei. */
  from: string
  to: string
}

export type Rows = Iterable<unknown> | AsyncIterable<unknown>

/** Taiwan has no DST. */
const taipeiMonth = (ms: number) => new Date(ms + 8 * 3_600_000).toISOString().slice(0, 7)

// shortcut: keywords misjudge some sentences; adjust them on synthetic text when 其他 passes 30%.
export function topicsOf(text: string): string[] {
  return TOPICS.filter(([, pattern]) => pattern.test(text)).map(([name]) => name)
}

function checkPeriod({ from, to }: Period) {
  if (!MONTH.test(from) || !MONTH.test(to) || from > to) throw new Error("bad period")
}

/** Null when there are too few customers. Merge months by widening the period, never by adding two reports. */
export async function buildReport(rows: Rows, { from, to }: Period): Promise<string | null> {
  checkPeriod({ from, to })
  const customers = new Map<string, Set<string>>()
  for await (const row of rows) {
    const { user_id, role, content, created_at } = row as Record<string, unknown>
    const at = new Date(created_at as string).getTime()
    if (typeof user_id !== "string" || !user_id || typeof content !== "string" || Number.isNaN(at)) throw new Error("bad row")
    const month = taipeiMonth(at)
    if (role !== "user" || content === PHOTO || month < from || month > to) continue
    const topics = customers.get(user_id) ?? new Set()
    topicsOf(content).forEach((t) => topics.add(t))
    customers.set(user_id, topics)
  }

  const total = customers.size
  if (total < MIN_CUSTOMERS) return null
  const said = [...customers.values()]
  const lines = [...TOPICS.map(([name]) => name), OTHER].map((name) => {
    const n = said.filter((topics) => (name === OTHER ? topics.size === 0 : topics.has(name))).length
    if (n < MIN_GROUP) return `| ${name} | 少於 3 | — |`
    // The few customers left over are a small group too.
    if (n < total && total - n < MIN_GROUP) return `| ${name} | 幾乎全部 | — |`
    return `| ${name} | ${n} | ${Math.round((n * 100) / total)}% |`
  })
  return [
    "<!-- knowledge: private -->",
    `# 客服 bot 客戶反饋 ${from} 至 ${to}`,
    "範圍：下班時間由 bot 回覆的 LINE 文字對話，不代表全部客戶。",
    `客戶數：${total}`,
    "",
    "| 主題 | 客戶數 | 占比 |",
    "|---|---|---|",
    ...lines,
    "",
  ].join("\n")
}

const nextMonth = (month: string) => {
  const [y, m] = month.split("-").map(Number)
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`
}

/**
 * Whether `from` may be published next. Two reports sharing a month could be subtracted from each other, so months
 * follow on without overlap or gap, and the ledger must match the files: a missing report could otherwise be made again.
 */
function checkHistory(outDir: string, from: string, firstReport: boolean): "ok" | "already-published" | "history-mismatch" {
  const reports = fs.readdirSync(outDir).filter((f) => REPORT_FILE.test(f)).sort()
  const ledger = path.join(outDir, LEDGER)
  if (!fs.existsSync(ledger)) return firstReport && reports.length === 0 ? "ok" : "history-mismatch"
  const listed = fs.readFileSync(ledger, "utf8").split("\n").filter(Boolean)
  const periods = listed.map((f) => REPORT_FILE.exec(f))
  const inOrder = periods.every((m, i) => m !== null && m[1] <= m[2] && (i === 0 || m[1] === nextMonth(periods[i - 1]![2])))
  if (firstReport || listed.length === 0 || !inOrder || listed.join() !== reports.join()) return "history-mismatch"
  const last = periods[periods.length - 1]![2]
  if (from <= last) return "already-published"
  return from === nextMonth(last) ? "ok" : "history-mismatch"
}

/** Report and ledger together or neither. Temporary files live in the lock folder, which only this run owns. */
function publish(outDir: string, name: string, text: string) {
  const file = path.join(outDir, name)
  const ledger = path.join(outDir, LEDGER)
  const temp = (n: string, body: string) => {
    fs.writeFileSync(path.join(outDir, LOCK, n), body, { mode: 0o600, flag: "wx" })
    return path.join(outDir, LOCK, n)
  }
  const before = fs.existsSync(ledger) ? fs.readFileSync(ledger, "utf8") : ""
  const report = temp("report", text)
  const list = temp("ledger", `${before}${name}\n`)
  fs.linkSync(report, file) // fails if the report exists
  try {
    fs.renameSync(list, ledger)
  } catch (err) {
    fs.rmSync(file)
    throw err
  }
}

const STATUS = { ok: 0, failed: 1, "too-few-customers": 3, "already-published": 4, "history-mismatch": 5, busy: 6 }

/**
 * Loads, counts and writes `<outDir>/<from>_<to>.md`, prints one fixed code and ends the process with its status.
 *
 * `outDir` is the record of what was published. NEVER delete, move or edit a report or published.txt there; hand out
 * copies. The program stops when they disagree. `firstReport` starts the record and is valid once only.
 * A killed run leaves `.lock` behind and later runs print "busy": check that nothing is running, then remove it.
 *
 * Nothing is written until the event loop is empty, so work the loader left behind can still fail the run. The loader
 * must close its connections, or the program waits forever.
 * Errors are dropped on purpose, name included: a database error can quote the row it failed on.
 */
export function runFeedbackReport(
  load: (period: Readonly<Period>) => Rows,
  { from, to, outDir, firstReport = false }: Period & { outDir: string; firstReport?: boolean }
): void {
  let locked = false
  const end = (code: keyof typeof STATUS): never => {
    try {
      if (locked) fs.rmSync(path.join(outDir, LOCK), { recursive: true, force: true })
    } catch {
      code = "failed"
    }
    process.stdout.write(`feedback-report: ${code}\n`)
    process.exit(STATUS[code])
  }
  // Both events, because Node's --unhandled-rejections mode can print a rejection instead of throwing it.
  process.on("uncaughtException", () => end("failed"))
  process.on("unhandledRejection", () => end("failed"))

  const prepare = async () => {
    checkPeriod({ from, to })
    // A month still running would have to be published twice.
    if (to >= taipeiMonth(Date.now())) return end("failed")
    if (!fs.existsSync(outDir)) {
      if (!firstReport) return end("history-mismatch")
      fs.mkdirSync(outDir, { recursive: true, mode: 0o700 })
    }
    // One run at a time from here to the end, before any conversation is read.
    try {
      fs.mkdirSync(path.join(outDir, LOCK), { mode: 0o700 })
    } catch (err) {
      return end((err as NodeJS.ErrnoException).code === "EEXIST" ? "busy" : "failed")
    }
    locked = true
    const history = checkHistory(outDir, from, firstReport)
    if (history !== "ok") return end(history)

    // The loader gets its own frozen copy; what it does cannot change the period reported.
    const report = await buildReport(load(Object.freeze({ from, to })), { from, to })
    if (report === null) return end("too-few-customers")
    if (!isAllowedOutput(report, from, to)) return end("failed")
    process.once("beforeExit", () => {
      publish(outDir, `${from}_${to}.md`, report)
      end("ok")
    })
  }
  prepare().catch(() => end("failed"))
}
