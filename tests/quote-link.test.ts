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

test("the prompt sends customers to the contact form, in Chinese and English", () => {
  const prompt = read("src/lib/ai/system-prompt.ts")
  assert.ok(prompt.includes("https://www.drone168.com/contact"))
  assert.ok(prompt.includes("https://www.drone168.com/en/contact"))
})
