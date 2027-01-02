import assert from "node:assert/strict"
import { mock, test } from "node:test"
import { inspect } from "node:util"
import Anthropic from "@anthropic-ai/sdk"
import { handleAiChat } from "@/lib/ai/chat"
import { handleAiImage } from "@/lib/ai/image"
import { setBotDbsForTest, type BotDb } from "@/lib/botdb"

// Own file: the SDK reads ANTHROPIC_LOG once, when the cached client is built
Object.assign(process.env, { ANTHROPIC_LOG: "debug", ANTHROPIC_API_KEY: "test-anthropic", LINE_CHANNEL_ACCESS_TOKEN: "test-access-token" })

let asked = 0
globalThis.fetch = (async (input: RequestInfo | URL) => {
  if (String(input) === "https://api.line.me/v2/bot/message/reply") return Response.json({})
  if (String(input) !== "https://api.anthropic.com/v1/messages") throw new Error(`unexpected fetch ${input}`)
  asked++
  return Response.json({
    id: "msg_1", type: "message", role: "assistant", model: "claude-haiku-4-5-20251001",
    content: [{ type: "text", text: "客服回覆的句子" }], stop_reason: "end_turn", stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 1 },
  })
}) as typeof fetch

const printed: string[] = []
for (const level of ["debug", "info", "log", "warn", "error"] as const) {
  mock.method(console, level, (...args: unknown[]) => void printed.push(inspect(args, { depth: null })))
}

test("ANTHROPIC_LOG=debug does not print text or photo conversations", async () => {
  // A plain client does print them, so the silence below means something
  await new Anthropic().messages.create({ model: "claude-haiku-4-5", max_tokens: 1, messages: [{ role: "user", content: "對照用的句子" }] })
  assert.ok(printed.join("\n").includes("對照用的句子"))
  printed.length = 0

  const db = {
    recentMessages: async () => [{ role: "user", content: "客戶前一句" }, { role: "assistant", content: "客服前一句" }],
    insertMessage: async () => {},
  } as unknown as BotDb
  setBotDbsForTest({ primary: db, fallback: null })
  const turn = { accountId: "Ubot", webhookEventId: "e1", userId: "U1" }
  await handleAiChat("r1", "客戶這一句", turn)
  await handleAiImage("r2", "cGhvdG8=", { ...turn, webhookEventId: "e2" })
  assert.equal(asked, 3)
  assert.deepEqual(printed, [])
})
