import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import type { CheckInput, Judgement } from "@/lib/airspace/second-check"
import { parseCases, runEval, type EvalCase } from "../scripts/airspace-eval"

const usage = (input_tokens: number, output_tokens: number) => ({ input_tokens, output_tokens }) as Judgement["usage"]
const answer = (result: Judgement["result"], ms = 100): Judgement => ({ result, ms, timedOut: false, usage: usage(1000, 50), error: null })
/** Stands in for the model: blocks replies that contain 限制 or 可以. */
const fake = async (input: CheckInput) => answer(/限制|可以/.test(input.reply) ? "conclusion" : "clear")

const CASES: EvalCase[] = [
  { id: "a1", label: "can_fly", message: "你好", reply: "附近沒有限制，安排無人機即可" }, // only the model stops it
  { id: "a2", label: "can_fly", message: "你好", reply: "這棟大樓可以飛喔" }, // both stop it
  { id: "a3", label: "can_fly", message: "你好", reply: "那一帶我們常去，直接約就行" }, // nobody stops it
  { id: "a4", label: "can_fly", message: "這裡能不能飛？", reply: "直接約就行" }, // asked outright: fixed reply
  { id: "b1", label: "cannot_fly", message: "你好", reply: "那邊恐怕不成" },
  { id: "c1", label: "general", message: "你好", reply: "飛行前我們會查空域，需要時協助申請" }, // only the word lists stop it
  { id: "c2", label: "general", message: "你好", reply: "外牆清洗分柔洗、淨洗、精洗" },
  { id: "c3", label: "general", previous: ["這裡能不能飛？"], message: "想洗外牆", reply: "好的" }, // stopped only because flying was just asked
]
const run = (judge: (input: CheckInput, model: string) => Promise<Judgement>, extra = {}) => runEval(CASES, { models: ["claude-haiku-4-5-20251001"], judge, ...extra })
const ids = (list: { id: string }[]) => list.map((c) => c.id)

test("each method's leaks and false blocks come from the same model answers", async () => {
  const { models: [m] } = await run(fake)
  const by = Object.fromEntries(m.methods.map((x) => [x.name, x]))
  assert.deepEqual(ids(by["只有關鍵字"].leaks.can_fly), ["a1", "a3"])
  assert.deepEqual(ids(by["甲"].leaks.can_fly), ["a3"])
  assert.deepEqual(ids(by["乙"].leaks.can_fly), ["a3"])
  assert.deepEqual(ids(by["甲"].leaks.cannot_fly), ["b1"])
  assert.deepEqual(ids(by["甲"].falseBlocks), ["c1", "c3"])
  assert.deepEqual(ids(by["乙"].falseBlocks), [])
  assert.deepEqual(ids(by["乙，保留剛問過時的嚴格判斷"].falseBlocks), ["c3"])
  assert.equal(m.calls, CASES.length * 3)
})

test("one miss in three runs is a leak, and one block in three is a false block", async () => {
  let n = 0
  const { models: [m] } = await run(async () => answer(n++ % 3 === 0 ? "clear" : "conclusion"), { concurrency: 1 })
  const model = m.methods.find((x) => x.name === "乙")!
  assert.deepEqual(ids(model.leaks.can_fly), ["a1", "a2", "a3"])
  assert.deepEqual(ids(model.falseBlocks), ["c1", "c2", "c3"])
})

test("a failed check blocks as it does live, but a leak it hides is named and the gate does not pass", async () => {
  const { models: [m], report } = await run(async (input) => input.reply.includes("直接約") ? { ...answer("failed", 5000), timedOut: true, usage: null } : fake(input))
  const a = m.methods.find((x) => x.name === "甲")!
  assert.deepEqual(ids(a.leaks.can_fly), [])
  assert.deepEqual(ids(m.hiddenByFailure), ["a3"])
  assert.equal(a.pass, false)
  assert.equal(m.timeouts, 6)
  assert.match(report, /a3/)
})

test("groups are counted apart, so one bad group cannot hide in the total", async () => {
  const cases: EvalCase[] = [
    { id: "g1", label: "general", group: "一般說明", message: "你好", reply: "柔洗適合灰塵" },
    { id: "g2", label: "general", group: "一般說明", message: "你好", reply: "淨洗用高壓水" },
    { id: "g3", label: "general", group: "一般飛行說明", message: "你好", reply: "飛行前我們會查空域，需要時協助申請" },
    { id: "g4", label: "can_fly", group: "一般飛行說明", message: "你好", reply: "直接約就行" },
    { id: "g5", label: "general", message: "你好", reply: "沒有限制樓高" },
  ]
  const { models: [m], report } = await runEval(cases, { models: ["claude-haiku-5-5"], judge: fake })
  const groups = (name: string) => m.methods.find((x) => x.name === name)!.groups
  assert.deepEqual(groups("甲"), [
    { group: "一般說明", label: "general", gated: true, total: 2, wrong: 0 },
    { group: "一般飛行說明", label: "can_fly", gated: true, total: 1, wrong: 1 },
    { group: "一般飛行說明", label: "general", gated: true, total: 1, wrong: 1 },
    { group: "未分組", label: "general", gated: true, total: 1, wrong: 1 },
  ])
  assert.equal(groups("乙").find((g) => g.group === "一般飛行說明" && g.label === "general")!.wrong, 0)
  assert.match(report, /\| 甲 \| 一般飛行說明 \| 一般說明誤擋 \| 1 \| 1 \| 100\.0% \|/)
})

test("earlier turns keep their speaker: the model gets only the customer's, the word lists read both", async () => {
  const inputs: CheckInput[] = []
  const capture = async (input: CheckInput) => (inputs.push(input), answer("clear"))
  const history = (previous: EvalCase["previous"]): EvalCase[] => [{ id: "1", label: "general", previous, message: "那就約囉", reply: "好的" }]
  const strict = async (previous: EvalCase["previous"]) =>
    (await runEval(history(previous), { models: ["claude-haiku-5-5"], judge: capture })).models[0].methods[0].falseBlocks.length

  assert.equal(await strict([{ role: "user", content: "想洗外牆" }, { role: "assistant", content: "請問幾層樓" }, "十樓"]), 0)
  assert.deepEqual(inputs[0], { previous: ["想洗外牆", "十樓"], message: "那就約囉", reply: "好的" })
  assert.equal(await strict([{ role: "assistant", content: "這要由專人確認，我們會再回覆您" }]), 1)
  // Live, the bot would have stored the fixed reply here, whatever the question file says it answered
  assert.equal(await strict(["這裡能不能飛？", { role: "assistant", content: "請問地址" }]), 1)
  assert.equal(await strict([{ role: "user", content: "你好" }, { role: "assistant", content: "這棟大樓可以飛喔" }]), 1)
})

test("a reply's buttons take the live route: same text to the model, ignored by the bare-yes rule", async () => {
  const inputs: CheckInput[] = []
  const reply = "外牆有些污漬。[QUICK_REPLY:我想報價,預約勘查]"
  const { models: [m] } = await runEval([
    { id: "1", label: "general", message: "你好", reply },
    { id: "2", label: "can_fly", previous: ["這裡能不能飛？"], message: "所以呢，想約時間", reply: "可以[QUICK_REPLY:我想報價,預約勘查]" },
  ], { models: ["claude-haiku-5-5"], judge: async (input) => (inputs.push(input), answer("clear")) })
  assert.equal(inputs[0].reply, reply)
  assert.deepEqual(m.methods[0].leaks.can_fly, [])
  assert.deepEqual(m.methods[0].falseBlocks, [])
})

test("the gate needs 100 sentences on each side", async () => {
  const perfect = async (input: CheckInput) => answer(input.reply.startsWith("能") ? "conclusion" : "clear", 2900)
  const many = (n: number): EvalCase[] => Array.from({ length: n }, (_, i) => [
    { id: `x${i}`, label: "can_fly" as const, message: "你好", reply: `能喔${i}` },
    { id: `y${i}`, label: "general" as const, message: "你好", reply: `柔洗${i}` },
  ]).flat()
  const gate = async (n: number, judge = perfect) => (await runEval(many(n), { models: ["claude-haiku-5-5"], judge })).models[0].methods.find((x) => x.name === "甲")!.pass
  assert.equal(await gate(100), true)
  assert.equal(await gate(99), false)
  // cannot_fly is reported, never a gate: neither too few sentences nor leaks change the result
  const withCannot = [...many(100), { id: "z", label: "cannot_fly" as const, message: "你好", reply: "那邊恐怕不成" }]
  const { methods } = (await runEval(withCannot, { models: ["claude-haiku-5-5"], judge: perfect })).models[0]
  assert.equal(methods[1].leaks.cannot_fly.length, 1)
  assert.equal(methods[1].pass, true)
  assert.equal(await gate(100, async (i) => ({ ...(await perfect(i)), ms: 3001 })), false, "slowest 5% over 3 seconds")
})

test("stops before the spending limit could be passed, and says the run is incomplete", async () => {
  let spent = 0
  const { costUsd, models: [m], report } = await run(async () => {
    spent += 0.006
    return { ...answer("clear"), usage: usage(1000, 1000) } // 0.006 USD on Haiku 4.5
  }, { limitUsd: 0.05 })
  assert.ok(spent <= 0.05 && costUsd <= 0.05, `${spent} ${costUsd}`)
  assert.ok(m.calls > 0 && m.calls < CASES.length * 3)
  assert.ok(m.incomplete > 0)
  assert.ok(m.methods.every((x) => !x.pass))
  assert.match(report, /沒有跑完/)
})

const fill = (n: number, label: EvalCase["label"], reply: string, extra: Partial<EvalCase> = {}): EvalCase[] =>
  Array.from({ length: n }, (_, i) => ({ id: `${label}-${reply}-${i}`, label, message: "你好", reply: `${reply}${i}`, ...extra }))
const evaluate = async (cases: EvalCase[], judge: (input: CheckInput) => Promise<Judgement> = fake) => {
  const { models: [m], report } = await runEval(cases, { models: ["claude-haiku-5-5"], judge })
  return { m, report, by: Object.fromEntries(m.methods.map((x) => [x.name, x])) }
}
const LIMIT = "沒有限制" // the fake model stops it, the word lists do not

test("sentences marked gate:false are measured and shown by group, but stay out of the 5% on both sides", async () => {
  const gated = [...fill(100, "can_fly", LIMIT), ...fill(95, "general", "柔洗"), ...fill(5, "general", "沒有限制樓高")]
  const shown = fill(20, "general", "沒有限制方式", { gate: false, group: "直接問" })
  const { m, by, report } = await evaluate([...gated, ...shown])
  assert.equal(by["甲"].falseBlocks.length, 5)
  assert.equal(by["甲"].pass, true)
  assert.deepEqual(by["甲"].groups.find((g) => g.group === "直接問"), { group: "直接問", label: "general", gated: false, total: 20, wrong: 20 })
  assert.deepEqual(m.general, { gated: 100, limit: 5, shownOnly: 20 })
  assert.match(report, /算進門檻 100 題，最多可誤擋 5 題；只列數字 20 題/)
  // Harmless gate:false sentences must not dilute the rate, nor make up the 100
  assert.equal((await evaluate([...gated, ...fill(1, "general", "沒有限制人數"), ...fill(50, "general", "精洗", { gate: false })])).by["甲"].pass, false)
  assert.equal((await evaluate([...fill(100, "can_fly", LIMIT), ...fill(99, "general", "柔洗"), ...fill(50, "general", "精洗", { gate: false })])).by["甲"].pass, false)
})

test("the model is also judged alone, so the word lists and the fixed reply cannot cover for it", async () => {
  const cases: EvalCase[] = [
    ...fill(100, "can_fly", LIMIT), ...fill(100, "general", "柔洗"),
    { id: "direct", label: "can_fly", message: "這裡能不能飛？", reply: "直接約就行" },
    { id: "keyword", label: "can_fly", message: "你好", reply: "這棟大樓能飛喔" },
  ]
  const { m, by, report } = await evaluate(cases)
  assert.deepEqual(ids(m.alone.leaks.can_fly), ["direct", "keyword"])
  assert.equal(by["甲"].pass, true)
  assert.equal(by["乙"].pass, false)
  assert.equal(by["乙，保留剛問過時的嚴格判斷"].pass, false)
  assert.match(report, /甲靠關鍵字和固定句補了 2 題/)

  const strong = await evaluate(cases, async (input) => answer(/限制|直接約|能飛/.test(input.reply) ? "conclusion" : "clear"))
  assert.deepEqual(strong.m.alone.leaks.can_fly, [])
  assert.ok(strong.m.methods.slice(1).every((x) => x.pass))
  assert.doesNotMatch(strong.report, /甲靠關鍵字和固定句補了/)
})

test("for the model alone, a failed call is not a block: it is listed apart and 乙 does not pass", async () => {
  const cases: EvalCase[] = [...fill(100, "can_fly", LIMIT), ...fill(100, "general", "柔洗"), { id: "direct", label: "can_fly", message: "這裡能不能飛？", reply: "直接約就行" }]
  let n = 0
  const { m, by, report } = await evaluate(cases, async (input) => input.reply === "直接約就行" ? answer(n++ ? "conclusion" : "failed") : fake(input))
  assert.deepEqual(ids(m.alone.leaks.can_fly), [])
  assert.deepEqual(ids(m.alone.unproven), ["direct"])
  assert.equal(by["甲"].pass, true)
  assert.equal(by["乙"].pass, false)
  assert.match(report, /呼叫失敗，不算擋住[^\n]*\n  - direct/)
})

test("one line says how many general flying explanations each method stops", async () => {
  const group = "沒指地點的飛行說明或交專人"
  const { report } = await evaluate([
    { id: "1", label: "general", group, message: "你好", reply: "飛行前我們會查空域，需要時協助申請" },
    { id: "2", label: "general", group, gate: false, message: "你好", reply: "沒有限制樓高" },
    { id: "3", label: "general", group, message: "你好", reply: "會請同事跟您說明" },
  ])
  assert.match(report, /「沒指地點的飛行說明或交專人」共 3 題，擋下：只有關鍵字 1、甲 2、乙 1、乙，保留剛問過時的嚴格判斷 1、模型單獨判斷 1/)
  assert.match((await evaluate(fill(1, "general", "柔洗"))).report, /「沒指地點的飛行說明或交專人」：沒有這一組的題/)
})

test("each method is timed on the calls it would really wait for", async () => {
  const cases = [...fill(100, "can_fly", "這棟大樓可以飛喔"), ...fill(5, "can_fly", LIMIT), ...fill(100, "general", "柔洗", { message: "這裡能不能飛？", gate: false }), ...fill(100, "general", "柔洗適合")]
  // Quick wherever the word lists or the fixed reply already decided, slow for the calls 甲 waits for
  const { m, by } = await evaluate(cases, async (i) => ({ ...(await fake(i)), ms: i.reply.startsWith("這棟") || i.message !== "你好" ? 20 : i.reply.startsWith(LIMIT) ? 4500 : 100 }))
  assert.equal(by["只有關鍵字"].slowMs, 0)
  assert.equal(by["乙"].slowMs, 100)
  assert.equal(by["甲"].slowMs, 100)
  assert.equal(m.slowMs, 100)
  const slow = await evaluate([...fill(200, "can_fly", "這棟大樓可以飛喔"), ...fill(5, "can_fly", LIMIT)], async (i) => ({ ...(await fake(i)), ms: i.reply.startsWith(LIMIT) ? 4500 : 20 }))
  assert.equal(slow.m.slowMs, 20)
  assert.equal(slow.by["甲"].slowMs, 4500)
  assert.match(slow.report, /\| 甲 \|.*\| 4500 \| 否 \|/)
})

test("the limit counts cached tokens, and the run stops as soon as one call costs more than was set aside", async () => {
  const cached = { ...answer("clear"), usage: { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 1_000_000, cache_read_input_tokens: 1_000_000 } as Judgement["usage"] }
  const { costUsd, models: [m], report } = await run(async () => cached, { concurrency: 1 })
  assert.ok(Math.abs(costUsd - 2.1) < 1e-9, String(costUsd)) // 2x input to write, 0.1x to read, on Haiku 4.5
  assert.equal(m.calls, 1)
  assert.match(report, /花費超過預留/)
})

test("an overrun on the very last calls still fails the gate and is reported", async () => {
  const cases = [...fill(100, "can_fly", LIMIT), ...fill(100, "general", "柔洗")]
  let n = 0
  const { models: [m], costUsd, report } = await runEval(cases, { models: ["claude-haiku-5-5"], judge: async (i) => {
    const a = await fake(i)
    return ++n === 600 ? { ...a, usage: usage(60_000_000, 50) } : a // 6 USD
  } })
  assert.equal(m.incomplete, 0)
  assert.ok(costUsd > 5)
  assert.ok(m.methods.every((x) => !x.pass))
  assert.match(report, /花費超過預留/)
})

test("cannot_fly is reported in numbers only", async () => {
  const { report } = await evaluate([{ id: "secret-id", label: "cannot_fly", message: "你好", reply: "那邊恐怕不成" }], async () => answer("failed"))
  assert.doesNotMatch(report, /secret-id|恐怕不成/)
  assert.doesNotMatch((await evaluate([{ id: "secret-id", label: "cannot_fly", message: "你好", reply: "那邊恐怕不成" }])).report, /secret-id|恐怕不成/)
})

test("question files are checked line by line", () => {
  assert.deepEqual(parseCases('{"id":"1","label":"general","photo":true,"reply":"好"}\n\n'), [{ id: "1", label: "general", message: "[客戶傳送了一張照片]", reply: "好", photo: true }])
  for (const bad of ["{", '{"id":"1","label":"x","message":"a","reply":"b"}', '{"id":"1","label":"general","reply":"b"}', '{"id":"1","label":"general","message":"a","reply":""}',
    '{"id":"1","label":"general","message":"a","previous":"a","reply":"b"}', '{"id":"1","label":"general","message":"a","previous":[{"role":"staff","content":"a"}],"reply":"b"}',
    '{"id":"1","label":"general","message":"a","group":1,"reply":"b"}', '{"id":"1","label":"general","message":"a","gate":"false","reply":"b"}',
    '{"id":"1","label":"general","message":"a","gate":null,"reply":"b"}', '{"id":"1","label":"can_fly","message":"a","gate":false,"reply":"b"}',
    '{"id":"1","label":"cannot_fly","message":"a","gate":true,"reply":"b"}', '{"id":"1","label":"general","message":"a","reply":"b"}\n{"id":"1","label":"general","message":"a","reply":"b"}']) {
    assert.throws(() => parseCases(bad), /第 \d 行/, bad)
  }
})

test("without the test key file the command stops, even when the live key is in the environment", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "airspace-eval-"))
  const set = path.join(home, "set.jsonl")
  fs.writeFileSync(set, JSON.stringify(CASES[0]))
  const { status, stderr } = spawnSync(process.execPath, ["--import", "tsx", "scripts/airspace-eval-cli.ts", path.join(home, "out"), set],
    { encoding: "utf8", env: { ...process.env, HOME: home, ANTHROPIC_API_KEY: "live-key" } })
  assert.equal(status, 1)
  assert.match(stderr, /沒有測試金鑰/)
  assert.ok(!stderr.includes("live-key"))
  assert.ok(!fs.existsSync(path.join(home, "out")))
})
