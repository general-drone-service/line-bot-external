import type { ChatRow } from "@/lib/botdb"

// Whether a site can be flown is a flight-safety answer only a person may give. Questions are
// answered here before the AI sees them (asksAirspace), and AI replies pass a last check
// (guardFlyableClaim). Both prefer blocking too much. Matching rules come from the CRM bot,
// drone168-6a88ccf5#2437 @40d9ab2c bot/src/airspace/guard.ts, plus the gaps its second review found;
// the exempt words are the customers'. Keyword matching cannot catch every wording.

export const AIRSPACE_REPLY = "這要由專人確認，我們會再回覆您"

const SIMPLIFIED: Record<string, string> = {
  飞: "飛", 区: "區", 请: "請", 吗: "嗎", 许: "許", 准: "准", 无: "無", 机: "機", 场: "場", 没: "沒", 问: "問", 题: "題", 报: "報",
  备: "備", 价: "價", 这: "這", 说: "說", 并: "並", 间: "間", 为: "為", 确: "確", 从: "從", 洁: "潔", 预: "預", 约: "約", 费: "費",
}

/** Drops spaces, punctuation, emoji and invisible characters; folds full-width and simplified forms. */
const normalize = (text: string): string =>
  text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "").replace(/./gu, (c) => SIMPLIFIED[c] ?? c).replace(/可已/g, "可以")

// Phrases that contain 飛 or 申請 but are not about flying at a site
const NEUTRAL = /飛手|(?:無人機|空拍|航拍)(?:課程|訓練|培訓|證照|執照)|飛行(?:時數|日誌|紀錄|記錄|教官|獎金|津貼|課程|訓練|培訓|原理|規劃|執照|證照|員|團隊|經驗)|申請(?:報價|估價|勘查|場勘)|flyers?/g
const NEGATED = /(?<!不是|並非|沒有|沒說|未必|不會)(?:不可以?|不能夠?|不得|無法|禁止|不准|不要|不宜|嚴禁)(?:自由|正常|直接)?(?:起飛|升空|飛行|飛)(?!的?(?:限制|規定))/g
const TOPIC = /空域|禁航|限航|禁飛|限飛|管制區|航管|起飛|升空|airspace|takeoff/
const CLAIM = new RegExp([
  "(?:可以?|能夠?|得以|允許|准許|核准|獲准|自由|放心|直接|正常|安全|適合|隨時|照常|沒問題|ok)[^#]{0,4}飛",
  "飛(?:行)?[^#]{0,4}(?:可以|沒問題|ok|安全|無虞|吧)",
  "(?:不是|並非|沒有|沒說|未必|不會)(?:不能|不可|禁止|不准|無法|不得)[^#]{0,4}飛",
  "(?:can|may|could|ok|okay|safe|allowed|free|clear|permitted|legal)[^#]{0,12}(?:fly|flight)",
  "(?:fly|flight)[^#]{0,12}(?:allowed|ok|clear|permitted|fine|safe)",
  "(?:可以?|能夠?|允許|直接|放心|隨時|沒問題)[^#]{0,2}(?:空拍|航拍)|(?:空拍|航拍)[^#]{0,4}(?:可以|沒問題|ok)",
  "(?:不用|不需要?|不必|免|無須|無需)(?:另外|再|先|特別|向民航局)?(?:申請|報備|許可)(?!報價|估價|勘查|路權)",
  "drones?[^#]{0,8}(?:allowed|ok|fine|permitted|legal)|nopermit",
].join("|"))
// Questions only: permits, typos, English, "use a drone here", next to an airport
const QUESTION = new RegExp([
  "飛(?:嗎|不飛|得|了沒)|飛[^#]{0,8}(?:申請|許可|報備|核准|限制)|fly",
  "民航局?[^#]{0,8}(?:申請|許可|報備|核准|同意)|(?:無人機|空拍機?|航拍)[^#]{0,8}(?:申請|許可|報備)|報備",
  "機場(?!捷運|接送)[^#]{0,16}(?:可以|能|行)[^#]{0,10}(?:嗎|吧|$)",
  "(?:能|可以?)(?:非|肥|菲|啡|灰)(?:嗎|吧|$)|空欲|空浴|空遇|進航|近航|禁杭|限杭|管至區|管治區|官制區",
  "(?:空拍|航拍)[^#]{0,4}(?:嗎|可以)|(?:use|using|have|bring)[^#]{0,4}drone|drones?(?:here|allowed|ok|permit)|放(?:無人機|空拍機)|(?:無人機|空拍機)(?:可以|能|行|ok)嗎?$",
].join("|"))
const APPLY = /(?:要不要|需不需要|該不該|用不用|需要|必須|是否|要)[^#]{0,6}申請/
/** Clearly about something else a customer asks. */
const OTHER = /報價|估價|價格|價錢|多少錢|費用|收費|預約|勘查|場勘|清洗|清潔|柔洗|淨洗|精洗|施工|時段|時間|平日|週末|週[一二三四五六日]|假日|夜間|檢查|檢測|巡檢|申報|公安|管委會|路權|鷹架|補助|發票|合約|付款|訂金|尾款|課程|報名|應徵|證照|保險|電話/
/** Short follow-ups that only make sense as "so can you fly?" right after the fixed reply. */
const FOLLOW_UP = /^[^#]{0,12}(?:(?:可以|能|行|ok|okay|確定|可行|沒問題|真的)(?:嗎|吧|不|嘛)|可不可以|能不能|行不行|呢)$|^(?:那|所以)(?:可以|能|行)$|areyousure|isitok|yesorno/
const BARE_YES = /^(?:是的?|對|當然|應該|基本上|通常)*(?:可以|沒問題|ok|okay|yes|行|能)(?:的|喔|哦|唷|啊|呀)*$/
/** Quote details worth keeping when a sentence cannot be split. */
const DETAIL = /\d|[路街巷號區]|社區|大樓|透天|廠房|商辦|太陽能/

const RECENT_MESSAGES = 6 // 3 turns
const recentlyAsked = (history: readonly ChatRow[]) =>
  history.slice(-RECENT_MESSAGES).some((m) => m.role === "assistant" && m.content.includes(AIRSPACE_REPLY))

const mentionsFlying = (text: string) => {
  const n = normalize(text).replace(NEUTRAL, "#")
  return TOPIC.test(n) || CLAIM.test(n) || QUESTION.test(n)
}

/** The message asks about airspace, flying or flight permits, or follows up on such a question. */
export function asksAirspace(text: string, history: readonly ChatRow[]): boolean {
  if (mentionsFlying(text)) return true
  const n = normalize(text).replace(NEUTRAL, "#")
  if (n.includes("#") || OTHER.test(n)) return false
  return APPLY.test(n) || (recentlyAsked(history) && FOLLOW_UP.test(n))
}

/** Replaces a whole AI reply that sounds like a flight or airspace conclusion. */
export function guardFlyableClaim(reply: string, history: readonly ChatRow[]): string {
  const n = normalize(reply).replace(NEUTRAL, "#")
  const claims = n.replace(NEGATED, "#")
  const blocked = TOPIC.test(claims) || /禁飛/.test(n) || CLAIM.test(claims) || (recentlyAsked(history) && BARE_YES.test(n))
  return blocked ? AIRSPACE_REPLY : reply
}

/** History for the AI without the airspace exchange, but with any quote details sent along with it. */
export function withoutAirspaceTurns(history: readonly ChatRow[]): ChatRow[] {
  return history.flatMap((m, i) => {
    if (m.content === AIRSPACE_REPLY) return []
    if (m.role !== "user" || history[i + 1]?.content !== AIRSPACE_REPLY) return [m]
    const rest = m.content.split(/(?<=[，。？！；,?!;\n])/).filter((part) => !mentionsFlying(part)).join("").trim()
    if (rest) return DETAIL.test(rest) || OTHER.test(normalize(rest)) ? [{ ...m, content: rest }] : []
    return DETAIL.test(m.content) || OTHER.test(normalize(m.content)) ? [m] : []
  })
}
