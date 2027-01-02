import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"

const read = (path: string) => fs.readFileSync(new URL(`../${path}`, import.meta.url), "utf-8")

test("the chat prompt hands every can-we-fly or permit question to a person", () => {
  const rule = read("src/lib/ai/system-prompt.ts").split("\n").find((l) => l.includes("能不能飛"))
  assert.ok(rule, "missing flight rule")
  for (const part of ["禁航區", "要不要申請", "一律請客戶等專人確認", "不可自行判斷", "只輸出 [AIRSPACE]", "不要為此使用 request_human", "已回覆過的不要重複"]) {
    assert.ok(rule.includes(part), part)
  }
})

test("the photo prompt gives no flight conclusion either", () => {
  const rule = read("src/lib/ai/image.ts").split("\n").find((l) => l.includes("能不能飛"))
  assert.ok(rule, "missing flight rule")
  assert.match(rule, /不要說.*要不要申請.*照片裡.*只輸出 \[AIRSPACE\]/)
})

test("knowledge files state no flight or airspace conclusion", () => {
  const dir = new URL("../knowledge/", import.meta.url)
  for (const file of fs.readdirSync(dir)) {
    assert.doesNotMatch(fs.readFileSync(new URL(file, dir), "utf-8"), /可飛|可以飛|空域正常|非禁航|免申請|不需申請|不用申請/, file)
  }
})
