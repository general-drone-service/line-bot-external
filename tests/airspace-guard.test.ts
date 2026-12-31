import assert from "node:assert/strict"
import crypto from "node:crypto"
import { afterEach, beforeEach, test } from "node:test"
import { POST as webhook } from "@/app/api/webhook/route"
import { AIRSPACE_REPLY, asksAirspace, guardFlyableClaim } from "@/lib/airspace/guard"
import { setBotDbsForTest, type BotDb, type NewChatRow } from "@/lib/botdb"
import { AIRSPACE, CONCLUSIONS, GENERAL, MIXED, ORDINARY_REPLIES } from "./helpers/airspace-cases"

const SECRET = "test-channel-secret"
const REPLY = "https://api.line.me/v2/bot/message/reply"
const ANTHROPIC = "https://api.anthropic.com/v1/messages"
const ALERT = "https://manager-line.example.workers.dev/alert"
const IMAGE = "https://api-data.line.me/v2/bot/message/img1/content"
const savedEnv = { ...process.env }

let aiText = "您好"
let alertStatus = 202
let calls: { url: string; body: any }[] = [] // eslint-disable-line @typescript-eslint/no-explicit-any
// Fake LINE, Anthropic and manager-line; anything else throws
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input)
  calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined })
  if (url === REPLY) return Response.json({})
  if (url === ALERT) return Response.json({}, { status: alertStatus })
  if (url === IMAGE) return new Response("jpeg")
  if (url === ANTHROPIC)
    return Response.json({
      id: "msg_1", type: "message", role: "assistant", model: "claude-haiku-4-5-20251001",
      content: [{ type: "text", text: aiText }], stop_reason: "end_turn", stop_sequence: null,
      usage: { input_tokens: 1, output_tokens: 1 },
    })
  throw new Error(`unexpected fetch ${url}`)
}) as typeof fetch

let rows: NewChatRow[] = []
let pauses = new Map<string, string>()

beforeEach(() => {
  Object.assign(process.env, {
    LINE_CHANNEL_SECRET: SECRET, LINE_CHANNEL_ACCESS_TOKEN: "test-access-token", ANTHROPIC_API_KEY: "test-anthropic",
    BUSINESS_HOURS_DAYS: "7", // never business hours
    MANAGER_LINE_ALERT_URL: ALERT, MANAGER_LINE_ALERT_TOKEN: "test-alert-token",
  })
  for (const name of ["LINE_TRACKING_ENABLED", "BOT_CUTOVER_FREEZE", "SENDGRID_API_KEY", "NOTIFY_EMAIL_TO"]) delete process.env[name]
  aiText = "您好"
  alertStatus = 202
  calls = []
  rows = []
  pauses = new Map()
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
  process.env = { ...savedEnv }
  setBotDbsForTest(null)
})

let seq = 0
async function send(message: Record<string, unknown>, userId = "U1") {
  const id = `e${++seq}`
  const event = { type: "message", webhookEventId: id, timestamp: 1760600000000, replyToken: `r-${id}`, source: { type: "user", userId }, message }
  const body = JSON.stringify({ destination: "Ubot", events: [event] })
  const signature = crypto.createHmac("SHA256", SECRET).update(body).digest("base64")
  const res = await webhook(new Request("https://example.test/api/webhook", {
    method: "POST", headers: { "content-type": "application/json", "x-line-signature": signature }, body,
  }))
  assert.equal(res.status, 200)
}
const say = (text: string, userId?: string) => send({ type: "text", id: "m1", text }, userId)
const to = (url: string) => calls.filter((c) => c.url === url).map((c) => c.body)
const replies = () => to(REPLY).map((b) => b.messages.map((m: { text: string }) => m.text).join("\n"))

for (const text of [...AIRSPACE, ...MIXED.map((m) => m.text)]) {
  test(`fixed reply without the AI: ${text}`, async () => {
    await say(text)
    assert.deepEqual(replies(), ["這要由專人確認，我們會再回覆您"])
    assert.equal(to(ANTHROPIC).length, 0)
    assert.equal(to(ALERT).length, 1)
    assert.match(to(ALERT)[0].title, /客戶問能不能飛/)
    assert.ok(!pauses.has("U1"), "customer must not be paused")
  })
}

for (const text of GENERAL) {
  test(`still reaches the AI: ${text}`, async () => {
    await say(text)
    assert.deepEqual(replies(), ["您好"])
    assert.equal(to(ALERT).length, 0)
  })
}

for (const { text, details } of MIXED) {
  test(`the next AI turn reads the customer's own words, already answered: ${text}`, async () => {
    await say(text)
    await say("清洗方式選淨洗")
    assert.equal(to(ANTHROPIC).length, 1)
    const { messages } = to(ANTHROPIC)[0]
    assert.deepEqual(messages, [
      { role: "user", content: text }, { role: "assistant", content: AIRSPACE_REPLY }, { role: "user", content: "清洗方式選淨洗" },
    ])
    for (const detail of details) assert.ok(messages[0].content.includes(detail), detail)
  })
}

test("a question with nothing but flying in it is left out of the AI history", async () => {
  await say("這裡能不能飛？")
  await say("清洗方式選淨洗")
  assert.deepEqual(to(ANTHROPIC)[0].messages, [{ role: "user", content: "清洗方式選淨洗" }])
})

test("an ordinary photo reply that mentions staff does not use up the airspace alert", async () => {
  aiText = "外牆有些污漬，請專人確認清洗方式後回覆您。"
  await send({ type: "image", id: "img1" })
  assert.deepEqual(replies(), [aiText])
  assert.equal(to(ALERT).length, 0)
  await say("這裡能不能飛？")
  assert.equal(to(ALERT).length, 1)
})

test("one delivered alert per customer in 2 hours; other customers still alert", async () => {
  await say("這裡能不能飛？")
  await say("那隔壁棟可以飛嗎")
  assert.equal(to(ALERT).length, 1)
  assert.equal(replies().length, 2)
  await say("這裡能不能飛？", "U2")
  assert.equal(to(ALERT).length, 2)
  pauses.set("airspace-alert:U1", new Date(Date.now() - 1000).toISOString())
  await say("這裡能不能飛？")
  assert.equal(to(ALERT).length, 3)
})

test("a failed alert keeps the reply, does not pause, and is sent again next time", async () => {
  alertStatus = 502
  await say("這裡能不能飛？")
  assert.deepEqual(replies(), [AIRSPACE_REPLY])
  assert.equal(pauses.size, 0)
  alertStatus = 202
  await say("所以能飛嗎")
  assert.equal(to(ALERT).length, 2)
})

for (const text of CONCLUSIONS) {
  test(`an AI conclusion never reaches the customer: ${text}`, async () => {
    aiText = text
    await say("你好")
    assert.deepEqual(replies(), [AIRSPACE_REPLY])
    assert.equal(to(ALERT).length, 1)
    assert.equal(rows.at(-1)!.content, AIRSPACE_REPLY)
  })
}

test("an AI conclusion about a photo never reaches the customer", async () => {
  aiText = "這棟大樓可以飛喔"
  await send({ type: "image", id: "img1" })
  assert.deepEqual(replies(), [AIRSPACE_REPLY])
  assert.equal(to(ALERT).length, 1)
})

for (const text of ["不用申請就能作業喔", "[AIRSPACE]", "是否能在這裡作業，需由專人確認，我們會再回覆您。", "這需要由專人確認，我們會再回覆您。[QUICK_REPLY:我想報價]"]) {
  test(`a question the AI spots in a photo gets the fixed reply and an alert: ${text}`, async () => {
    aiText = text
    await send({ type: "image", id: "img1" })
    assert.deepEqual(replies(), [AIRSPACE_REPLY])
    assert.equal(to(ALERT).length, 1)
  })
}

test("a permit answer about something else passes only when nobody mentioned flying", () => {
  const answer = "管委會那邊需要先申請。"
  assert.equal(guardFlyableClaim(answer, [], "搭鷹架要注意什麼"), answer)
  assert.equal(guardFlyableClaim(answer, [], "用無人機要注意什麼"), AIRSPACE_REPLY)
  assert.equal(guardFlyableClaim("需要先向管委會報備。", [], "無人機清洗前要先向管委會報備嗎？"), "需要先向管委會報備。")
})

test("ordinary AI replies pass unchanged", () => {
  for (const text of ORDINARY_REPLIES) assert.equal(guardFlyableClaim(text, []), text)
})

const after = [{ role: "user" as const, content: "這裡能飛嗎" }, { role: "assistant" as const, content: AIRSPACE_REPLY }]

test("follow-ups are recognised from the stored conversation; quote answers are not swallowed", () => {
  for (const t of ["那現在呢", "可以嗎", "那可以嗎", "那中和那邊呢", "OK 嗎", "要不要申請", "are you sure?", "所以可以"]) assert.ok(asksAirspace(t, after), t)
  for (const t of ["15 層 3 棟", "好", "謝謝", "信義路五段 7 號", "住宅社區", "那報價呢", "精洗可以嗎", "我要找真人"]) assert.ok(!asksAirspace(t, after), t)
  assert.equal(guardFlyableClaim("可以喔", after), AIRSPACE_REPLY)
})
