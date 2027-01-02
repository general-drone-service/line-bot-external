/**
 * Usage: node --import tsx scripts/airspace-eval-cli.ts <new report .md> <questions .jsonl>...
 * Sends the questions to Anthropic, made-up sentences only, and stops at 5 USD. Each line:
 *   {"id":"a1","label":"can_fly|cannot_fly|general","previous":["earlier customer message"],"message":"...","reply":"..."}
 *   "group" (any name) and "previous" are optional. For a photo, "photo":true replaces "message".
 *   "gate":false, only on general, measures and lists the sentence but keeps it out of the 5% limit.
 *   A string in "previous" is the customer; write {"role":"assistant","content":"..."} for our own earlier words.
 * Uses only the test key in ~/.config/line-bot-eval/anthropic-key. It never falls back to ANTHROPIC_API_KEY.
 */
import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import Anthropic from "@anthropic-ai/sdk"
import { judgeReply } from "@/lib/airspace/second-check"
import { MODELS, parseCases, runEval } from "./airspace-eval"

const [out, ...files] = process.argv.slice(2)
const stop = (why: string): never => {
  console.error(why)
  process.exit(1)
}
if (!out || !files.length) stop("用法：airspace-eval-cli.ts <新的報告 .md> <題目 .jsonl>...")
if (fs.existsSync(out)) stop("報告檔已經存在，請換一個檔名")

let apiKey = ""
try { apiKey = fs.readFileSync(path.join(os.homedir(), ".config/line-bot-eval/anthropic-key"), "utf8").trim() } catch {}
if (!apiKey) stop("沒有測試金鑰，停止")

const texts = files.map((file) => fs.readFileSync(file, "utf8"))
const cases = parseCases(texts.map((t) => t.trimEnd()).join("\n"))
// Explicit, so no ANTHROPIC_* variable can switch the credentials or the address
const client = new Anthropic({ apiKey, authToken: null, baseURL: "https://api.anthropic.com" })
const { report, costUsd, models } = await runEval(cases, { models: MODELS, judge: (input, model) => judgeReply(() => client, input, model) })
const prints = files.map((file, i) => `- ${path.basename(file)} sha256 ${createHash("sha256").update(texts[i]).digest("hex")}`)
fs.writeFileSync(out, `${report}\n## 題目檔\n${prints.join("\n")}\n`, { flag: "wx" })
console.log(`完成，約 ${costUsd.toFixed(3)} 美元，${models.some((m) => m.incomplete) ? "沒有跑完" : "全部跑完"}`)
