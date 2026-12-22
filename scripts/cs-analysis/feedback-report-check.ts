/**
 * The last gate before a feedback report is written. It spells out the whole layout on its own and imports nothing
 * from feedback-report.ts, so a mistake there cannot also change what is accepted here.
 * Changing a topic or a heading means changing both files.
 */
const MONTH = "(20\\d{2}-(?:0[1-9]|1[0-2]))"
// Plain numbers only: no leading zero, and never long enough to lose precision.
const COUNT = "([1-9]\\d{0,5})"
const CELLS = `(?:少於 3 \\| —|幾乎全部 \\| —|${COUNT} \\| (0|[1-9]\\d{0,2})%)`
const LAYOUT = [
  /^<!-- knowledge: private -->$/,
  new RegExp(`^# 客服 bot 客戶反饋 ${MONTH} 至 ${MONTH}$`),
  /^範圍：下班時間由 bot 回覆的 LINE 文字對話，不代表全部客戶。$/,
  new RegExp(`^客戶數：${COUNT}$`),
  /^$/,
  /^\| 主題 \| 客戶數 \| 占比 \|$/,
  /^\|---\|---\|---\|$/,
  new RegExp(`^\\| 價格與報價方式 \\| ${CELLS} \\|$`),
  new RegExp(`^\\| 服務範圍 \\| ${CELLS} \\|$`),
  new RegExp(`^\\| 施工安全 \\| ${CELLS} \\|$`),
  new RegExp(`^\\| 噪音與住戶影響 \\| ${CELLS} \\|$`),
  new RegExp(`^\\| 工期與預約 \\| ${CELLS} \\|$`),
  new RegExp(`^\\| 清潔效果與工法 \\| ${CELLS} \\|$`),
  new RegExp(`^\\| 外牆檢測與法規申報 \\| ${CELLS} \\|$`),
  new RegExp(`^\\| 抱怨與不滿 \\| ${CELLS} \\|$`),
  new RegExp(`^\\| 其他 \\| ${CELLS} \\|$`),
  /^$/,
]
const TITLE_LINE = 1
const TOTAL_LINE = 3
const FIRST_TOPIC_LINE = 7

/** True when every line is one of the fixed ones, the title says `from` to `to`, and every number obeys the small-group rules. */
export function isAllowedOutput(text: string, from: string, to: string): boolean {
  const lines = text.split("\n")
  if (lines.length !== LAYOUT.length) return false
  const matches = lines.map((line, i) => LAYOUT[i].exec(line))
  if (matches.some((m) => !m)) return false

  const [, titleFrom, titleTo] = matches[TITLE_LINE]!
  if (titleFrom !== from || titleTo !== to || from > to) return false

  const total = Number(matches[TOTAL_LINE]![1])
  if (total < 10) return false
  return matches.slice(FIRST_TOPIC_LINE, -1).every((m) => {
    if (m![1] === undefined) return true
    const n = Number(m![1])
    return n >= 3 && n <= total && (n === total || total - n >= 3) && Number(m![2]) === Math.round((n * 100) / total)
  })
}
