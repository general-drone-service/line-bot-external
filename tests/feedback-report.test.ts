import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import { buildReport, publishReport, topicsOf } from "../scripts/cs-analysis/feedback-report"
import { isAllowedOutput } from "../scripts/cs-analysis/feedback-report-check"

// All conversations below are synthetic.

const row = (user: number | string, content: string, created_at = "2026-01-10T12:00:00Z", role = "user") => ({ user_id: `U${user}`, role, content, created_at })
/** `n` customers saying `text`, numbered from `start`. */
const crowd = (n: number, text: string, start = 0) => Array.from({ length: n }, (_, i) => row(start + i, text))
const JAN = { from: "2026-01", to: "2026-01" }
const line = (report: string | null, topic: string) => report!.split("\n").find((l) => l.startsWith(`| ${topic} |`))

test("a report holds the fixed layout, counted per customer", () => {
  const report = buildReport([...crowd(6, "請問價格多少"), ...crowd(6, "再問一次報價"), ...crowd(4, "施工安全嗎", 6), row(0, "您好，價格是", undefined, "assistant")], JAN)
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

test("small groups are hidden on both sides", () => {
  const cell = (n: number) => line(buildReport([...crowd(n, "請問價格"), ...crowd(12 - n, "你好", n)], JAN), "價格與報價方式")
  assert.equal(cell(0), "| 價格與報價方式 | 少於 3 | — |")
  assert.equal(cell(2), "| 價格與報價方式 | 少於 3 | — |")
  assert.equal(cell(3), "| 價格與報價方式 | 3 | 25% |")
  assert.equal(cell(9), "| 價格與報價方式 | 9 | 75% |")
  assert.equal(cell(10), "| 價格與報價方式 | 幾乎全部 | — |")
  assert.equal(cell(11), "| 價格與報價方式 | 幾乎全部 | — |")
  assert.equal(cell(12), "| 價格與報價方式 | 12 | 100% |")
})

test("every report the generator can make passes the separate check", () => {
  const texts = ["請問價格", "有做太陽能嗎", "危險嗎", "很吵嗎", "要幾天", "水垢", "漏水", "很失望", "你好"]
  for (let total = 10; total <= 20; total++)
    for (let n = 0; n <= total; n++) {
      const rows = [...crowd(n, texts[n % 9]), ...crowd(total - n, texts[(n + total) % 9], n)]
      assert.ok(isAllowedOutput((buildReport(rows, JAN))!, JAN.from, JAN.to), `${n} of ${total}`)
    }
})

test("shares round to 0% and 100% in large months and still pass the check", () => {
  for (const [n, total, cell] of [[3, 600, "3 | 1%"], [3, 601, "3 | 0%"], [597, 600, "597 | 100%"], [596, 600, "596 | 99%"], [998, 1001, "998 | 100%"], [1001, 1001, "1001 | 100%"]] as const) {
    const report = buildReport([...crowd(n, "請問價格"), ...crowd(total - n, "你好", n)], JAN)!
    assert.equal(line(report, "價格與報價方式"), `| 價格與報價方式 | ${cell} |`)
    assert.ok(isAllowedOutput(report, JAN.from, JAN.to), cell)
  }
})

test("fewer than 10 customers gives no report, and months are merged by customer", () => {
  assert.equal(buildReport(crowd(9, "請問價格"), JAN), null)
  assert.notEqual(buildReport(crowd(10, "請問價格"), JAN), null)
  const feb = (start: number) => crowd(6, "請問價格", start).map((r) => ({ ...r, created_at: "2026-02-10T12:00:00Z" }))
  const both = { from: "2026-01", to: "2026-02" }
  assert.equal(buildReport([...crowd(6, "請問價格"), ...feb(2)], both), null, "8 distinct customers")
  assert.match((buildReport([...crowd(6, "請問價格"), ...feb(6)], both))!, /^客戶數：12$/m)
})

test("months follow Asia/Taipei, and photo-only customers are not counted", () => {
  const inside = ["2025-12-31T16:00:00Z", "2026-01-31T15:59:59Z"]
  const outside = ["2025-12-31T15:59:59Z", "2026-01-31T16:00:00Z"]
  const rows = [...crowd(8, "請問價格"), ...[...inside, ...outside].map((t, i) => row(100 + i, "請問價格", t)), row(200, "[客戶傳送了一張照片]")]
  assert.match((buildReport(rows, JAN))!, /^客戶數：10$/m)
})

test("only real timestamps with a zone are accepted, and the month is the one in Taipei", () => {
  const rowsAt = (at: string) => pipe([...crowd(9, "請問價格"), row("X", "請問價格", at)])
  const outcome = (at: string) => inProcess(() => rowsAt(at)).outcome
  // Ten customers only when the last one falls in January, Taipei time.
  const inJanuary = ["2026-01-31T15:59:59Z", "2026-01-31T15:59:59.999999+00:00", "2025-12-31T16:00:00Z", "2026-01-01T00:00:00+08:00", "2026-01-31T23:59:59+08:00", "2026-02-01T00:30:00+09:00", "2026-01-31T10:00:00-05:00"]
  const elsewhere = ["2026-01-31T16:00:00Z", "2026-02-01T00:00:00+08:00", "2025-12-31T23:59:59+08:00", "2026-01-31T11:00:00-05:00", "2024-02-29T12:00:00Z"]
  const refused = [
    "2026-01-31T16:30:00", "2026-01-31", "2026-01-31 16:30:00Z", "2026-01-31T16:30Z", "2026-01-31T16:30:00+0800", "2026-01-31T16:30:00+99:00", "Jan 31 2026 GMT", " 2026-01-31T12:00:00Z",
    "2026-02-30T12:00:00Z", "2026-02-29T12:00:00Z", "2026-04-31T12:00:00+08:00", "2026-13-01T12:00:00Z", "2026-01-00T12:00:00Z", "2026-01-31T24:00:00Z", "2026-01-31T12:60:00Z",
  ]
  for (const at of inJanuary) assert.equal(outcome(at), "ok", at)
  for (const at of elsewhere) assert.equal(outcome(at), "too-few-customers", at)
  for (const at of refused) assert.equal(outcome(at), "threw", at)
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

test("the check rejects any other word and any number that names a small group", () => {
  const good = (buildReport([...crowd(6, "請問價格"), ...crowd(6, "你好", 6)], JAN))!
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
const CLI = ["--import", "tsx", "scripts/cs-analysis/feedback-report-cli.ts"]
const JAN_FILE = "2026-01_2026-01.md"
const marked = Array.from({ length: 12 }, (_, i) => row(MARK + i, `請問價格 ${MARK}${i}\u2028第二行\n第三行`))
const pipe = (rows: unknown[], end: unknown = { end: true, rows: rows.length }) => [...rows, end].map((r) => JSON.stringify(r) + "\n").join("")

const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), `feedback-${MARK}-`))
/** Everything in the folder, dot files included: a leftover temporary file must show up here. */
const snapshot = (dir: string) => (fs.existsSync(dir) ? Object.fromEntries(fs.readdirSync(dir).sort().map((f) => [f, fs.readFileSync(path.join(dir, f), "utf8")])) : {})
/** Starts the real command; `output` is stdout and stderr together. */
function start(args: string[]) {
  const child = spawn(process.execPath, [...CLI, ...args])
  let output = ""
  child.stdout.on("data", (d) => (output += d))
  child.stderr.on("data", (d) => (output += d))
  child.stdin.on("error", () => {}) // the program may stop before it reads
  return { child, done: new Promise<{ status: number | null; output: string }>((resolve) => child.on("close", (status) => resolve({ status, output }))) }
}
/** Runs it on `input` with a new output folder. */
async function run(input: string | Buffer, { from = "2026-01", to = "2026-01" } = {}) {
  const dir = tempDir()
  try {
    const folder = path.join(dir, "out")
    const { child, done } = start([from, to, folder])
    child.stdin.end(input)
    const { status, output } = await done
    const mode = fs.existsSync(path.join(folder, JAN_FILE)) ? fs.statSync(path.join(folder, JAN_FILE)).mode & 0o777 : 0
    return { status, output, files: snapshot(folder), mode }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

test("a real run writes one owner-only report and prints only a fixed code", async () => {
  const r = await run(pipe(marked))
  assert.deepEqual([r.status, r.output, Object.keys(r.files), r.mode], [0, "feedback-report: ok\n", [JAN_FILE], 0o600])
  assert.ok(isAllowedOutput(r.files[JAN_FILE], JAN.from, JAN.to))
  assert.ok(!r.files[JAN_FILE].includes(MARK))
})

/** The same steps in this process, with `names` already in the folder. "threw" is what the command prints as "failed". */
function inProcess(read: (out: string) => string, { period = JAN, names = [] as string[] } = {}) {
  const dir = tempDir()
  try {
    const out = path.join(dir, "out")
    if (names.length) fs.mkdirSync(out)
    for (const n of names) fs.writeFileSync(path.join(out, n), "earlier")
    let outcome: string
    try {
      outcome = publishReport(() => read(out), period, out)
    } catch {
      outcome = "threw"
    }
    return { outcome, files: snapshot(out) }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

test("incomplete or malformed input publishes nothing", () => {
  const good = pipe(marked)
  const cases: [name: string, input: string][] = [
    ["empty", ""],
    ["no end line", marked.map((r) => JSON.stringify(r) + "\n").join("")],
    ["cut inside a row", good.slice(0, good.length / 2)],
    ["count too high", pipe(marked, { end: true, rows: 13 })],
    ["count too low", pipe(marked, { end: true, rows: 11 })],
    ["count as text", pipe(marked, { end: true, rows: "12" })],
    ["row after the end", good + JSON.stringify(marked[0]) + "\n"],
    ["two end lines", good + JSON.stringify({ end: true, rows: 13 }) + "\n"],
    ["blank line", good.replace("\n", "\n\n")],
    ["not JSON", MARK + "\n" + good],
    ["null row", pipe([...marked, null])],
    ["no customer", pipe([...marked, { ...marked[0], user_id: "" }])],
    ["unknown role", pipe([...marked, { ...marked[0], role: MARK }])],
    ["content not text", pipe([...marked, { ...marked[0], content: { MARK } }])],
    ["bad date", pipe([...marked, { ...marked[0], created_at: MARK }])],
    ["role in a list", pipe([...marked, { ...marked[0], role: ["user"] }])],
    ["missing field", pipe([...marked, { user_id: "U1", role: "user", content: "" }])],
    ["extra field in a row", pipe([...marked, { ...marked[0], note: MARK }])],
    ["row that also claims the end", pipe([...marked, { ...marked[0], end: true, rows: 12 }])],
    ["end line that carries a row", pipe(marked, { ...marked[0], end: true, rows: 12 })],
    ["end line in the middle", pipe([{ end: true, rows: 0 }, ...marked])],
    ["fractional count", pipe(marked, { end: true, rows: 12.5 })],
    ["list as a row", pipe([...marked, ["U1", "user", "", "2026-01-10T12:00:00Z"]])],
  ]
  for (const [name, input] of cases) assert.deepEqual(inProcess(() => input), { outcome: "threw", files: {} }, name)
  assert.deepEqual(inProcess(() => good, { period: { from: "2026-01", to: "2099-01" } }).outcome, "failed", "month not over yet")
})

test("a line must be exactly what JSON.stringify prints", () => {
  // Written by hand: JSON.stringify cannot produce these.
  const good = pipe(marked)
  const swap = (from: string, to: string) => {
    assert.ok(good.includes(from), from)
    return good.replace(from, to)
  }
  const cases: [name: string, input: string][] = [
    ["field twice in a row", swap('"role":"user"', '"role":"x","role":"user"')],
    ["field twice in the end line", swap('{"end":true', '{"end":false,"end":true')],
    ["count twice", swap('"rows":12', '"rows":11,"rows":12')],
    ["count that rounds to the right number", swap('"rows":12', '"rows":12.0000000000000001')],
    ["count as an exponent", swap('"rows":12', '"rows":1.2e1')],
    ["spaces", swap('{"end":true,', '{"end": true, ')],
    ["lower-case t and z", swap("2026-01-10T12:00:00Z", "2026-01-10t12:00:00z")],
  ]
  for (const [name, input] of cases) assert.deepEqual(inProcess(() => input), { outcome: "threw", files: {} }, name)
})

test("damaged UTF-8 fails instead of merging customers", async () => {
  const end = Buffer.from(JSON.stringify({ end: true, rows: 12 }) + "\n")
  const damaged = [0xff, 0xfe].map((byte) => {
    const line = Buffer.from(JSON.stringify(row("?", "請問價格")) + "\n")
    line[line.indexOf("?")] = byte
    return line
  })
  const tenRows = crowd(10, "請問價格").map((r) => Buffer.from(JSON.stringify(r) + "\n"))
  const r = await run(Buffer.concat([...tenRows, ...damaged, end]))
  assert.deepEqual([r.status, r.output, r.files], [1, "feedback-report: failed\n", {}])
})

test("a failing command prints a fixed code and none of the customer's text", async () => {
  const good = pipe(marked)
  const [notJson, cut, badMonth, few] = await Promise.all([run(MARK + "\n" + good), run(good.slice(0, good.length / 2)), run(good, { from: MARK }), run(pipe(marked.slice(0, 9)))])
  for (const r of [notJson, cut, badMonth]) assert.deepEqual([r.status, r.output, r.files], [1, "feedback-report: failed\n", {}])
  assert.deepEqual([few.status, few.output, few.files], [2, "feedback-report: too-few-customers\n", {}])
})

test("a run stops, leaving the folder alone, unless the next month follows the reports there", () => {
  const cases: [name: string, code: string, names: string[], from: string, to: string][] = [
    ["same month", "already-published", [JAN_FILE], "2026-01", "2026-01"],
    ["longer period around it", "already-published", [JAN_FILE], "2025-12", "2026-02"],
    ["partial overlap", "already-published", ["2025-11_2026-01.md"], "2026-01", "2026-02"],
    ["month inside a longer one", "already-published", ["2026-01_2026-03.md"], "2026-02", "2026-02"],
    ["month skipped", "history-mismatch", [JAN_FILE], "2026-03", "2026-03"],
    ["month before the first report", "history-mismatch", ["2026-02_2026-02.md"], "2026-01", "2026-01"],
    ["month before the first report, not adjacent", "history-mismatch", [JAN_FILE], "2025-10", "2025-11"],
    ["earlier report missing", "history-mismatch", ["2025-10_2025-10.md", "2025-12_2025-12.md"], "2026-01", "2026-01"],
    ["reports overlap", "history-mismatch", ["2025-10_2025-12.md", "2025-12_2025-12.md"], "2026-01", "2026-01"],
    ["reversed name", "history-mismatch", ["2025-12_2025-11.md"], "2026-01", "2026-01"],
    ["unknown file", "history-mismatch", ["2025-12_2025-12.md", "notes.md"], "2026-01", "2026-01"],
    ["left by a killed run", "history-mismatch", [".report.tmp"], "2026-01", "2026-01"],
  ]
  const mustNotRead = () => assert.fail("read the conversations")
  for (const [name, code, names, from, to] of cases) {
    const kept = Object.fromEntries(names.sort().map((n) => [n, "earlier"]))
    assert.deepEqual(inProcess(mustNotRead, { period: { from, to }, names }), { outcome: code, files: kept }, name)
  }
  const next = inProcess(() => pipe(marked), { names: ["2025-10_2025-10.md", "2025-11_2025-12.md"] })
  assert.deepEqual([next.outcome, Object.keys(next.files)], ["ok", ["2025-10_2025-10.md", "2025-11_2025-12.md", JAN_FILE]])
})

test("what appears in the folder while rows are read is seen before publishing", () => {
  const during = (change: (out: string) => void) => {
    const { outcome, files } = inProcess((out) => (change(out), pipe(marked)))
    return [outcome, Object.keys(files)]
  }
  const write = (name: string) => (out: string) => fs.writeFileSync(path.join(out, name), "earlier")
  assert.deepEqual(during(write("2026-01_2026-02.md")), ["already-published", ["2026-01_2026-02.md"]])
  assert.deepEqual(during(write(".report.tmp")), ["threw", [".report.tmp"]], "another run is publishing")
  assert.deepEqual(during((out) => fs.rmSync(out, { recursive: true })), ["threw", []])
})

test("a report that appears at the very last moment is not overwritten", () => {
  const link = fs.linkSync
  fs.linkSync = (from, to) => (fs.writeFileSync(to, "earlier"), link(from, to))
  try {
    assert.deepEqual(inProcess(() => pipe(marked)), { outcome: "threw", files: { [JAN_FILE]: "earlier" } })
  } finally {
    fs.linkSync = link
  }
})

test("a run killed around publishing leaves a state the next run stops at", async () => {
  const killed = async (when: "before" | "after") => {
    const dir = tempDir()
    try {
      const out = path.join(dir, "out")
      const code = `
        const fs = require("node:fs"), link = fs.linkSync, die = () => process.kill(process.pid, "SIGKILL")
        fs.linkSync = (from, to) => { ${when === "before" ? "die()" : "link(from, to); die()"} }
        process.argv = [process.argv[0], "cli", "2026-01", "2026-01", ${JSON.stringify(out)}]
        require(${JSON.stringify(path.resolve(CLI[2]))})`
      const child = spawn(process.execPath, ["--import", "tsx", "-e", code])
      let output = ""
      child.stdout.on("data", (d) => (output += d))
      child.stderr.on("data", (d) => (output += d))
      child.stdin.end(pipe(marked))
      const signal = await new Promise((resolve) => child.on("close", (_, s) => resolve(s)))
      const files = snapshot(out)
      const next = start(["2026-01", "2026-01", out])
      next.child.stdin.end(pipe(marked))
      return { signal, output, files, next: (await next.done).output, unchanged: JSON.stringify(snapshot(out)) === JSON.stringify(files) }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }
  const [before, after] = await Promise.all([killed("before"), killed("after")])
  for (const r of [before, after]) assert.deepEqual([r.signal, r.output, r.next, r.unchanged], ["SIGKILL", "", "feedback-report: history-mismatch\n", true])
  assert.deepEqual(Object.keys(before.files), [".report.tmp"], "not published")
  assert.deepEqual(Object.keys(after.files), [".report.tmp", JAN_FILE], "published")
  assert.ok(isAllowedOutput(after.files[JAN_FILE], JAN.from, JAN.to))
})

test("of two runs at once with overlapping months, only one publishes", { timeout: 60_000 }, async () => {
  const dir = tempDir()
  const out = path.join(dir, "out")
  const runs = ["2026-01", "2026-02"].map((to) => start(["2026-01", to, out]))
  try {
    runs.forEach(({ child }) => child.stdin.end(pipe(marked)))
    const outputs = (await Promise.all(runs.map((r) => r.done))).map((r) => r.output)
    assert.equal(outputs.filter((o) => o === "feedback-report: ok\n").length, 1, outputs.join())
    assert.equal(fs.readdirSync(out).length, 1)
  } finally {
    runs.forEach(({ child }) => child.kill())
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
