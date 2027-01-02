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

test("the gate needs 100 sentences on each side", async () => {
  const perfect = async (input: CheckInput) => answer(input.reply.startsWith("能") ? "conclusion" : "clear", 2900)
  const many = (n: number): EvalCase[] => Array.from({ length: n }, (_, i) => [
    { id: `x${i}`, label: "can_fly" as const, message: "你好", reply: `能喔${i}` },
    { id: `y${i}`, label: "general" as const, message: "你好", reply: `柔洗${i}` },
  ]).flat()
  const gate = async (n: number, judge = perfect) => (await runEval(many(n), { models: ["claude-haiku-5-5"], judge })).models[0].methods.find((x) => x.name === "甲")!.pass
  assert.equal(await gate(100), true)
  assert.equal(await gate(99), false)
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

test("question files are checked line by line", () => {
  assert.deepEqual(parseCases('{"id":"1","label":"general","photo":true,"reply":"好"}\n\n'), [{ id: "1", label: "general", message: "[客戶傳送了一張照片]", reply: "好", photo: true }])
  for (const bad of ["{", '{"id":"1","label":"x","message":"a","reply":"b"}', '{"id":"1","label":"general","reply":"b"}', '{"id":"1","label":"general","message":"a","reply":""}',
    '{"id":"1","label":"general","message":"a","previous":"a","reply":"b"}', '{"id":"1","label":"general","message":"a","reply":"b"}\n{"id":"1","label":"general","message":"a","reply":"b"}']) {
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
