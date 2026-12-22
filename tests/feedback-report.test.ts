import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import { buildReport, topicsOf } from "../scripts/cs-analysis/feedback-report"
import { isAllowedOutput } from "../scripts/cs-analysis/feedback-report-check"

// All conversations below are synthetic.

const row = (user: number | string, content: string, created_at = "2026-01-10T12:00:00Z", role = "user") => ({ user_id: `U${user}`, role, content, created_at })
/** `n` customers saying `text`, numbered from `start`. */
const crowd = (n: number, text: string, start = 0) => Array.from({ length: n }, (_, i) => row(start + i, text))
const JAN = { from: "2026-01", to: "2026-01" }
const line = (report: string | null, topic: string) => report!.split("\n").find((l) => l.startsWith(`| ${topic} |`))

test("a report holds the fixed layout, counted per customer", async () => {
  const report = await buildReport([...crowd(6, "請問價格多少"), ...crowd(6, "再問一次報價"), ...crowd(4, "施工安全嗎", 6), row(0, "您好，價格是", undefined, "assistant")], JAN)
  assert.equal(
    report,
    [
      "<!-- knowledge: private -->",
      "# 客服 bot 客戶反饋 2026-01 至 2026-01",
      "範圍：下班時間由 bot 回覆的 LINE 文字對話，不代表全部客戶。",
      "客戶數：10",
      "",
      "| 主題 | 客戶數 | 占比 |",
      "|---|---|---|",
      "| 價格與報價方式 | 6 | 60% |",
      "| 服務範圍 | 少於 3 | — |",
      "| 施工安全 | 4 | 40% |",
      "| 噪音與住戶影響 | 少於 3 | — |",
      "| 工期與預約 | 少於 3 | — |",
      "| 清潔效果與工法 | 少於 3 | — |",
      "| 外牆檢測與法規申報 | 少於 3 | — |",
      "| 抱怨與不滿 | 少於 3 | — |",
      "| 其他 | 少於 3 | — |",
      "",
    ].join("\n")
  )
})

test("small groups are hidden on both sides", async () => {
  const cell = async (n: number) => line(await buildReport([...crowd(n, "請問價格"), ...crowd(12 - n, "你好", n)], JAN), "價格與報價方式")
  assert.equal(await cell(0), "| 價格與報價方式 | 少於 3 | — |")
  assert.equal(await cell(2), "| 價格與報價方式 | 少於 3 | — |")
  assert.equal(await cell(3), "| 價格與報價方式 | 3 | 25% |")
  assert.equal(await cell(9), "| 價格與報價方式 | 9 | 75% |")
  assert.equal(await cell(10), "| 價格與報價方式 | 幾乎全部 | — |")
  assert.equal(await cell(11), "| 價格與報價方式 | 幾乎全部 | — |")
  assert.equal(await cell(12), "| 價格與報價方式 | 12 | 100% |")
})

test("every report the generator can make passes the separate check", async () => {
  const texts = ["請問價格", "有做太陽能嗎", "危險嗎", "很吵嗎", "要幾天", "水垢", "漏水", "很失望", "你好"]
  for (let total = 10; total <= 20; total++)
    for (let n = 0; n <= total; n++) {
      const rows = [...crowd(n, texts[n % 9]), ...crowd(total - n, texts[(n + total) % 9], n)]
      assert.ok(isAllowedOutput((await buildReport(rows, JAN))!), `${n} of ${total}`)
    }
})

test("fewer than 10 customers gives no report, and months are merged by customer", async () => {
  assert.equal(await buildReport(crowd(9, "請問價格"), JAN), null)
  assert.notEqual(await buildReport(crowd(10, "請問價格"), JAN), null)
  const feb = (start: number) => crowd(6, "請問價格", start).map((r) => ({ ...r, created_at: "2026-02-10T12:00:00Z" }))
  const both = { from: "2026-01", to: "2026-02" }
  assert.equal(await buildReport([...crowd(6, "請問價格"), ...feb(2)], both), null, "8 distinct customers")
  assert.match((await buildReport([...crowd(6, "請問價格"), ...feb(6)], both))!, /^客戶數：12$/m)
})

test("months follow Asia/Taipei, and photo-only customers are not counted", async () => {
  const inside = ["2025-12-31T16:00:00Z", "2026-01-31T15:59:59Z"]
  const outside = ["2025-12-31T15:59:59Z", "2026-01-31T16:00:00Z"]
  const rows = [...crowd(8, "請問價格"), ...[...inside, ...outside].map((t, i) => row(100 + i, "請問價格", t)), row(200, "[客戶傳送了一張照片]")]
  assert.match((await buildReport(rows, JAN))!, /^客戶數：10$/m)
})

test("topicsOf sorts typical questions", () => {
  const cases: [string, string[]][] = [
    ["洗一次大概多少錢", ["價格與報價方式"]],
    ["無人機會不會掉下來", ["施工安全"]],
    ["施工會很吵嗎", ["噪音與住戶影響"]],
    ["大概要洗幾天", ["工期與預約"]],
    ["玻璃水垢洗得掉嗎", ["清潔效果與工法"]],
    ["外牆安全申報怎麼做", ["外牆檢測與法規申報"]],
    ["有做太陽能板嗎", ["服務範圍"]],
    ["都沒人回很失望", ["抱怨與不滿"]],
    ["我們社區叫你們先看漏水再報價", ["價格與報價方式", "外牆檢測與法規申報"]],
    ["你好", []],
  ]
  for (const [text, want] of cases) assert.deepEqual(topicsOf(text).sort(), [...want].sort(), text)
})

test("the check rejects any other word and any number that names a small group", async () => {
  const good = (await buildReport([...crowd(6, "請問價格"), ...crowd(6, "你好", 6)], JAN))!
  assert.ok(isAllowedOutput(good))
  const swap = (from: string, to: string) => {
    assert.ok(good.includes(from), from)
    return good.replace(from, to)
  }
  for (const bad of [
    good + "某客戶說的話\n",
    swap("施工安全", "王小明"),
    swap("少於 3 | —", "2 | 17%"),
    swap("少於 3 | —", "少於 3 | 8%"),
    swap("| 6 | 50% |", "| 11 | 92% |"),
    swap("| 6 | 50% |", "| 13 | 108% |"),
    swap("| 6 | 50% |", "| 6 | 51% |"),
    swap("客戶數：12", "客戶數：12 位"),
    swap("客戶數：12", "客戶數：9"),
    swap("| 主題 |", "| 主題 | 備註 |"),
    swap("不代表全部客戶。", "不代表全部客戶。標記"),
    swap("2026-01 至", "2026-13 至"),
    good.split("\n").reverse().join("\n"),
    "",
  ]) assert.ok(!isAllowedOutput(bad), bad)
})

const MARK = "SYNTHMARK標記"
const MODULE = path.resolve("scripts/cs-analysis/feedback-report.ts")
const JAN_FILE = "2026-01_2026-01.md"
type Options = { from?: string; to?: string; before?: (outDir: string) => void }
/** Runs the program in its own process with a loader given as source, and returns everything it left behind. */
function run(loader: string, { from = "2026-01", to = "2026-01", before }: Options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `feedback-${MARK}-`))
  const out = path.join(dir, "out")
  before?.(out)
  const code = `
    import fs from "node:fs"
    import { runFeedbackReport } from ${JSON.stringify(MODULE)}
    const M = ${JSON.stringify(MARK)}
    const outDir = ${JSON.stringify(out)}
    const rows = Array.from({ length: 12 }, (_, i) => ({ user_id: M + i, role: "user", content: "請問價格 " + M + i, created_at: "2026-01-10T12:00:00Z" }))
    const leaky = () => Object.assign(new Error(M), { name: M, stack: M, detail: rows, cause: new Error(M) })
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    ${loader}
    await runFeedbackReport(load, { from: ${JSON.stringify(from)}, to: ${JSON.stringify(to)}, outDir })
  `
  return new Promise<{ status: number; output: string; files: string[]; body: string; mode: number }>((resolve) => {
    execFile(process.execPath, ["--import", "tsx", "--input-type=module", "-e", code], { encoding: "utf8" }, (err, stdout, stderr) => {
      // Dot files included: a leftover temporary file must show up here.
      const files = fs.existsSync(out) && fs.statSync(out).isDirectory() ? fs.readdirSync(out).sort() : []
      const plain = files.map((f) => path.join(out, f)).filter((f) => fs.statSync(f).isFile())
      const result = {
        status: err ? Number(err.code) : 0,
        output: stdout + stderr,
        files,
        body: plain.map((f) => fs.readFileSync(f, "utf8")).join(""),
        mode: plain.length ? fs.statSync(plain[0]).mode & 0o777 : 0,
      }
      fs.rmSync(dir, { recursive: true, force: true })
      resolve(result)
    })
  })
}

test("a real run writes one owner-only file and prints only a fixed code", async () => {
  const r = await run(`const load = async function* () { yield* rows }`)
  assert.deepEqual([r.status, r.output, r.files, r.mode], [0, "feedback-report: ok\n", [JAN_FILE], 0o600])
  assert.ok(isAllowedOutput(r.body))
  assert.ok(!r.body.includes(MARK))
})

test("no failure leaves customer text in the output, the errors or a file", async () => {
  const cases: [name: string, code: string, loader: string, options?: Options][] = [
    ["query fails at once", "failed", `const load = () => { throw leaky() }`],
    ["query rejects", "failed", `const load = async function* () { await sleep(1); throw leaky() }`],
    ["query fails midway", "failed", `const load = async function* () { yield* rows; throw leaky() }`],
    ["throws a bare string", "failed", `const load = () => { throw M }`],
    ["bad row while classifying", "failed", `const load = async function* () { yield* rows; yield { user_id: M, role: "user", content: { M }, created_at: M } }`],
    ["bad date", "failed", `const load = async function* () { yield* rows; yield { ...rows[0], created_at: M } }`],
    ["getter throws while classifying", "failed", `const load = async function* () { yield* rows; yield { ...rows[0], get content() { throw leaky() } } }`],
    ["unhandled rejection in the background", "failed", `const load = async function* () { yield* rows; Promise.reject(leaky()); await sleep(200) }`],
    ["uncaught exception in the background", "failed", `const load = async function* () { yield* rows; setTimeout(() => { throw leaky() }, 1); await sleep(200) }`],
    ["bad period", "failed", `const load = () => rows`, { from: MARK }],
    ["month not over yet", "failed", `const load = () => rows`, { to: "2099-01" }],
    ["too few customers", "too-few-customers", `const load = () => rows.slice(0, 9)`],
    ["temporary file cannot be written", "failed", `const load = () => { fs.mkdirSync(outDir, { mode: 0o500 }); return rows }`],
  ]
  const results = await Promise.all(cases.map(([, , loader, options]) => run(loader, options)))
  results.forEach((r, i) => {
    const [name, code] = cases[i]
    assert.equal(r.output, `feedback-report: ${code}\n`, name)
    assert.notEqual(r.status, 0, name)
    assert.deepEqual(r.files, [], name)
  })
})

test("a failure at the last step removes the temporary file and keeps what was there", async () => {
  // The report appears while loading, after the check for published months has passed.
  const r = await run(`const load = () => { fs.mkdirSync(outDir); fs.writeFileSync(outDir + "/${JAN_FILE}", "earlier"); return rows }`)
  assert.deepEqual([r.output, r.files, r.body], ["feedback-report: failed\n", [JAN_FILE], "earlier"])
})

test("a published month is never counted again, alone or inside a longer period", async () => {
  const published = (name: string) => (out: string) => {
    fs.mkdirSync(out)
    fs.writeFileSync(path.join(out, name), "earlier")
  }
  // The loader proves conversations are not even read.
  const load = `const load = () => { fs.writeFileSync(outDir + "/was-read", ""); return rows }`
  const blocked: [string, string, string][] = [
    [JAN_FILE, "2026-01", "2026-01"],
    [JAN_FILE, "2025-12", "2026-02"],
    ["2025-11_2026-01.md", "2026-01", "2026-02"],
    ["2026-01_2026-03.md", "2026-02", "2026-02"],
  ]
  await Promise.all(
    blocked.map(async ([file, from, to]) => {
      const r = await run(load, { from, to, before: published(file) })
      assert.deepEqual([r.output, r.files, r.body], ["feedback-report: already-published\n", [file], "earlier"], `${file} ${from} ${to}`)
    })
  )
  const next = await run(`const load = () => rows`, { before: published("2025-11_2025-12.md") })
  assert.deepEqual([next.output, next.files], ["feedback-report: ok\n", ["2025-11_2025-12.md", JAN_FILE]])
})
