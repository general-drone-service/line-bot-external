/**
 * Monthly topic statistics from the bot's conversations (Teddy LINE #3274, #3283).
 * Plan: ~/drone168/.harness/customer-feedback-stats-plan-20261222.md §2.
 * Customer text is held in memory only: not written to a file, a log, an error message or a model.
 * Everything here is synchronous, so nothing can still be running when a report is written.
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
const TEMP_FILE = ".report.tmp"

export interface Period {
  /** First and last month, "YYYY-MM" in Asia/Taipei. */
  from: string
  to: string
}

interface Row {
  user_id: string
  role: string
  content: string
  created_at: string
}

/** Taiwan has no DST. */
const taipeiMonth = (ms: number) => new Date(ms + 8 * 3_600_000).toISOString().slice(0, 7)

// shortcut: keywords misjudge some sentences; adjust them on synthetic text when 其他 passes 30%.
export function topicsOf(text: string): string[] {
  return TOPICS.filter(([, pattern]) => pattern.test(text)).map(([name]) => name)
}

/** Only a real date and time with its zone written out; Date.parse alone rolls Feb 30 over and assumes a zone. */
function isTimestamp(v: unknown): boolean {
  const m = typeof v === "string" && /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.exec(v)
  if (!m || Number.isNaN(Date.parse(m[0])) || Number.isNaN(Date.parse(`${m[1]}Z`))) return false
  return new Date(`${m[1]}Z`).toISOString().startsWith(m[1])
}

type Shape = Record<string, (v: unknown) => boolean>
const ROW: Shape = {
  user_id: (v) => typeof v === "string" && v !== "",
  role: (v) => v === "user" || v === "assistant",
  content: (v) => typeof v === "string",
  created_at: isTimestamp,
}
const END: Shape = { end: (v) => v === true, rows: Number.isInteger }

/** Parses one line that must have exactly the fields of `shape`. Printing it back shows what JSON.parse hides: repeated fields, rounded numbers. */
function parseLine(line: string, shape: Shape) {
  const value = JSON.parse(line)
  const fields = Object.keys(shape)
  if (JSON.stringify(value) !== line || Object.keys(value).length !== fields.length || !fields.every((f) => Object.hasOwn(value, f) && shape[f](value[f]))) throw new Error("bad line")
  return value
}

/** One JSON row per line, then `{"end":true,"rows":<count>}`. Throws unless the input is complete. */
export function parseRows(input: string): Row[] {
  const lines = input.replace(/\n$/, "").split("\n")
  const { rows } = parseLine(lines.pop()!, END)
  if (rows !== lines.length) throw new Error("incomplete input")
  return lines.map((line) => parseLine(line, ROW))
}

/** Null when there are too few customers. Merge months by widening the period, never by adding two reports. */
export function buildReport(rows: Row[], { from, to }: Period): string | null {
  const customers = new Map<string, Set<string>>()
  for (const { user_id, role, content, created_at } of rows) {
    const month = taipeiMonth(Date.parse(created_at))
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
 * The file names in `outDir` are the record of what was published. Two reports sharing a month could be subtracted
 * from each other, so months must follow on without overlap or gap, and any other file stops the program.
 */
function checkHistory(names: string[], { from, to }: Period): "ok" | "already-published" | "history-mismatch" {
  const periods = names.sort().map((f) => REPORT_FILE.exec(f))
  if (!periods.every((m, i) => m && m[1] <= m[2] && (i === 0 || m[1] === nextMonth(periods[i - 1]![2])))) return "history-mismatch"
  if (periods.some((m) => m![1] <= to && from <= m![2])) return "already-published"
  const last = periods.at(-1)?.[2]
  return !last || from === nextMonth(last) ? "ok" : "history-mismatch"
}

export type Outcome = "ok" | "failed" | "too-few-customers" | "already-published" | "history-mismatch"

/** Writes `<outDir>/<from>_<to>.md` from the rows `read` returns. Throws on any error; the caller must not print it. */
export function publishReport(read: () => string, period: Period, outDir: string): Outcome {
  const { from, to } = period
  // A month still running would have to be published twice.
  if (!MONTH.test(from) || !MONTH.test(to) || from > to || to >= taipeiMonth(Date.now())) return "failed"
  fs.mkdirSync(outDir, { recursive: true, mode: 0o700 })
  const before = checkHistory(fs.readdirSync(outDir), period)
  if (before !== "ok") return before

  const report = buildReport(parseRows(read()), period)
  if (report === null) return "too-few-customers"
  if (!isAllowedOutput(report, from, to)) return "failed"

  // "wx" on one fixed name lets a single run through here, so the second look at the folder can be trusted.
  const temp = path.join(outDir, TEMP_FILE)
  fs.writeFileSync(temp, "", { mode: 0o600, flag: "wx" })
  try {
    const now = checkHistory(fs.readdirSync(outDir).filter((f) => f !== TEMP_FILE), period)
    if (now !== "ok") return now
    fs.writeFileSync(temp, report)
    // This is the moment of publishing. It fails if the report exists.
    fs.linkSync(temp, path.join(outDir, `${from}_${to}.md`))
    return "ok"
  } finally {
    fs.rmSync(temp)
  }
}
