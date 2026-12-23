import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { test, type TestContext } from "node:test"
import { deliver } from "../scripts/cs-analysis/feedback-inbox"
import { buildReport } from "../scripts/cs-analysis/feedback-report"

// All conversations below are synthetic.

const TODAY = "2026-02-05"
const TEXTS = ["請問價格", "有做太陽能嗎", "危險嗎", "很吵嗎", "要幾天", "水垢", "漏水", "很失望"]
/** A real report for 12 customers; `counts[i]` of them ask about topic i. */
const reportOf = (counts: number[], from = "2026-01", to = from) =>
  buildReport(
    Array.from({ length: 12 }, (_, u) => ["你好", ...TEXTS.filter((_, i) => u < (counts[i] ?? 0))].map((content) => ({ user_id: `U${u}`, role: "user", content, created_at: `${from}-10T12:00:00Z` }))).flat(),
    { from, to }
  )!

function folders(t: TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "feedback-inbox-"))
  t.after(() => fs.rmSync(root, { recursive: true }))
  const reports = path.join(root, "reports")
  const out = path.join(root, "out")
  fs.mkdirSync(reports)
  const save = (text: string, name = "2026-01_2026-01.md") => {
    fs.writeFileSync(path.join(reports, name), text)
    return path.join(reports, name)
  }
  return { reports, out, save, made: () =>
    fs.existsSync(out) ? (fs.readdirSync(out, { recursive: true }) as string[]).filter((f) => fs.statSync(path.join(out, f)).isFile()).sort() : [] }
}

test("a report becomes one file named by the delivery day, and hidden topics go to the note only", (t) => {
  const { out, save, made } = folders(t)
  assert.equal(deliver(save(reportOf([11, 5, 4, 2, 12])), out, TODAY), "ok")
  assert.deepEqual(made(), ["2026-01/2026-02-05.jsonl", "2026-01/note.txt"])
  assert.equal(
    fs.readFileSync(path.join(out, "2026-01/2026-02-05.jsonl"), "utf8"),
    [
      '{"id":"bot-2026-01-02","period":"2026-01","source_type":"bot","du":"全部","topic":"服務範圍","count":5}',
      '{"id":"bot-2026-01-03","period":"2026-01","source_type":"bot","du":"全部","topic":"施工安全","count":4}',
      '{"id":"bot-2026-01-05","period":"2026-01","source_type":"bot","du":"全部","topic":"工期與預約","count":12}',
      "",
    ].join("\n")
  )
  assert.equal(
    fs.readFileSync(path.join(out, "2026-01/note.txt"), "utf8"),
    [
      "2026-02-05.jsonl 是 2026-01 整月的客服 bot 主題統計。檔名是交檔日，不是資料日；資料月份看每列的 period。",
      "這個檔產出後不追加、不修改。",
      "幾乎全部客戶都提到，但不提供數字，所以檔案裡沒有這些主題：價格與報價方式。",
      "少於 3 位客戶提到（也可能是 0），不提供數字，所以檔案裡沒有這些主題：噪音與住戶影響、清潔效果與工法、外牆檢測與法規申報、抱怨與不滿、其他。",
      "count 是客戶數，不是訊息數。同一位客戶可算進多個主題，各列不能相加。",
      "只涵蓋下班時間由 bot 回覆的 LINE 文字對話，不代表全部客戶。",
      "",
    ].join("\n")
  )
  for (const f of made()) assert.equal(fs.statSync(path.join(out, f)).mode & 0o777, 0o600, f)
})

test("the note says so when no topic is hidden", (t) => {
  const { out, save } = folders(t)
  // Topic 其他 needs three customers who ask about nothing else.
  assert.equal(deliver(save(reportOf([9, 9, 9, 9, 9, 9, 9, 9])), out, TODAY), "ok")
  const note = fs.readFileSync(path.join(out, "2026-01/note.txt"), "utf8")
  assert.match(note, /^幾乎全部.*：無。$/m)
  assert.match(note, /^少於 3.*：無。$/m)
})

test("a month is delivered once, whatever the day, and nothing is overwritten", (t) => {
  const { out, save, made } = folders(t)
  const january = save(reportOf([5]))
  assert.equal(deliver(january, out, TODAY), "ok")
  const before = made().map((f) => fs.readFileSync(path.join(out, f), "utf8"))
  save(reportOf([7]))
  for (const day of [TODAY, "2026-02-06"]) assert.equal(deliver(january, out, day), "already-delivered", day)
  // Another month on the same day would need the same file name.
  const december = save(reportOf([6], "2025-12"), "2025-12_2025-12.md")
  assert.equal(deliver(december, out, TODAY), "day-taken")
  assert.deepEqual(made(), ["2026-01/2026-02-05.jsonl", "2026-01/note.txt"])
  assert.deepEqual(made().map((f) => fs.readFileSync(path.join(out, f), "utf8")), before)
  assert.equal(deliver(december, out, "2026-02-06"), "ok", "a refused day leaves no record behind")
})

test("reports over several months are refused", (t) => {
  const { out, save, made } = folders(t)
  assert.equal(deliver(save(reportOf([5], "2025-12", "2026-01"), "2025-12_2026-01.md"), out, TODAY), "several-months")
  assert.deepEqual(made(), [])
})

test("a report without any number writes nothing", (t) => {
  const { out, save, made } = folders(t)
  assert.equal(deliver(save(reportOf([11, 2])), out, TODAY), "no-numbers")
  assert.deepEqual(made(), [])
})

test("anything but a well-formed report of a finished month writes nothing", (t) => {
  const { reports, out, save, made } = folders(t)
  const good = reportOf([5, 4])
  const refused: [string, string, string?][] = [
    ["customer words added", good + "客戶說太貴\n"],
    ["topic renamed", good.replace("服務範圍", "王小明")],
    ["small count", good.replace(/服務範圍 \| 4 \| 33%/, "服務範圍 | 2 | 17%")],
    ["title of another month", good.replaceAll("2026-01", "2025-12")],
    ["name of no month", good, "2026-13_2026-13.md"],
    ["name of its own", good, "report.md"],
    ["month still running", reportOf([5], "2026-02"), "2026-02_2026-02.md"],
  ]
  for (const [why, text, name] of refused) assert.equal(deliver(save(text, name), out, TODAY), "failed", why)
  // The report folder may hold nothing but reports, or the next month's run stops.
  const report = save(good)
  assert.equal(deliver(report, reports, TODAY), "failed", "same folder")
  fs.symlinkSync(reports, path.join(reports, "..", "link"))
  assert.equal(deliver(report, path.join(reports, "..", "link"), TODAY), "failed", "same folder through a link")
  assert.ok(!fs.readdirSync(reports).some((f) => f.endsWith(".jsonl") || f.endsWith(".txt")))
  assert.deepEqual(made(), [])
})

test("a run that fails at any step delivers nothing, and the month can be delivered later", (t) => {
  const { out, save, made } = folders(t)
  const report = save(reportOf([5, 4]))
  const { writeFileSync: write, renameSync: rename } = fs
  const fail = () => {
    throw new Error("EIO")
  }
  for (const broken of ["note.txt", `${TODAY}.jsonl`, "rename"]) {
    fs.writeFileSync = ((file: string, text: string, options: fs.WriteFileOptions) => {
      const stop = path.basename(file) === broken
      write(file, stop ? text.slice(0, text.length / 2) : text, options)
      if (stop) fail()
    }) as typeof fs.writeFileSync
    if (broken === "rename") fs.renameSync = fail
    try {
      assert.throws(() => deliver(report, out, TODAY), /EIO/, broken)
    } finally {
      Object.assign(fs, { writeFileSync: write, renameSync: rename })
    }
    assert.deepEqual(fs.readdirSync(out), [], broken)
  }
  assert.equal(deliver(report, out, TODAY), "ok")
  assert.equal(made().length, 2)
})

/** Runs `deliver` in a process of its own and kills it right before or after it publishes. */
function killedRun(when: "before" | "after", report: string, out: string) {
  const code = `
    const fs = require("node:fs"), rename = fs.renameSync, die = () => process.kill(process.pid, "SIGKILL")
    fs.renameSync = (from, to) => { ${when === "before" ? "die()" : "rename(from, to); die()"} }
    require("./scripts/cs-analysis/feedback-inbox.ts").deliver(${JSON.stringify(report)}, ${JSON.stringify(out)}, "${TODAY}")`
  const child = spawnSync(process.execPath, ["--import", "tsx", "-e", code], { encoding: "utf8", timeout: 60_000 })
  assert.equal(child.signal, "SIGKILL", child.stderr)
}
/** Every unpublished folder in `out` with the text of its files. */
const unpublished = (out: string) =>
  fs.readdirSync(out).filter((name) => name.startsWith(".inbox")).map((name) => [name, ...fs.readdirSync(path.join(out, name)).sort().map((f) => fs.readFileSync(path.join(out, name, f), "utf8"))])

test("a killed run has delivered the whole month or nothing", (t) => {
  const a = folders(t)
  const early = a.save(reportOf([5, 4]))
  killedRun("before", early, a.out)
  const left = unpublished(a.out)
  assert.deepEqual([left.length, left[0].length, fs.readdirSync(a.out).length], [1, 3, 1])
  // The same state as a run that is still going: a later one must stop and leave it alone.
  assert.throws(() => deliver(early, a.out, TODAY))
  assert.deepEqual(unpublished(a.out), left)
  assert.deepEqual(fs.readdirSync(a.out), [left[0][0]])
  fs.rmSync(path.join(a.out, left[0][0]), { recursive: true })
  assert.equal(deliver(early, a.out, TODAY), "ok")

  const b = folders(t)
  const late = b.save(reportOf([5, 4]))
  killedRun("after", late, b.out)
  assert.deepEqual(fs.readdirSync(b.out), ["2026-01"])
  assert.deepEqual(b.made(), a.made())
  for (const f of b.made()) assert.equal(fs.readFileSync(path.join(b.out, f), "utf8"), fs.readFileSync(path.join(a.out, f), "utf8"), f)
  assert.equal(deliver(late, b.out, "2026-02-06"), "already-delivered")
})

/** Delivers `report` and calls `meanwhile` right before or after the folder is renamed. */
function deliverWhile(when: "before" | "after", meanwhile: () => void, ...args: Parameters<typeof deliver>) {
  const rename = fs.renameSync
  fs.renameSync = (from, to) => {
    fs.renameSync = rename
    if (when === "before") meanwhile()
    rename(from, to)
    if (when === "after") meanwhile()
  }
  try {
    return deliver(...args)
  } finally {
    fs.renameSync = rename
  }
}

test("a run that succeeds leaves the files of the next run alone", (t) => {
  const { out, save } = folders(t)
  const january = save(reportOf([5, 4]))
  const december = save(reportOf([6], "2025-12"), "2025-12_2025-12.md")
  let next: string[][] = []
  const startNext = () => {
    // Killed before it publishes, so its files stay as they are in the middle of a run. A day of its own.
    killedRun("before", december, out)
    next = unpublished(out)
  }
  assert.equal(deliverWhile("after", startNext, january, out, "2026-02-04"), "ok")
  assert.deepEqual([next.length, next[0].length], [1, 3])
  assert.deepEqual(unpublished(out), next)
})

test("a run that fails leaves the files of the run before it alone, and two months never share a day", (t) => {
  const { out, save, made } = folders(t)
  const january = save(reportOf([5, 4]))
  const december = save(reportOf([6], "2025-12"), "2025-12_2025-12.md")
  const failNext = () => {
    const current = unpublished(out)
    assert.deepEqual([current.length, current[0].length], [1, 3])
    assert.throws(() => deliver(december, out, TODAY))
    assert.deepEqual(unpublished(out), current)
  }
  assert.equal(deliverWhile("before", failNext, january, out, TODAY), "ok")
  assert.deepEqual(made(), ["2026-01/2026-02-05.jsonl", "2026-01/note.txt"])
  assert.equal(deliver(december, out, TODAY), "day-taken")
  assert.equal(deliver(december, out, "2026-02-06"), "ok")
})

test("the command uses today's date in Taipei and prints only a fixed code", (t) => {
  const { reports, out, save, made } = folders(t)
  const run = (now: string, ...args: string[]) => {
    const clock = `data:text/javascript,Date.now=()=>${Date.parse(now)}`
    const r = spawnSync(process.execPath, ["--import", "tsx", "--import", clock, "scripts/cs-analysis/feedback-inbox-cli.ts", ...args], { encoding: "utf8", timeout: 60_000 })
    return [r.status, r.stdout, r.stderr]
  }
  const failed = [1, "feedback-inbox: failed\n", ""]
  const report = save(reportOf([5], "2026-12"), "2026-12_2026-12.md")
  // Midnight in Taipei is 16:00 UTC.
  assert.deepEqual(run("2026-12-31T15:59:59Z", report, out), failed, "December is still running")
  const newYear = "2026-12-31T16:00:00Z"
  // The last one gets as far as reading the file, whose error names the path.
  for (const args of [[], [report], [path.join(reports, "SECRET.md"), out], [path.join(reports, "2026-11_2026-11.md"), out]]) {
    assert.deepEqual(run(newYear, ...args), failed)
  }
  assert.deepEqual(made(), [])
  assert.deepEqual(run(newYear, report, out), [0, "feedback-inbox: ok\n", ""])
  assert.deepEqual(made(), ["2026-12/2027-01-01.jsonl", "2026-12/note.txt"])
})
