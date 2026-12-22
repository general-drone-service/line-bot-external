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
const REPORT_FILE = /^(20\d{2}-\d{2})_(20\d{2}-\d{2})\.md$/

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
export async function buildReport(rows: Rows, period: Period): Promise<string | null> {
  checkPeriod(period)
  const customers = new Map<string, Set<string>>()
  for await (const row of rows) {
    const { user_id, role, content, created_at } = row as Record<string, unknown>
    const at = new Date(created_at as string).getTime()
    if (typeof user_id !== "string" || !user_id || typeof content !== "string" || Number.isNaN(at)) throw new Error("bad row")
    const month = taipeiMonth(at)
    if (role !== "user" || content === PHOTO || month < period.from || month > period.to) continue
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
    `# 客服 bot 客戶反饋 ${period.from} 至 ${period.to}`,
    "範圍：下班時間由 bot 回覆的 LINE 文字對話，不代表全部客戶。",
    `客戶數：${total}`,
    "",
    "| 主題 | 客戶數 | 占比 |",
    "|---|---|---|",
    ...lines,
    "",
  ].join("\n")
}

/** Two reports sharing a month could be subtracted from each other, so a month is only ever reported once. */
function alreadyPublished(outDir: string, { from, to }: Period): boolean {
  if (!fs.existsSync(outDir)) return false
  return fs.readdirSync(outDir).some((file) => {
    const m = REPORT_FILE.exec(file)
    return m !== null && m[1] <= to && from <= m[2]
  })
}

/** All or nothing: link() fails if the report exists, and the temporary file goes away either way. */
function writeOnce(outDir: string, name: string, text: string) {
  const temp = path.join(outDir, `.${name}.${process.pid}.tmp`)
  try {
    fs.writeFileSync(temp, text, { mode: 0o600, flag: "wx" })
    fs.linkSync(temp, path.join(outDir, name))
  } finally {
    fs.rmSync(temp, { force: true })
  }
}

/**
 * Loads, counts and writes `<outDir>/<from>_<to>.md`. Prints one fixed code and sets the exit status.
 * The files in `outDir` are the record of what was published, so they must stay there.
 * Errors are dropped on purpose, name included: a database error can quote the row it failed on.
 */
export async function runFeedbackReport(load: (period: Period) => Rows, { from, to, outDir }: Period & { outDir: string }): Promise<void> {
  const finish = (code: "ok" | "too-few-customers" | "already-published" | "failed", status: number) => {
    process.exitCode = status
    process.stdout.write(`feedback-report: ${code}\n`)
  }
  // Work the loader left in the background fails outside the try below, where Node would print the error.
  // Unhandled rejections arrive here too.
  const abort = () => {
    finish("failed", 1)
    process.exit(1)
  }
  process.on("uncaughtException", abort)
  try {
    const period = { from, to }
    checkPeriod(period)
    // A month still running would have to be published twice.
    if (to >= taipeiMonth(Date.now())) return finish("failed", 1)
    if (alreadyPublished(outDir, period)) return finish("already-published", 4)
    const report = await buildReport(load(period), period)
    if (report === null) return finish("too-few-customers", 3)
    if (!isAllowedOutput(report)) return finish("failed", 1)
    fs.mkdirSync(outDir, { recursive: true, mode: 0o700 })
    writeOnce(outDir, `${from}_${to}.md`, report)
    finish("ok", 0)
  } catch {
    finish("failed", 1)
  }
}
