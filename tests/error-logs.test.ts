import assert from "node:assert/strict"
import crypto from "node:crypto"
import { readdirSync, readFileSync } from "node:fs"
import { afterEach, beforeEach, test } from "node:test"
import { inspect } from "node:util"
import Anthropic from "@anthropic-ai/sdk"
import ts from "typescript"
import { GET as cronGET } from "@/app/api/cron/crm-outbox/route"
import { POST as pausePOST } from "@/app/api/bot-pause/route"
import { loadHistory } from "@/lib/ai/history"
import { executeTool } from "@/lib/ai/tools"
import { setBotDbsForTest, type BotDb } from "@/lib/botdb"
import { GatewayError } from "@/lib/botdb/gateway"
import { describeError } from "@/lib/errors"
import { searchKnowledge } from "@/lib/knowledge/search"
import { reply, LineApiError } from "@/lib/line/send"
import { handleWebhookRequest } from "@/lib/line/webhook"
import { flushCrmOutbox } from "@/lib/tracking/crm-push"
import type { CrmOutboxRow, CrmOutboxStore, TrackingStore } from "@/lib/tracking/store"
import { handleTouchRequest } from "@/lib/tracking/touch"
import { fakeStore } from "./helpers/fake-store"

// Made-up customer sentence: upstream errors may quote the request, so it must never reach a log
const CHAT = "我住測試路1號，想洗外牆"
const upstream = () => new GatewayError("history.append", 500, "XX000", `bad value "${CHAT}"`)
const fail = async (): Promise<never> => {
  throw upstream()
}

const realFetch = globalThis.fetch
const savedEnv = { ...process.env }
const realConsole = { log: console.log, warn: console.warn, error: console.error }
let logged: string[] = []

beforeEach(() => {
  logged = []
  // inspect() renders errors the way the real console does: message, stack and own fields
  console.log = console.warn = console.error = (...args: unknown[]) =>
    void logged.push(args.map((a) => (typeof a === "string" ? a : inspect(a))).join(" "))
  setBotDbsForTest({ primary: new Proxy({} as BotDb, { get: () => fail }), fallback: null })
})

afterEach(() => {
  Object.assign(console, realConsole)
  setBotDbsForTest(null)
  globalThis.fetch = realFetch
  process.env = { ...savedEnv }
})

/** The line is still there with the error's code or type, and without its text. */
function assertLogged(prefix: string, detail: RegExp = /status: 500, type: 'XX000'/) {
  const line = logged.find((l) => l.startsWith(prefix))
  assert.ok(line, `no log line "${prefix}" in ${JSON.stringify(logged)}`)
  assert.match(line, detail)
  assert.doesNotMatch(logged.join("\n"), /測試路|洗外牆/)
}

test("chat history load failure", async () => {
  assert.deepEqual(await loadHistory("U1"), [])
  assertLogged("Failed to load chat history:")
})

test("knowledge search failure", async () => {
  process.env.VOYAGE_API_KEY = "test"
  globalThis.fetch = (async () => Response.json({ data: [{ index: 0, embedding: [0] }] })) as typeof fetch
  assert.deepEqual(await searchKnowledge(CHAT), [])
  assertLogged("Knowledge search error:")
})

test("request_human pause failure", async () => {
  await executeTool("request_human", "t1", { reason: CHAT }, "U1")
  assertLogged("request_human: failed to pause bot")
})

test("bot pause API failure", async () => {
  process.env.BOT_PAUSE_API_TOKEN = "test"
  const res = await pausePOST(
    new Request("https://example.test/api/bot-pause", {
      method: "POST",
      headers: { authorization: "Bearer test" },
      body: JSON.stringify({ userId: "U1", action: "pause" }),
    })
  )
  assert.equal(res.status, 500)
  assertLogged("Bot pause API: pause failed")
})

test("LINE touch failure", async () => {
  process.env.LINE_TRACKING_TOKEN_SECRET = "test"
  process.env.LINE_TRACKING_ENABLED = "true"
  const res = await handleTouchRequest(
    new Request("https://example.test/api/line/touch", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ source: "meta", idempotencyKey: "3f2b8c1e-6d4a-4f7b-9a1c-2e5d8b7a6c40" }),
    }),
    { createTouch: fail }
  )
  assert.equal(res.status, 500)
  assertLogged("LINE touch failed:")
})

for (const [method, prefix] of [
  ["recordEvents", "LINE webhook: failed to record events"],
  ["processEvent", "LINE webhook: tracking failed"],
  ["claimReply", "LINE webhook: reply claim failed"],
  ["finishReply", "LINE webhook: failed to store reply status"],
] as const) {
  test(`webhook ${method} failure`, async () => {
    process.env.LINE_CHANNEL_SECRET = "test"
    const body = JSON.stringify({
      destination: "Ubot",
      events: [
        {
          type: "message",
          webhookEventId: "ev1",
          timestamp: 1760600000000,
          replyToken: "r",
          source: { type: "user", userId: "U1" },
          message: { type: "text", id: "m1", text: CHAT },
        },
      ],
    })
    const signature = crypto.createHmac("SHA256", "test").update(body).digest("base64")
    const request = new Request("https://example.test/api/webhook", { method: "POST", headers: { "x-line-signature": signature }, body })
    const store: TrackingStore = { ...fakeStore().store, [method]: fail }
    assert.equal((await handleWebhookRequest(request, async () => "sent", store)).status, 500)
    assertLogged(prefix)
  })
}

test("LINE API rejection logs the status, not the response text", async () => {
  process.env.LINE_CHANNEL_ACCESS_TOKEN = "test"
  globalThis.fetch = (async () => Response.json({ message: `invalid: ${CHAT}` }, { status: 400 })) as typeof fetch
  await assert.rejects(reply("r", [{ type: "text", text: CHAT }]), (err) => err instanceof LineApiError && err.status === 400)
  assertLogged("LINE API reply failed:", /400/)
})

const crmRow = { event_id: "e1", lease_token: "l1", line_user_id: "U1", attribution_status: "no_token" } as CrmOutboxRow

function enableCrmPush(ingest: () => Response) {
  process.env.CRM_PUSH_ENABLED = "true"
  process.env.CRM_INGEST_URL = "https://crm.test/ingest"
  process.env.LINE_INQUIRY_INGEST_SECRET = "test"
  process.env.LINE_CHANNEL_ACCESS_TOKEN = "test"
  globalThis.fetch = (async (url: string) => (url === process.env.CRM_INGEST_URL ? ingest() : Response.json({}))) as typeof fetch
}

test("CRM push result that cannot be stored", async () => {
  enableCrmPush(() => Response.json({}))
  const store: CrmOutboxStore = { leaseCrm: async () => [crmRow], claimSend: async () => true, finishCrm: fail }
  assert.deepEqual(await flushCrmOutbox(store), { sent: 1, retry: 0, failed: 0, skipped: 0 })
  assertLogged("CRM outbox: failed to store result e1")
})

test("CRM push failure logs the type or status; the stored result keeps its text", async () => {
  const stored: (string | undefined)[] = []
  const store: CrmOutboxStore = {
    leaseCrm: async () => [crmRow],
    claimSend: async () => true,
    finishCrm: async (_id, _token, result) => void stored.push(result.error),
  }
  enableCrmPush(() => {
    throw new TypeError(`cannot send ${CHAT}`)
  })
  await flushCrmOutbox(store)
  assertLogged("CRM outbox: push failed e1", /TypeError/)
  logged = []
  enableCrmPush(() => new Response(CHAT, { status: 503 }))
  await flushCrmOutbox(store)
  assertLogged("CRM outbox: push failed e1", /503/)
  assert.deepEqual(stored, [`cannot send ${CHAT}`, "HTTP 503"])
})

test("CRM outbox cron failure", async () => {
  enableCrmPush(() => Response.json({}))
  process.env.CRON_SECRET = "test"
  process.env.LINE_BOT_DATA_URL = "https://gateway.test"
  process.env.LINE_BOT_DATA_SECRET = "test"
  globalThis.fetch = (async () => Response.json({ error: { code: "XX000", message: CHAT } }, { status: 500 })) as typeof fetch
  const res = await cronGET(new Request("https://example.test/api/cron/crm-outbox", { headers: { authorization: "Bearer test" } }))
  assert.equal(res.status, 500)
  assertLogged("CRM outbox flush failed:")
})

// The code, type and request id come from a response body or header, so they are not trusted either
test("text in an upstream code, type or request id is not logged", async () => {
  process.env.BOT_DB = "crm"
  process.env.LINE_BOT_DATA_URL = "https://gateway.test"
  process.env.LINE_BOT_DATA_SECRET = "test"
  for (const code of [CHAT, { note: CHAT }, "0912345678", "my wall", "wang", "TEL_0912345678", "ERR_0912345678", "HELLO_WALL"]) {
    logged = []
    setBotDbsForTest(null)
    globalThis.fetch = (async () => Response.json({ error: { code, message: CHAT } }, { status: 500 })) as typeof fetch
    await loadHistory("U1")
    assertLogged("Failed to load chat history:", /status: 500, type: 'unrecognized'/)
    assert.doesNotMatch(logged.join(), /0912|my wall|wang|HELLO/)
  }
  for (const type of [CHAT, { note: CHAT }, [CHAT], "wang_error"]) {
    for (const id of ["call 0912345678", "req_0912345678"]) {
      const err = Anthropic.APIError.generate(500, { error: { type } }, undefined, new Headers({ "request-id": id }))
      assert.deepEqual(describeError(err), { status: 500, type: "unrecognized", requestId: "unrecognized" })
    }
  }
})

test("real upstream codes are kept", () => {
  for (const code of ["23514", "LB423", "40P01", "PGRST116", "ECONNRESET", "EAI_AGAIN", "ERR_INVALID_URL", "UND_ERR_SOCKET"]) {
    assert.equal(describeError(Object.assign(new Error(CHAT), { code })).type, code)
  }
  const err = Anthropic.APIError.generate(529, { error: { type: "overloaded_error" } }, undefined, new Headers({ "request-id": "req_011CSHoEeqs5C35K2UUqR7Fy" }))
  assert.deepEqual(describeError(err), { status: 529, type: "overloaded_error", requestId: "req_011CSHoEeqs5C35K2UUqR7Fy" })
})

/** Log arguments that use a caught error (other than via describeError or its name) or upstream text. */
function rawLogArgs(source: string): string[] {
  const file = ts.createSourceFile("x.tsx", source, ts.ScriptTarget.Latest, true)
  const banned = new Set(["text", "body"])
  const walk = (node: ts.Node, visit: (n: ts.Node) => boolean | void) => {
    if (visit(node) !== false) node.forEachChild((child) => walk(child, visit))
  }
  walk(file, (n) => {
    if (ts.isCatchClause(n) && n.variableDeclaration) banned.add(n.variableDeclaration.name.getText())
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "catch") {
      const handler = n.arguments[0]
      if (handler && (ts.isArrowFunction(handler) || ts.isFunctionExpression(handler))) handler.parameters.forEach((p) => banned.add(p.name.getText()))
    }
  })
  const found: string[] = []
  walk(file, (call) => {
    if (!ts.isCallExpression(call) || !/^console\.\w+$/.test(call.expression.getText())) return
    for (const arg of call.arguments) {
      walk(arg, (n) => {
        if (ts.isCallExpression(n) && n.expression.getText() === "describeError") return false
        if (ts.isPropertyAccessExpression(n)) {
          if (n.name.text === "name") return false
          if (["message", "error", "stack", "cause"].includes(n.name.text)) found.push(n.getText())
        }
        if (ts.isIdentifier(n) && banned.has(n.text)) found.push(n.text)
      })
    }
  })
  return found
}

test("the log scan sees multi-line calls and any caught variable name", () => {
  assert.deepEqual(rawLogArgs('try { f() } catch (boom) { console.error(\n  "x",\n  boom\n) }'), ["boom"])
  assert.deepEqual(rawLogArgs('p.catch((why) =>\n  console.error("x", `${why}`))'), ["why"])
  assert.deepEqual(rawLogArgs("p.catch(function (failure) { console.error(failure) })"), ["failure"])
  assert.deepEqual(rawLogArgs('console.error("x", result.error)'), ["result.error"])
  assert.deepEqual(rawLogArgs('try { f() } catch (err) { console.error("x", describeError(err), (err as Error).name) }'), [])
})

// Also covers worker/index.ts, which cannot be imported here (vinext entry)
test("no log call in src or worker prints a raw error or upstream text", () => {
  for (const dir of ["src", "worker"]) {
    for (const file of readdirSync(dir, { recursive: true, encoding: "utf8" })) {
      if (/\.tsx?$/.test(file)) assert.deepEqual(rawLogArgs(readFileSync(`${dir}/${file}`, "utf8")), [], `${dir}/${file}`)
    }
  }
})
