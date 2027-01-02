import type Anthropic from "@anthropic-ai/sdk"
import { describeError } from "@/lib/errors"
import { searchKnowledge } from "@/lib/knowledge"
import { requestHumanHandoff } from "@/lib/services/notify"
import { pauseBot } from "@/lib/services/bot-pause"
import { loadHistory } from "./history"

// Staff read every message in the LINE OA anyway, so the customer always hears a person will reply.
// The alert to manager only speeds that up; when it did not go out, add the phone number.
const HANDOFF_SENT =
  "已將需求轉給負責同仁，機器人已暫停自動回覆。請告訴客戶：已將您的需求轉給負責同仁，會由專人回覆您。"
const HANDOFF_UNSENT =
  "通知沒有送出，但負責同仁會查看這個 LINE 官方帳號的訊息。請告訴客戶：已記錄您的需求，會由專人回覆您；如需電話聯繫，可撥打 02-7733-7678。不要讓客戶以為沒有人處理。"

export const TOOLS: Anthropic.Tool[] = [
  {
    name: "search_knowledge",
    description:
      "搜尋公司知識庫，找出與客戶問題相關的資訊。用於回答服務內容、價格、流程、法規等問題。",
    input_schema: {
      type: "object" as const,
      properties: {
        query: {
          type: "string",
          description: "搜尋關鍵詞或問題摘要",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "request_human",
    description:
      "轉接真人客服。當你無法回答客戶的問題、客戶明確要求跟真人說話、或遇到需要人工處理的情況時使用。",
    input_schema: {
      type: "object" as const,
      properties: {
        reason: {
          type: "string",
          description: "轉接原因摘要",
        },
      },
      required: ["reason"],
    },
  },
]

export interface ToolResult {
  tool_use_id: string
  content: string
}

export async function executeTool(
  name: string,
  toolUseId: string,
  input: Record<string, unknown>,
  userId?: string
): Promise<ToolResult> {
  switch (name) {
    case "search_knowledge": {
      const query = input.query as string
      const chunks = await searchKnowledge(query)
      if (chunks.length === 0) {
        return { tool_use_id: toolUseId, content: "知識庫中沒有找到相關資訊。" }
      }
      const text = chunks
        .map((c) => `[${c.source}${c.heading ? " > " + c.heading : ""}]\n${c.content}`)
        .join("\n\n---\n\n")
      return { tool_use_id: toolUseId, content: text }
    }

    case "request_human": {
      // Model-supplied input: never trust its shape
      const reason = typeof input.reason === "string" && input.reason.trim() ? input.reason : "（未說明原因）"

      // Pause first so the bot never claims a handoff while it would keep replying
      if (userId) {
        try {
          await pauseBot(userId)
        } catch (err) {
          console.error("request_human: failed to pause bot", describeError(err))
          return {
            tool_use_id: toolUseId,
            content: HANDOFF_UNSENT,
          }
        }
      }

      const history = userId ? await loadHistory(userId) : []
      const lastMessages = history.slice(-6).map((m) => `${m.role}: ${m.content}`)

      const delivered = await requestHumanHandoff({
        userId: userId ?? "unknown",
        reason,
        lastMessages,
      })
      // The pause stays: undoing it could clear a concurrent handoff that did reach staff,
      // and the customer is given the phone number instead
      if (!delivered) return { tool_use_id: toolUseId, content: HANDOFF_UNSENT }

      return {
        tool_use_id: toolUseId,
        content: HANDOFF_SENT,
      }
    }

    default:
      return { tool_use_id: toolUseId, content: `Unknown tool: ${name}` }
  }
}
