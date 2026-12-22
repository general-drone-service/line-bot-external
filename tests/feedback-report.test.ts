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
      assert.ok(isAllowedOutput((await buildReport(rows, JAN))!, JAN.from, JAN.to), `${n} of ${total}`)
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
  const allowed = (text: string, from = JAN.from, to = JAN.to) => isAllowedOutput(text, from, to)
  assert.ok(allowed(good))
  assert.ok(!allowed(good, "2026-01", "2026-02"), "title and file name must cover the same months")
  assert.ok(!allowed(good.replace("2026-01 至 2026-01", "2026-02 至 2026-01"), "2026-02", "2026-01"), "reversed period")
  const allHidden = good.replace(/\| 6 \| 50% \|/g, "| 少於 3 | — |")
  assert.ok(allowed(allHidden))
  assert.ok(!allowed(allHidden.replace("客戶數：12", `客戶數：${"9".repeat(350)}`)), "impossible total")
  assert.ok(!allowed(allHidden.replace("客戶數：12", "客戶數：0012")), "padded total")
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
  ]) assert.ok(!allowed(bad), bad)
})

const MARK = "SYNTHMARK標記"
const MODULE = path.resolve("scripts/cs-analysis/feedback-report.ts")
const JAN_FILE = "2026-01_2026-01.md"
const LEDGER = "published.txt"
type Options = { from?: string; to?: string; first?: boolean; before?: (outDir: string) => void; node?: string[]; out?: string }
/** Runs the program in its own process with a loader given as source, and returns everything it left behind. */
function run(loader: string, { from = "2026-01", to = "2026-01", first = true, before, node = [], out: shared }: Options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `feedback-${MARK}-`))
  const out = shared ?? path.join(dir, "out")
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
    runFeedbackReport(load, { from: ${JSON.stringify(from)}, to: ${JSON.stringify(to)}, outDir, firstReport: ${first} })
  `
  return new Promise<{ status: number; output: string; files: string[]; body: string; modes: number[] }>((resolve) => {
    execFile(process.execPath, [...node, "--import", "tsx", "--input-type=module", "-e", code], { encoding: "utf8" }, (err, stdout, stderr) => {
      // Dot files included: a leftover lock or temporary file must show up here.
      const files = fs.existsSync(out) && fs.statSync(out).isDirectory() ? fs.readdirSync(out).sort() : []
      const plain = files.map((f) => path.join(out, f)).filter((f) => fs.statSync(f).isFile())
      const result = {
        status: err ? Number(err.code) : 0,
        output: stdout + stderr,
        files,
        body: plain.map((f) => fs.readFileSync(f, "utf8")).join("|"),
        modes: plain.map((f) => fs.statSync(f).mode & 0o777),
      }
      fs.rmSync(dir, { recursive: true, force: true })
      resolve(result)
    })
  })
}
/** A folder where `names` were published, listed in the ledger unless `ledger` says otherwise. */
const published = (names: string[], ledger = names) => (out: string) => {
  fs.mkdirSync(out)
  for (const n of names) fs.writeFileSync(path.join(out, n), "earlier")
  fs.writeFileSync(path.join(out, LEDGER), ledger.map((n) => n + "\n").join(""))
}
/** Leaves a file behind if conversations are read at all. */
const READS = `const load = () => { fs.writeFileSync(outDir + "/was-read", ""); return rows }`

test("a real run writes the report and the ledger for the owner only, and prints only a fixed code", async () => {
  const r = await run(`const load = async function* () { yield* rows }`)
  assert.deepEqual([r.status, r.output, r.files, r.modes], [0, "feedback-report: ok\n", [JAN_FILE, LEDGER], [0o600, 0o600]])
  const [report, ledger] = r.body.split(/\|(?=2026-01_)/)
  assert.ok(isAllowedOutput(report, JAN.from, JAN.to))
  assert.equal(ledger, `${JAN_FILE}\n`)
  assert.ok(!r.body.includes(MARK))
})

test("no failure leaves customer text in the output, the errors or a file", async () => {
  const late = `const load = async function* () { yield* rows; setTimeout(() => Promise.reject(leaky()), 20) }`
  const cases: [name: string, code: string, loader: string, options?: Options][] = [
    ["query fails at once", "failed", `const load = () => { throw leaky() }`],
    ["query rejects", "failed", `const load = async function* () { await sleep(1); throw leaky() }`],
    ["query fails midway", "failed", `const load = async function* () { yield* rows; throw leaky() }`],
    ["throws a bare string", "failed", `const load = () => { throw M }`],
    ["bad row while classifying", "failed", `const load = async function* () { yield* rows; yield { user_id: M, role: "user", content: { M }, created_at: M } }`],
    ["bad date", "failed", `const load = async function* () { yield* rows; yield { ...rows[0], created_at: M } }`],
    ["getter throws while classifying", "failed", `const load = async function* () { yield* rows; yield { ...rows[0], get content() { throw leaky() } } }`],
    ["unhandled rejection while loading", "failed", `const load = async function* () { yield* rows; Promise.reject(leaky()); await sleep(200) }`],
    ["uncaught exception while loading", "failed", `const load = async function* () { yield* rows; setTimeout(() => { throw leaky() }, 1); await sleep(200) }`],
    ["rejection after the last row", "failed", late],
    ["rejection after the last row, warn mode", "failed", late, { node: ["--unhandled-rejections=warn"] }],
    ["exception after the last row", "failed", `const load = async function* () { yield* rows; setTimeout(() => { throw leaky() }, 20) }`],
    ["bad period", "failed", `const load = () => rows`, { from: MARK }],
    ["month not over yet", "failed", `const load = () => rows`, { to: "2099-01" }],
    ["too few customers", "too-few-customers", `const load = () => rows.slice(0, 9)`],
    ["loader tries to change the period", "failed", `const load = (p) => { p.to = "2026-02"; return rows }`],
    ["temporary file cannot be written", "failed", `const load = () => { fs.mkdirSync(outDir + "/.lock/report"); return rows }`],
    ["ledger cannot be replaced", "failed", `const load = () => { fs.mkdirSync(outDir + "/.lock/ledger"); return rows }`],
  ]
  const results = await Promise.all(cases.map(([, , loader, options]) => run(loader, options)))
  results.forEach((r, i) => {
    const [name, code] = cases[i]
    assert.equal(r.output, `feedback-report: ${code}\n`, name)
    assert.notEqual(r.status, 0, name)
    assert.deepEqual(r.files, [], name)
  })
})

test("a failure at the last step removes the new report and keeps what was there", async () => {
  const [taken, noLedger] = await Promise.all([
    // The report appears while loading, after the history check has passed.
    run(`const load = () => { fs.writeFileSync(outDir + "/${JAN_FILE}", "earlier"); return rows }`),
    // Replacing the ledger fails once the report is already in place.
    run(`const load = () => { fs.renameSync = () => { throw leaky() }; return rows }`, { first: false, before: published(["2025-12_2025-12.md"]) }),
  ])
  assert.deepEqual([taken.output, taken.files, taken.body], ["feedback-report: failed\n", [JAN_FILE], "earlier"])
  assert.deepEqual([noLedger.output, noLedger.files, noLedger.body], ["feedback-report: failed\n", ["2025-12_2025-12.md", LEDGER], "earlier|2025-12_2025-12.md\n"])
})

test("a run stops before reading unless the next month follows an intact record", async () => {
  const feb = "2026-02_2026-02.md"
  const cases: [name: string, code: string, options: Options][] = [
    ["same month", "already-published", { before: published([JAN_FILE]) }],
    ["longer period around it", "already-published", { from: "2025-12", to: "2026-02", before: published([JAN_FILE]) }],
    ["partial overlap", "already-published", { to: "2026-02", before: published(["2025-11_2026-01.md"]) }],
    ["month inside a longer one", "already-published", { from: "2026-02", to: "2026-02", before: published(["2026-01_2026-03.md"]) }],
    ["a month is skipped", "history-mismatch", { from: "2026-03", to: "2026-03", before: published([JAN_FILE]) }],
    ["last report deleted", "history-mismatch", { from: "2026-02", to: "2026-02", before: published([JAN_FILE], [JAN_FILE, feb]) }],
    ["earlier report deleted", "history-mismatch", { from: "2026-03", to: "2026-03", before: published([feb], [JAN_FILE, feb]) }],
    ["report not in the ledger", "history-mismatch", { from: "2026-03", to: "2026-03", before: published([JAN_FILE, feb], [JAN_FILE]) }],
    ["ledger skips a month", "history-mismatch", { from: "2026-02", to: "2026-02", before: published(["2025-11_2025-11.md", JAN_FILE]) }],
    ["ledger edited", "history-mismatch", { from: "2026-02", to: "2026-02", before: published([JAN_FILE], [JAN_FILE, MARK]) }],
    ["ledger emptied", "history-mismatch", { before: published([], []) }],
    ["ledger deleted", "history-mismatch", { from: "2026-02", to: "2026-02", before: (out) => { published([JAN_FILE])(out); fs.rmSync(path.join(out, LEDGER)) } }],
    ["another run holds the lock", "busy", { before: (out) => { published(["2025-12_2025-12.md"])(out); fs.mkdirSync(path.join(out, ".lock")) } }],
  ]
  await Promise.all(
    cases.map(async ([name, code, options]) => {
      let kept: string[] = []
      const before = (out: string) => { options.before!(out); kept = fs.readdirSync(out).sort() }
      const r = await run(READS, { first: false, ...options, before })
      assert.deepEqual([r.output, r.files], [`feedback-report: ${code}\n`, kept], name)
    })
  )
  const [noFolder, firstAgain] = await Promise.all([run(READS, { first: false }), run(READS, { from: "2026-02", to: "2026-02", before: published([JAN_FILE]) })])
  assert.deepEqual([noFolder.output, noFolder.files], ["feedback-report: history-mismatch\n", []], "folder moved away")
  assert.deepEqual([firstAgain.output, firstAgain.files], ["feedback-report: history-mismatch\n", [JAN_FILE, LEDGER]], "firstReport twice")
})

test("the month after the last report is published and added to the ledger", async () => {
  const r = await run(`const load = () => rows`, { first: false, before: published(["2025-11_2025-12.md"]) })
  assert.deepEqual([r.output, r.files], ["feedback-report: ok\n", ["2025-11_2025-12.md", JAN_FILE, LEDGER]])
  assert.ok(r.body.endsWith(`2025-11_2025-12.md\n${JAN_FILE}\n`))
})

test("of two runs at once with overlapping months, only one reads and publishes", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "feedback-two-"))
  const out = path.join(dir, "out")
  published(["2025-12_2025-12.md"])(out)
  const slow = (tag: string) => `const load = async function* () { fs.writeFileSync(outDir + "/read-${tag}", ""); await sleep(1500); yield* rows }`
  try {
    const both = await Promise.all([run(slow("a"), { first: false, out }), run(slow("b"), { first: false, to: "2026-02", out })])
    assert.deepEqual(both.map((r) => r.output).sort(), ["feedback-report: busy\n", "feedback-report: ok\n"])
    const files = fs.readdirSync(out)
    assert.equal(files.filter((f) => f.startsWith("read-")).length, 1)
    assert.equal(files.filter((f) => f.startsWith("2026-01")).length, 1)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
