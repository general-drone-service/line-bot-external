import type { ChatRow } from "@/lib/botdb"

// Whether a site can be flown is a flight-safety answer only a person may give. Questions are
// answered here before the AI sees them (asksAirspace), and AI replies pass the same word lists
// (guardFlyableClaim). Both prefer blocking too much. The lists follow the CRM bot's reviewed guard,
// drone168-6a88ccf5#2437 @7b482d3f bot/src/airspace/guard.ts. Two differences: drones are our service,
// so 無人機/drone alone does not block; and its "no company data, drop the reply" layer is left out,
// because most replies here ask for quote details. Keyword matching cannot catch every wording.

export const AIRSPACE_REPLY = "這要由專人確認，我們會再回覆您"

const SIMPLIFIED: Record<string, string> = {
  飞: "飛", 区: "區", 请: "請", 吗: "嗎", 许: "許", 无: "無", 机: "機", 场: "場", 没: "沒", 问: "問", 题: "題", 报: "報",
  备: "備", 价: "價", 这: "這", 说: "說", 并: "並", 间: "間", 为: "為", 确: "確", 从: "從", 洁: "潔", 预: "預", 约: "約", 费: "費",
  时: "時", 数: "數", 单: "單", 运: "運", 过: "過", 还: "還", 让: "讓", 业: "業", 员: "員", 审: "審", 给: "給", 电: "電", 话: "話",
  开: "開", 应: "應", 该: "該", 规: "規", 会: "會", 墙: "牆", 检: "檢", 楼: "樓", 栋: "棟", 层: "層", 够: "夠", 边: "邊", 里: "裡", 裏: "裡",
}
const toTraditional = (text: string) => text.replace(/./gu, (c) => SIMPLIFIED[c] ?? c)

/** Drops spaces, punctuation, emoji and invisible characters; folds full-width and simplified forms. */
const normalize = (text: string): string =>
  toTraditional(text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "")).replace(/可已/g, "可以")

// Phrases that contain 飛 but are not about flying at a site
const NEUTRAL = /drone168|飛手|(?:無人機|空拍|航拍)(?:課程|訓練|培訓|證照|執照)|飛行(?:時數|日誌|紀錄|記錄|教官|獎金|津貼|課程|訓練|培訓|原理|規劃|執照|證照|員|團隊|經驗)|flyers?/g
const NEGATED = /(?<!不是|並非|沒有|沒說|未必|不會)(?:不可以?|不能夠?|不得|無法|禁止|不准|不要|不宜|嚴禁)(?:自由|正常|直接)?(?:起飛|升空|飛行|飛)(?!的?(?:限制|規定))/g
const TOPIC = /空域|禁航|限航|限高|禁飛|限飛|(?<!交通)管制|航管|起飛|起降|升空|放飛|飛得|(?:能|可以?)上去(?!\d)|空拍|航拍|uav|airspace|takeoff/
const DRONE = "(?:無人機|空拍機)"
// Work the drone does for the customer: a service question, not an airspace one
const SERVICE = "[^#嗎呢吧]{0,8}(?:洗|潔|檢|巡|勘|評估|噴|塗)"
const CLAIM = new RegExp([
  "(?:可以?|能夠?|得以|允許|准許|核准|獲准|自由|放心|直接|正常|安全|適合|隨時|照常|沒問題|ok)[^#]{0,4}飛",
  "飛(?:行)?[^#]{0,4}(?:可以|沒問題|ok|安全|無虞|吧)",
  "(?:不是|並非|沒有|沒說|未必|不會)(?:不能|不可|禁止|不准|無法|不得)[^#]{0,4}飛",
  "(?:can|may|could|ok|okay|safe|allowed|free|clear|permitted|legal)[^#]{0,12}(?:fly|flight)",
  "(?:fly|flight)[^#]{0,12}(?:allowed|ok|clear|permitted|fine|safe)",
  "drones?[^#]{0,8}(?:allowed|ok|fine|permitted|legal)|nopermit|noneedtoapply",
  "照(?:樣|常)?飛|(?<!依)照(?:樣|常)?拍(?!照|攝)|(?<!照片[^#]{0,3})(?:直接|放心)拍(?!照|攝|幾|張|外牆|給|傳)",
  `${DRONE}(?:作業|使用|操作|施工)?[^#]{0,2}(?:受限|限制)|${DRONE}[^#]{0,6}(?:合法|違法)`,
].join("|"))
// "Can we use a drone here"; checked per clause so a later "also book a survey" cannot excuse it
const DRONE_USE = new RegExp(`(?:可以?|能夠?|允許|准許|開放)[^#]{0,4}(?:用|操作|出動|派|允許|准許|開放)${DRONE}(?!${SERVICE}|或)`)
// Questions only: typos, English, "use a drone here", next to an airport
const QUESTION = new RegExp([
  "飛(?:嗎|不飛|了沒)|飛[^#]{0,8}(?:限制|核准)|飛(?:無人機|空拍機)|fly",
  "民航局?[^#]{0,8}(?:核准|同意)",
  "機場(?!捷運|接送)[^#]{0,16}(?:可以|能|行)[^#]{0,10}(?:嗎|吧|$)",
  "(?:能|可以?)(?:非|肥|菲|啡|灰|輝|揮|匪)(?:嗎|吧|$)|空怕|控拍|航怕|杭拍|dorne|空欲|空浴|空遇|進航|近航|禁杭|限杭|管至區|管治區|官制區",
  `(?:use|using|have|bring)[^#]{0,4}drone|drones?(?:here|permit)|放${DRONE}|${DRONE}(?:可以|能|行|ok)嗎?$`,
].join("|"))
const PERMIT = /申請|報備|許可/
/** What a permit can be for besides flying. */
const OTHER_PERMIT = /管委會|管理(?:委員會|室|處)|路權|道路|報價|估價|勘查|場勘|外牆|公安|安全檢查|鷹架|夜間|補助|建照|課程|報名|應徵|加盟/
/** Our service by name says nothing about whether the site can be flown. */
const SERVICE_NAME = /(?:無人機|空拍機|drone)(?:外牆|高壓)?(?:清洗|清潔|洗|檢測|檢查|巡檢)/g
const FLIGHT_CUE = /飛|無人機|空拍|航拍|空域|民航|航空|drone|uav|flight|airspace/
/** Clearly about something else a customer asks. */
const OTHER = /報價|估價|價格|價錢|多少錢|費用|收費|預約|勘查|場勘|清洗|清潔|柔洗|淨洗|精洗|施工|時段|時間|平日|週末|週[一二三四五六日]|假日|夜間|檢查|檢測|巡檢|申報|公安|管委會|路權|鷹架|補助|發票|合約|付款|訂金|尾款|課程|報名|應徵|證照|保險|電話/
/** Short follow-ups that only make sense as "so can you fly?" right after the fixed reply. */
const FOLLOW_UP = /^[^#]{0,12}(?:(?:可以|能|行|ok|okay|確定|可行|沒問題|真的)(?:嗎|吧|不|嘛)|可不可以|能不能|行不行|呢)$|^(?:那|所以)(?:可以|能|行)$|areyousure|isitok|yesorno/
const BARE_YES = /^(?:是的?|對|當然|應該|基本上|通常)*(?:可以|沒問題|ok|okay|yes|行|能)(?:的|喔|哦|唷|啊|呀)*$/
/** The AI promising a person for this question in its own words; staff must hear about it. */
const PROMISED_PERSON = /(?:這|是否|能否|能不能|可不可以|地點)[^#]{0,20}由專人[^#]{0,4}(?:確認|回覆)/
/** Photo replies have no handoff tool, so any promise that a person will answer must reach staff. */
export const promisesPerson = (reply: string) => /(?:專人|同仁|同事)[^#]{0,8}(?:確認|回覆|答覆)/.test(normalize(reply))
/** Quote details worth keeping when a sentence cannot be split. */
const DETAIL = /\d|[路街巷號區]|社區|大樓|透天|廠房|商辦|太陽能/

const RECENT_MESSAGES = 6 // 3 turns
const recentlyAsked = (history: readonly ChatRow[]) =>
  history.slice(-RECENT_MESSAGES).some((m) => m.role === "assistant" && m.content.includes(AIRSPACE_REPLY))

/** Customers often separate sentences with a space, or only with 嗎. */
const clauses = (text: string) => text.split(/[，。？！；,.?!;\s]|(?<=[嗎吗呢])/).map(normalize)

/** Permits block by default. A clause passes only if it names another purpose and nothing in `context` mentions flying. */
const asksPermit = (text: string, context: string) => {
  const flying = FLIGHT_CUE.test(normalize(context).replace(NEUTRAL, "#").replace(SERVICE_NAME, "#"))
  return clauses(text).some((clause) => PERMIT.test(clause) && (flying || !OTHER_PERMIT.test(clause)))
    // Punctuation or line breaks inside the word itself
    || (PERMIT.test(normalize(text)) && !PERMIT.test(toTraditional(text)))
}

/** One list for questions and replies, so a word cannot be added to only one side. */
const touchesFlight = (text: string, context = text) => {
  const n = normalize(text).replace(NEUTRAL, "#")
  return TOPIC.test(n) || CLAIM.test(n.replace(NEGATED, "#")) || [n, ...clauses(text)].some((c) => DRONE_USE.test(c))
    || asksPermit(text, context)
}

const mentionsFlying = (text: string) => {
  const n = normalize(text).replace(NEUTRAL, "#")
  return touchesFlight(text) || CLAIM.test(n) || QUESTION.test(n)
}

/** The message asks about airspace, flying or flight permits, or follows up on such a question. */
export function asksAirspace(text: string, history: readonly ChatRow[]): boolean {
  if (mentionsFlying(text)) return true
  const n = normalize(text).replace(NEUTRAL, "#")
  if (n.includes("#") || OTHER.test(n)) return false
  return recentlyAsked(history) && FOLLOW_UP.test(n)
}

/** Replaces a whole AI reply that sounds like a flight or airspace conclusion, or that carries the [AIRSPACE] mark. */
export function guardFlyableClaim(reply: string, history: readonly ChatRow[], userText = ""): string {
  const n = normalize(reply).replace(NEUTRAL, "#")
  const blocked = touchesFlight(reply, `${reply}\n${userText}`) || PROMISED_PERSON.test(n) || (recentlyAsked(history) && BARE_YES.test(n))
  return blocked ? AIRSPACE_REPLY : reply
}

// The flying question as a run of these words. Cutting whole runs, never single characters, keeps
// addresses such as 能仁路 or 飛翔路 as the customer wrote them.
const ASK = "請問|想問|可不可以|能不能|能否|可否|可以|能夠?|是不是|是否|有沒有|算不算|算|要不要|需不需要|需要|要|不用|在|是|屬於|有|直接|自由|先|去|跟|向|使用|用|出動|操作|放"
const FLY = "無人機|空拍機?|航拍|起飛|起降|升空|放飛|飛行|飛得了|飛|禁航區?|禁飛區?|限航區?|限飛區?|管制區?|空域|申請|報備|許可|民航局?"
const FLYING_QUESTION = new RegExp(`(?:(?:${ASK})+(?:${FLY})|(?:無人機|空拍機?|航拍|飛行|飛無人機|飛空拍機|禁航|空域))(?:${ASK}|${FLY}|作業|限制|問題|到)*[嗎呢吧]?`, "g")

/** Cuts the flying question out of a sentence. Simplified forms map one to one, so positions carry over. */
function cutFlyingQuestion(part: string): string {
  let out = ""
  let from = 0
  for (const m of toTraditional(part).matchAll(FLYING_QUESTION)) {
    out += part.slice(from, m.index)
    from = m.index + m[0].length
  }
  return (out + part.slice(from)).replace(/[嗎吗]?[？?]*$/, "").trim()
}

/** History for the AI without the airspace exchange, but with any quote details sent along with it. */
export function withoutAirspaceTurns(history: readonly ChatRow[]): ChatRow[] {
  return history.flatMap((m, i) => {
    if (m.content === AIRSPACE_REPLY) return []
    if (m.role !== "user" || history[i + 1]?.content !== AIRSPACE_REPLY) return [m]
    const rest = m.content
      .split(/(?<=[，。？！；,?!;\n嗎吗])/)
      .map((part) => {
        if (!mentionsFlying(part)) return part
        const detail = cutFlyingQuestion(part)
        return DETAIL.test(detail) || OTHER.test(normalize(detail)) ? detail : ""
      })
      .join("")
      .trim()
    return DETAIL.test(rest) || OTHER.test(normalize(rest)) ? [{ ...m, content: rest }] : []
  })
}
