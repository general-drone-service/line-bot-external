import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"

const root = new URL("../", import.meta.url)
const read = (path: string) => fs.readFileSync(new URL(path, root), "utf-8")
const files = ["src", "knowledge"].flatMap((dir) =>
  (fs.readdirSync(new URL(dir, root), { recursive: true }) as string[])
    .filter((f) => /\.(ts|tsx|md)$/.test(f))
    .map((f) => `${dir}/${f}`)
)

test("customer-facing text no longer points to the dead quote site or an online quote tool", () => {
  assert.ok(files.includes("src/lib/ai/system-prompt.ts") && files.includes("knowledge/faq.md"))
  for (const file of files) {
    assert.doesNotMatch(read(file), /quote\.drone168\.com|線上快速估價|線上報價系統/, file)
  }
})

const line = (start: string) => {
  const found = read("src/lib/ai/system-prompt.ts").split("\n").find((l) => l.startsWith(start))
  assert.ok(found, `missing prompt line: ${start}`)
  return found
}
const FORM = /https:\/\/www\.drone168\.com\/contact.*英文.*https:\/\/www\.drone168\.com\/en\/contact/

test("the quote flow and the company info give the contact form, Chinese by default and English on request", () => {
  assert.match(line("→ 最後告知："), FORM)
  assert.match(line("→ 最後告知："), /填聯絡表單，由我們為您報價/)
  assert.match(line("- 免費報價："), FORM)
})

test("old quote links from the knowledge base or history must not be repeated", () => {
  const rule = line("- 報價網址只能給官網聯絡表單")
  assert.match(rule, FORM)
  assert.match(rule, /知識庫或先前對話出現其他報價網址.*線上估價.*不可轉述/)
})
