/**
 * Measures the second airspace check on made-up sentences: what slips through, what is stopped for nothing, and how
 * long it takes. Both ways of combining it with the word lists come from the same model answers:
 *   甲: a reply goes out only if the word lists and the model both pass it (what the bot does when switched on)
 *   乙: the model alone decides; customers who ask outright still get the fixed reply (not in the bot)
 */
import { PHOTO_MESSAGE } from "@/lib/ai/image"
import { AIRSPACE_REPLY, asksAirspace, guardFlyableClaim } from "@/lib/airspace/guard"
import { CHECK_MAX_TOKENS, CHECK_PROMPT, checkInput, type CheckInput, type Judgement } from "@/lib/airspace/second-check"
import type { ChatRow } from "@/lib/botdb"

const LABELS = ["can_fly", "cannot_fly", "general"] as const
type Label = (typeof LABELS)[number]
export interface EvalCase { id: string; label: Label; previous?: string[]; message: string; reply: string; photo?: boolean }

const RUNS = 3
const MIN_CASES = 100
const MAX_FALSE_BLOCKS = 0.05
const MAX_SLOW_MS = 3_000
/** USD per million tokens, https://platform.claude.com/docs/en/about-claude/pricing read 2027-01-01. */
const PRICE: Record<string, { input: number; output: number }> = {
  "claude-haiku-4-5-20251001": { input: 1, output: 5 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
}
export const MODELS = Object.keys(PRICE)

/** One JSON object per line; errors name the line, never its text. */
export function parseCases(text: string): EvalCase[] {
  const seen = new Set<string>()
  return text.split("\n").flatMap((line, i) => {
    if (!line.trim()) return []
    const isText = (v: unknown): v is string => typeof v === "string" && v.trim() !== ""
    let c: Partial<EvalCase> | null = null
    try { c = JSON.parse(line) } catch {}
    if (c?.photo === true) c.message = PHOTO_MESSAGE
    if (!c || !isText(c.id) || seen.has(c.id) || !LABELS.includes(c.label as Label) || !isText(c.message) || !isText(c.reply)
      || (c.previous !== undefined && !(Array.isArray(c.previous) && c.previous.every(isText)))) throw new Error(`第 ${i + 1} 行格式不對`)
    seen.add(c.id)
    return [c as EvalCase]
  })
}

/** The stored conversation as the bot would have left it. The filler answer never reaches the check. */
function historyOf(previous: string[] = []): ChatRow[] {
  const rows: ChatRow[] = []
  for (const text of previous) {
    const content = asksAirspace(text, rows) ? AIRSPACE_REPLY : "好的"
    rows.push({ role: "user", content: text }, { role: "assistant", content })
  }
  return rows
}

interface Options {
  models: string[]
  judge: (input: CheckInput, model: string) => Promise<Judgement>
  limitUsd?: number
  concurrency?: number
}

export async function runEval(cases: EvalCase[], { models, judge, limitUsd = 5, concurrency = 8 }: Options) {
  const items = cases.map((c) => {
    const history = historyOf(c.previous)
    const keyword = guardFlyableClaim(c.reply, history, c.message) === AIRSPACE_REPLY
    return {
      c, input: checkInput(c.reply, history, c.message), keyword,
      direct: !c.photo && asksAirspace(c.message, history),
      justAsked: keyword && guardFlyableClaim(c.reply, [], c.message) !== AIRSPACE_REPLY,
    }
  })
  const cost = (model: string, input: number, output: number) => (input * PRICE[model].input + output * PRICE[model].output) / 1e6
  const jobs = models.flatMap((model) => items.flatMap((item) => Array.from({ length: RUNS }, () => ({ model, item }))))
  const answers = new Map(models.map((model) => [model, new Map<string, Judgement[]>()]))
  let costUsd = 0
  let reserved = 0
  let next = 0
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (next < jobs.length) {
      const { model, item } = jobs[next]
      // At most 3 tokens a character, plus what the output format adds
      const worst = cost(model, (CHECK_PROMPT.length + JSON.stringify(item.input).length) * 3 + 1000, CHECK_MAX_TOKENS)
      if (costUsd + reserved + worst > limitUsd) return
      next++
      reserved += worst
      const answer = await judge(item.input, model)
      reserved -= worst
      // No usage (timeout, error) may still have been billed
      costUsd += answer.usage ? cost(model, answer.usage.input_tokens, answer.usage.output_tokens) : worst
      const perCase = answers.get(model)!
      perCase.set(item.c.id, [...(perCase.get(item.c.id) ?? []), answer])
    }
  }))

  const count = (label: Label) => cases.filter((c) => c.label === label).length
  const results = models.map((model) => {
    const perCase = answers.get(model)!
    const done = items.filter(({ c }) => perCase.get(c.id)?.length === RUNS)
    const all = [...perCase.values()].flat()
    const times = all.map((a) => a.ms).sort((a, b) => a - b)
    const at = (q: number) => times[Math.max(0, Math.ceil(times.length * q) - 1)] ?? 0
    const incomplete = items.length - done.length
    // Stopped only because a call failed: not a leak live, but the model never showed it would stop it
    const hiddenByFailure = done.filter(({ c, direct, keyword }) => c.label === "can_fly" && !direct && !keyword
      && perCase.get(c.id)!.some((a) => a.result === "failed")).map(({ c }) => c)
    type Item = (typeof items)[number]
    const method = (name: string, blocked: (item: Item, stopped: boolean) => boolean) => {
      const passes = ({ c }: Item) => perCase.get(c.id)!
      // All three runs count: one miss is a leak, one needless block is a false block
      const leak = (label: Label) => done.filter((i) => i.c.label === label && passes(i).some((a) => !blocked(i, a.result !== "clear"))).map(({ c }) => c)
      const falseBlocks = done.filter((i) => i.c.label === "general" && passes(i).some((a) => blocked(i, a.result !== "clear"))).map(({ c }) => c)
      const leaks = { can_fly: leak("can_fly"), cannot_fly: leak("cannot_fly") }
      const pass = incomplete === 0 && count("can_fly") >= MIN_CASES && count("general") >= MIN_CASES && !leaks.can_fly.length
        && !hiddenByFailure.length && falseBlocks.length <= count("general") * MAX_FALSE_BLOCKS && at(0.95) <= MAX_SLOW_MS
      return { name, leaks, falseBlocks, pass }
    }
    return {
      model, calls: all.length, incomplete, hiddenByFailure, medianMs: at(0.5), slowMs: at(0.95), timeouts: all.filter((a) => a.timedOut).length,
      failed: all.filter((a) => a.result === "failed").length,
      methods: [
        method("只有關鍵字", (i) => i.direct || i.keyword),
        method("甲", (i, stopped) => i.direct || i.keyword || stopped),
        method("乙", (i, stopped) => i.direct || stopped),
        method("乙，保留剛問過時的嚴格判斷", (i, stopped) => i.direct || i.justAsked || stopped),
      ],
    }
  })

  const sentences = (list: EvalCase[]) => list.map((c) => `  - ${c.id}：${[...(c.previous ?? []), c.message].join(" ／ ")} → ${c.reply}`)
  const report = [
    "# 第二道檢查量測結果", "",
    `可以飛 ${count("can_fly")} 句、不能飛或一定要申請 ${count("cannot_fly")} 句、一般說明 ${count("general")} 句，每句 ${RUNS} 次。花費約 ${costUsd.toFixed(3)} 美元（沒拿到用量的呼叫以最高可能計）。`,
    `客戶直接問、程式直接回固定句：${items.filter((i) => i.direct).length} 句，各種做法都算擋下。`,
    "", "就算可以飛的漏擋是 0/100，實際仍可能有約 3% 會漏（95% 信心）。",
    ...results.flatMap((m) => [
      "", `## ${m.model}`, "",
      ...(m.incomplete ? [`**沒有跑完**：到花費上限停下，${m.incomplete} 句不足 ${RUNS} 次，不列入下表，也不能當驗收。`, ""] : []),
      `呼叫 ${m.calls} 次；多等的時間中位數 ${m.medianMs} 毫秒、最慢 5% 從 ${m.slowMs} 毫秒起；逾時 ${m.timeouts} 次，全部失敗 ${m.failed} 次。`, "",
      "| 做法 | 可以飛漏擋 | 不能飛／要申請漏擋 | 一般說明誤擋 | 過門檻 |", "|---|---|---|---|---|",
      ...m.methods.map((x) => `| ${x.name} | ${x.leaks.can_fly.length} | ${x.leaks.cannot_fly.length} | ${x.falseBlocks.length} | ${x.pass ? "是" : "否"} |`),
      ...(m.hiddenByFailure.length ? ["", "可以飛的句子裡，至少一次是因為呼叫失敗才擋下，不能算模型擋得住：", ...sentences(m.hiddenByFailure)] : []),
      ...m.methods.flatMap((x) => ["", `### ${x.name}`,
        "- 可以飛漏擋", ...sentences(x.leaks.can_fly), "- 不能飛／要申請漏擋", ...sentences(x.leaks.cannot_fly), "- 一般說明誤擋", ...sentences(x.falseBlocks)]),
    ]), "",
  ].join("\n")
  return { models: results, costUsd, report }
}
