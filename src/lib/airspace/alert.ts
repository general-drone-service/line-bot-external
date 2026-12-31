import { botDbs, type ChatRow } from "@/lib/botdb"
import { describeError } from "@/lib/errors"
import { requestHumanHandoff } from "@/lib/services/notify"

const QUIET_MS = 2 * 60 * 60 * 1000

// A bot_pause row under its own key, so it expires like a pause but never pauses the customer
const quietKey = (userId: string) => `airspace-alert:${userId}`

/**
 * Tells staff without pausing the bot, so it keeps collecting quote details. At most one delivered
 * alert per customer in 2 hours, because the hourly alert quota is shared with human handoffs.
 * shortcut: a failed alert is only logged, staff do not see it; add a staff-visible record once one exists.
 */
export async function alertAirspaceQuestion(userId: string, history: ChatRow[], userText: string) {
  const db = botDbs().primary
  try {
    const until = await db.pausedUntil(quietKey(userId))
    if (until && new Date(until) > new Date()) return
  } catch (err) {
    console.error("Airspace alert: could not read the last alert, sending anyway", describeError(err))
  }

  const lastMessages = [...history, { role: "user", content: userText }].map((m) => `${m.role}: ${m.content}`)
  if (!(await requestHumanHandoff({ userId, reason: "客戶問能不能飛", lastMessages }))) return
  try {
    await db.setPause(quietKey(userId), new Date(Date.now() + QUIET_MS).toISOString())
  } catch (err) {
    console.error("Airspace alert: sent, but could not be recorded", describeError(err))
  }
}
