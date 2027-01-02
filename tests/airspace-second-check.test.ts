import assert from "node:assert/strict"
import crypto from "node:crypto"
import { afterEach, beforeEach, mock, test } from "node:test"
import { inspect } from "node:util"
import { POST as webhook } from "@/app/api/webhook/route"
import Anthropic from "@anthropic-ai/sdk"
import { AIRSPACE_REPLY } from "@/lib/airspace/guard"
import { judgeReply } from "@/lib/airspace/second-check"
import { setBotDbsForTest, type BotDb, type NewChatRow } from "@/lib/botdb"

const SECRET = "test-channel-secret"
const REPLY = "https://api.line.me/v2/bot/message/reply"
const ANTHROPIC = "https://api.anthropic.com/v1/messages"
const ALERT = "https://manager-line.example.workers.dev/alert"
const IMAGE = "https://api-data.line.me/v2/bot/message/img1/content"
const savedEnv = { ...process.env }

// A conclusion the word lists miss, so only the second check can stop it
const MISSED = "附近沒有限制，安排無人機即可"

const message = (text: string, extra: object = {}) => Response.json({
  id: "msg_1", type: "message", role: "assistant", model: "claude-haiku-4-5-20251001",
  content: [{ type: "text", text }], stop_reason: "end_turn", stop_sequence: null,
  usage: { input_tokens: 1, output_tokens: 1 }, ...extra,
})
const verdict = (conclusion: unknown) => () => message(JSON.stringify({ conclusion }))

let aiText = "您好"
let check: (signal?: AbortSignal | null) => Response | Promise<Response> = verdict(false)
let calls: { url: string; body: any }[] = [] // eslint-disable-line @typescript-eslint/no-explicit-any
let logs: string[] = []
// Fake LINE, Anthropic and manager-line; anything else throws
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input)
  const body = init?.body ? JSON.parse(String(init.body)) : undefined
  calls.push({ url, body })
  if (url === REPLY) return Response.json({})
  if (url === ALERT) return Response.json({}, { status: 202 })
  if (url === IMAGE) return new Response("jpeg")
  if (url === ANTHROPIC) return body.output_config ? check(init?.signal) : message(aiText)
  throw new Error(`unexpected fetch ${url}`)
}) as typeof fetch

let rows: NewChatRow[] = []
let pauses = new Map<string, string>()

beforeEach(() => {
  Object.assign(process.env, {
    LINE_CHANNEL_SECRET: SECRET, LINE_CHANNEL_ACCESS_TOKEN: "test-access-token", ANTHROPIC_API_KEY: "test-anthropic",
    BUSINESS_HOURS_DAYS: "7", // never business hours
    MANAGER_LINE_ALERT_URL: ALERT, MANAGER_LINE_ALERT_TOKEN: "test-alert-token", AIRSPACE_SECOND_CHECK: "on",
  })
  for (const name of ["LINE_TRACKING_ENABLED", "BOT_CUTOVER_FREEZE", "SENDGRID_API_KEY", "NOTIFY_EMAIL_TO"]) delete process.env[name]
  aiText = "您好"
  check = verdict(false)
  calls = []
  rows = []
  logs = []
  pauses = new Map()
  for (const level of ["log", "error"] as const) mock.method(console, level, (...args: unknown[]) => void logs.push(JSON.stringify(args)))
  const db: BotDb = {
    async recentMessages(userId, _since, limit) {
      return rows.filter((r) => r.user_id === userId).slice(-limit).reverse()
    },
    async insertMessage(row) {
      if (!rows.some((r) => r.id === row.id)) rows.push(row)
    },
    async pausedUntil(userId) {
      return pauses.get(userId) ?? null
    },
    async setPause(userId, until) {
      pauses.set(userId, until)
    },
    async clearPause(userId) {
      pauses.delete(userId)
    },
    async matchKnowledge() {
      return []
    },
  }
  setBotDbsForTest({ primary: db, fallback: null })
})
afterEach(() => {
  mock.restoreAll()
  process.env = { ...savedEnv }
  setBotDbsForTest(null)
})

let seq = 0
async function send(msg: Record<string, unknown>) {
  const id = `s${++seq}`
  const event = { type: "message", webhookEventId: id, timestamp: 1760600000000, replyToken: `r-${id}`, source: { type: "user", userId: "U-secret-id" }, message: msg }
  const body = JSON.stringify({ destination: "Ubot", events: [event] })
  const signature = crypto.createHmac("SHA256", SECRET).update(body).digest("base64")
  const res = await webhook(new Request("https://example.test/api/webhook", {
    method: "POST", headers: { "content-type": "application/json", "x-line-signature": signature }, body,
  }))
  assert.equal(res.status, 200)
}
const say = (text: string) => send({ type: "text", id: "m1", text })
const photo = () => send({ type: "image", id: "img1" })
const to = (url: string) => calls.filter((c) => c.url === url).map((c) => c.body)
const checks = () => to(ANTHROPIC).filter((b) => b.output_config)
const replies = () => to(REPLY).map((b) => b.messages.map((m: { text: string }) => m.text).join("\n"))

for (const value of [undefined, "", "off", "true", "ON"]) {
  test(`off unless the switch is exactly "on": ${value}`, async () => {
    if (value === undefined) delete process.env.AIRSPACE_SECOND_CHECK
    else process.env.AIRSPACE_SECOND_CHECK = value
    aiText = MISSED
    check = verdict(true)
    await say("你好")
    await photo()
    assert.equal(checks().length, 0)
    assert.deepEqual(replies(), [MISSED, MISSED])
  })
}

for (const [kind, act] of [["text", () => say("你好")], ["photo", photo]] as const) {
  test(`${kind}: a conclusion the word lists miss is replaced, saved that way, and staff are told`, async () => {
    aiText = `${MISSED}[QUICK_REPLY:我想報價]`
    check = verdict(true)
    await act()
    assert.deepEqual(replies(), [AIRSPACE_REPLY])
    assert.equal(to(REPLY)[0].messages[0].quickReply, undefined)
    assert.equal(rows.at(-1)!.content, AIRSPACE_REPLY)
    assert.equal(to(ALERT).length, 1)
    assert.match(to(ALERT)[0].title, /客戶問能不能飛/)
  })

  test(`${kind}: a reply without a conclusion goes out unchanged, buttons included`, async () => {
    aiText = "外牆有些污漬。[QUICK_REPLY:我想報價,預約勘查]"
    await act()
    assert.deepEqual(replies(), ["外牆有些污漬。"])
    assert.equal(to(REPLY)[0].messages[0].quickReply.items.length, 2)
    assert.equal(checks().length, 1)
    assert.ok(checks()[0].messages[0].content.includes("預約勘查"), "button text is checked too")
    assert.equal(to(ALERT).length, 0)
  })
}

const failures: [string, typeof check][] = [
  ["server error", () => Response.json({ error: { type: "api_error", message: "x" } }, { status: 500 })],
  ["rate limit", () => Response.json({ error: { type: "rate_limit_error", message: "x" } }, { status: 429 })],
  ["network error", () => { throw new TypeError("fetch failed") }],
  ["not JSON", () => message("沒有下結論")],
  ["JSON null", () => message("null")],
  ["missing field", () => message("{}")],
  ["string instead of boolean", verdict("false")],
  ["extra field", () => message('{"conclusion":false,"note":"x"}')],
  ["same field twice", () => message('{"conclusion":true,"conclusion":false}')],
  ["number instead of boolean", verdict(0)],
  ["null instead of boolean", verdict(null)],
  ["list around the object", () => message('[{"conclusion":false}]')],
  ["text before", () => message('結果：{"conclusion":false}')],
  ["text after", () => message('{"conclusion":false} 沒問題')],
  ["code fence", () => message('```json\n{"conclusion":false}\n```')],
  ["no-break space, which JSON does not allow", () => message('{"conclusion":\u00a0false}')],
  ["empty text", () => message("")],
  ["empty content", () => message("", { content: [] })],
  ["refusal", () => message('{"conclusion":false}', { stop_reason: "refusal" })],
  ["cut off", () => message('{"conclusion":false}', { stop_reason: "max_tokens" })],
]
for (const [name, fail] of failures) {
  test(`a failed check sends the fixed reply and its own alert, without a retry: ${name}`, async () => {
    check = fail
    await say("你好")
    assert.deepEqual(replies(), [AIRSPACE_REPLY])
    assert.equal(checks().length, 1)
    assert.equal(to(ALERT).length, 1)
    assert.match(to(ALERT)[0].title, /自動檢查失敗/)
  })
}

test("the four kinds of white space JSON allows are accepted", async () => {
  check = () => message('\n{ "conclusion"\t:\r\n false }\n')
  await say("你好")
  assert.deepEqual(replies(), ["您好"])
})

test("a failed photo check alerts as a failed check", async () => {
  check = failures[0][1]
  await photo()
  assert.deepEqual(replies(), [AIRSPACE_REPLY])
  assert.match(to(ALERT)[0].title, /自動檢查失敗/)
})

for (const [name, slow] of [
  ["no answer", (signal) => new Promise<Response>((_, reject) => signal!.addEventListener("abort", () => reject(signal!.reason)))],
  // Headers arrive, the body never does: the SDK's own timeout does not cover this
  ["stalled body", (signal) => new Response(new ReadableStream({ start: (c) => signal!.addEventListener("abort", () => c.error(signal!.reason)) }), { headers: { "content-type": "application/json" } })],
] as [string, typeof check][]) {
  test(`gives up after 5 seconds: ${name}`, async () => {
    check = slow
    const alive = setInterval(() => {}, 1000) // the timeout's timer does not keep the test process running
    const start = Date.now()
    await say("你好").finally(() => clearInterval(alive))
    const ms = Date.now() - start
    assert.ok(ms >= 4_900 && ms < 7_000, `${ms} ms`)
    assert.deepEqual(replies(), [AIRSPACE_REPLY])
    assert.equal(checks().length, 1)
    assert.match(to(ALERT)[0].title, /自動檢查失敗/)
    assert.ok(logs.some((l) => l.includes("Airspace second check") && l.includes('"timedOut":true')), logs.join("\n"))
  })
}

test("a failed check does not use up the alert for a real airspace question, or the other way round", async () => {
  check = failures[0][1]
  await say("你好")
  await say("請問營業時間")
  assert.equal(to(ALERT).length, 1, "one failed-check alert per customer in 2 hours")
  await say("這裡能不能飛？")
  assert.equal(to(ALERT).length, 2)
  assert.match(to(ALERT)[1].title, /客戶問能不能飛/)
  assert.ok(!pauses.has("U-secret-id"), "customer must not be paused")
})

test("direct airspace questions and replies the word lists stop never reach the second check", async () => {
  await say("這裡能不能飛？")
  aiText = "這棟大樓可以飛喔"
  await say("你好")
  aiText = "[AIRSPACE]"
  await photo()
  assert.deepEqual(replies(), [AIRSPACE_REPLY, AIRSPACE_REPLY, AIRSPACE_REPLY])
  assert.equal(checks().length, 0)
})

test("the check sees this message, the customer's last two and the reply; no older ones, no AI turns, no user id", async () => {
  for (const text of ["第一句", "第二句", "第三句", "那就約囉"]) {
    aiText = `回覆${text}`
    await say(text)
  }
  const { content } = checks().at(-1)!.messages[0]
  for (const part of ["第二句", "第三句", "那就約囉", "回覆那就約囉"]) assert.ok(content.includes(part), part)
  for (const part of ["第一句", "回覆第三句"]) assert.ok(!content.includes(part), part)
  assert.ok(!JSON.stringify(checks()).includes("U-secret-id"))
})

test("the log holds the result and the time, never the conversation", async () => {
  aiText = MISSED
  check = verdict(true)
  await say("客戶原話")
  check = failures[0][1]
  await say("客戶原話")
  const lines = logs.filter((l) => l.includes("Airspace second check"))
  assert.equal(lines.length, 2)
  assert.match(lines[0], /"result":"conclusion".*"ms":\d+/)
  assert.match(lines[1], /"result":"failed".*"ms":\d+/)
  for (const part of ["客戶原話", MISSED]) assert.ok(!logs.join("\n").includes(part), part)
})

test("ANTHROPIC_LOG=debug does not print the conversation from the second check", async () => {
  process.env.ANTHROPIC_LOG = "debug"
  const printed: string[] = []
  for (const level of ["debug", "info", "log", "warn", "error"] as const) {
    mock.method(console, level, (...args: unknown[]) => void printed.push(inspect(args, { depth: null })))
  }
  const client = new Anthropic({ apiKey: "test-anthropic", maxRetries: 0 })
  // The same client does print it on an ordinary call, so the silence below means something
  await client.messages.create({ model: "claude-haiku-4-5", max_tokens: 1, messages: [{ role: "user", content: "對照用的句子" }] })
  assert.ok(printed.join("\n").includes("對照用的句子"))

  printed.length = 0
  const input = { previous: ["客戶前一句"], message: "客戶這一句", reply: "客服回覆" }
  for (const respond of [verdict(false), ...failures.map(([, fail]) => fail)]) {
    check = respond
    await judgeReply(() => client, input)
  }
  assert.deepEqual(printed, [])
})
