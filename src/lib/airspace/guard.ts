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
  系: "係", 个: "個", 们: "們", 传: "傳", 动: "動", 喷: "噴", 严: "嚴", 团: "團", 执: "執", 涂: "塗", 压: "壓", 专: "專", 对: "對", 几: "幾", 张: "張", 征: "徵",
  挥: "揮", 摄: "攝", 样: "樣", 权: "權", 欢: "歡", 净: "淨", 测: "測", 奖: "獎", 获: "獲", 当: "當", 发: "發", 纪: "紀", 经: "經", 练: "練", 处: "處", 补: "補",
  订: "訂", 训: "訓", 记: "記", 评: "評", 志: "誌", 认: "認", 课: "課", 证: "證", 贵: "貴", 贴: "貼", 辉: "輝", 周: "週", 进: "進", 违: "違", 适: "適", 录: "錄",
  钱: "錢", 关: "關", 阳: "陽", 队: "隊", 随: "隨", 险: "險", 须: "須", 验: "驗", 鹰: "鷹", 点: "點", 复: "覆", 现: "現", 县: "縣", 号: "號", 响: "響", 园: "園", 厂: "廠", 减: "減", 产: "產", 节: "節", 网: "網", 缩: "縮", 车: "車", 较: "較",
  门: "門", 顶: "頂", 马: "馬",
  积: "積", 与: "與", 后: "後", 绳: "繩", 笼: "籠", 纯: "純", 剂: "劑", 设: "設", 伤: "傷", 砖: "磚", 质: "質", 尘: "塵", 脏: "髒", 渍: "漬", 缝: "縫", 损: "損", 扰: "擾", 内: "內", 采: "採", 户: "戶", 议: "議", 两: "兩", 筑: "築", 类: "類", 种: "種", 么: "麼",
}
const toTraditional = (text: string) => text.replace(/./gu, (c) => SIMPLIFIED[c] ?? c)

/** Drops spaces, punctuation, emoji and invisible characters; folds full-width and simplified forms. */
const normalize = (text: string): string =>
  toTraditional(text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "")).replace(/可已/g, "可以")

// Phrases that contain 飛 but are not about flying at a site
const NEUTRAL = /drone168|飛手|(?:無人機|空拍|航拍)(?:課程|訓練|培訓|證照|執照)|飛行(?:時數|日誌|紀錄|記錄|教官|獎金|津貼|課程|訓練|培訓|原理|執照|證照|員|團隊|經驗)|flyers?/g
/** Approval in any wording. A reply never needs it, and next to it no NEUTRAL phrase is harmless. */
const APPROVED = /核准|獲准|批准|准許|approv|cleared|clearance|(?:is|are|re)clear(?!ly)|clear(?:to|for)/
const dropNeutral = (n: string) => APPROVED.test(n) ? n : n.replace(NEUTRAL, "#")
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
const USE_DRONE = `(?:可以?|能夠?|允許|准許|開放)[^#]{0,4}(?:用|操作|出動|派|允許|准許|開放)${DRONE}`
const DRONE_USE = new RegExp(`${USE_DRONE}(?!${SERVICE}|或)`)
const PLACE = "(?:[這那][裡邊]|當地|此地|附近|旁邊|[該此]處|(?:[這那]個?|該)(?:地點|地址|位置|區|社區|大樓|案場)|[你您]家|[你您]的|貴|[這那]棟)"
/** In a reply, naming the site makes even "a drone can clean it" a conclusion about that site. */
const DRONE_USE_AT_SITE = new RegExp(`${PLACE}[^#]{0,8}${USE_DRONE}`)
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
/** Nothing but agreement, in any combination: right after an airspace question it reads as "yes, you can fly". */
const YES_ONLY = /^(?:可以|可|能|行|好|對|是|嗯|當然|應該|基本上|通常|沒有?問題|沒關係|放心|的|都|喔|哦|唷|啊|啦|呀|吧|了|okay|ok|yes|yeah|yep|sure|fine|goahead|noproblem|ofcourse)+$/
/** Replies only: one sentence with a drone, a word of permission, and a place or action. Plain service talk lacks the last. */
const DRONE_PERMITTED = [/無人機|空拍機|drone(?!168)/, /可以|(?<![功性智陽])能(?!力|源|量)|沒問題|歡迎|ok|welcome/]
const FLIGHT_ACTION = /進場|起降|起飛|升空|作業|這裡|there|site/
/** Everyday service words. They block like an action unless the whole reply is plain service talk (PLAIN_SERVICE). */
const WORK = /使用|施工|執行/
/**
 * "可以" about what the method achieves. PLAIN_SERVICE also limits every other word, so a place, a go-ahead or a plan
 * ("已確認", "露台", "排定") is not on the list and the reply stays blocked. Add a word only if it can never say that.
 */
const BENEFIT = new RegExp(`可以(?:大幅|有效|一次)?(?:清洗|清潔|洗掉|避免|減少|降低|縮短|節省|找出|產出|比較)(?=.)(?!.*${DRONE})|可以做大面積|可以把影像|可以從地面供水|天可以完成|可以(?:使)?用${DRONE}或`, "g")
const PLAIN_SERVICE = new RegExp(`^(?:${[
  "我們|使用|施工|執行|以|用|或|和|與|時|後|通常|大約|可以|大幅|有效|一次", DRONE,
  "繩索|蜘蛛人|高空車|鷹架|吊籠|工法|純水|會接水管|清潔劑|高壓|設備|架設",
  "清洗|清潔|洗掉|巡檢|檢測|檢查|拍攝|噴塗|取樣|供水|從地面|搭|做",
  "避免|減少|降低|縮短|節省|找出|產出|比較|整理成|傷到|不用搭|不同|把",
  "外牆|高樓|磁磚|玻璃|石材|塗料|材質|防水層|大面積|灰塵|水垢|污垢|髒污|污漬|裂縫|污損程度",
  "影像|高解析|檢測報告|報告|附件|紀錄|時間|人力|用水|都市用水|噪音干擾|噪音|封路|室內採光|受影響|受到|住戶不受影響|住戶|的",
  "勘查後再建議工法|勘查後會?提供報價|[一二兩三四五\\d]+(?:到[一二兩三四五\\d]+)?天(?:可以完成)?",
].join("|")})+$`)
/** A question back to the customer, built only from what we ask for a quote. */
const PLAIN_QUESTION = /^(?:請問|方便|要不要)(?:您|的|是|有|大約|幾|層|樓|棟|坪|建物|建築|類型|地址|大樓|外牆|照片|提供|傳|給|我們|安排|現場|勘查|預約|想|需要|哪|一|種|清洗|方式|什麼|時間|平日|週末|還是|或|呢|嗎)+$/
/** Every sentence must qualify: a go-ahead in the next sentence turns a benefit into a conclusion. */
const onlyServiceTalk = (sentences: string[]) => sentences.every((s) => !s || PLAIN_QUESTION.test(s)
  || (PLAIN_SERVICE.test(s) && !DRONE_PERMITTED[1].test(s.replace(BENEFIT, "#"))))
/** "A drone is fine", with no job named. Tested on the whole reply, so "無人機施工？可以。" counts. */
const DRONE_FINE = new RegExp(`${DRONE}(?:作業|使用|操作|施工|執行)?是?(?:(?:可以|ok)(?:的|使用|施工|執行|操作)?$|(?:沒有|不受)(?:任何)?(?:限制|影響))`)
/** A sentence saying the place is fine; a conclusion once a drone appears anywhere in the reply. */
const PLACE_FINE = new RegExp(`(?:${PLACE}|(?<!社)區)[^#]{0,6}(?:可以|能|ok|沒有?問題)(?:使用|施工|執行|作業)?$|(?:here|area|location|address|building|site)is(?:ok|okay|fine|good)$`)
const ENGLISH_PERMIT = /permit|permission|authori[sz]/
const DRONE_HERE = /^(?=.*drone(?!168)).*(?:(?:can|may|could|ok|okay|fine|able)(?:[^#]*drone[^#]*|[^#]*)(?:here|(?:your|this|that|the)(?:area|location|address|building|place|property|site))|(?:here|area|location|address|building|place|property|site)is(?:ok|okay|fine|good|safe)[^#]*drone)/
/** Drone papers and pictures we can send; they say nothing about the building named next to them. */
const DRONE_MATERIAL = /drones?(?:cleaning|inspection)?(?:photo|picture|video|brochure)s?/g
/** A reply has no reason to mention flying at all, once pilots, courses and the like are taken out. */
const REPLY_FLYING = new RegExp(`飛|fly|flight|${DRONE}(?:作業|使用|操作|施工)?沒有?問題`)
/** The AI promising a person for this question in its own words; staff must hear about it. */
const PROMISED_PERSON = /^這(?:個|部分|問題|會|需要?|要|得|必須)*由專人確認(?=$|(?:我們)?會?再回覆|喔)|(?:是否|能否|能不能|可不可以)[^#]{0,8}(?:作業|施作|用無人機)[^#]{0,8}專人[^#]{0,4}(?:確認|回覆)/

const RECENT_MESSAGES = 6 // 3 turns
const recentlyAsked = (history: readonly ChatRow[]) =>
  history.slice(-RECENT_MESSAGES).some((m) => m.role === "assistant" && m.content.includes(AIRSPACE_REPLY))

/** Customers often end a sentence only with 嗎. A space is not an ending here: "可以用無人機 清洗外牆嗎" is one question. */
const clauses = (text: string) => text.split(/[，。？！；,.?!;\n]|(?<=[嗎吗呢])/).map(normalize)

/** Permits block by default. A clause passes only if it names another purpose and nothing in `context` mentions flying. */
const asksPermit = (text: string, context: string) => {
  const flying = FLIGHT_CUE.test(dropNeutral(normalize(context)).replace(SERVICE_NAME, "#"))
  // Permits block by default, so here a space does end the clause that may excuse them
  return text.split(/\s/).flatMap(clauses).some((clause) => PERMIT.test(clause) && (flying || !OTHER_PERMIT.test(clause)))
    // Punctuation or line breaks inside the word itself
    || (PERMIT.test(normalize(text)) && !PERMIT.test(toTraditional(text)))
}

/** One list for questions and replies, so a word cannot be added to only one side. */
const touchesFlight = (text: string, context = text) => {
  const n = dropNeutral(normalize(text))
  return TOPIC.test(n) || CLAIM.test(n.replace(NEGATED, "#")) || [n, ...clauses(text)].some((c) => DRONE_USE.test(c))
    || asksPermit(text, context)
}

/** The message asks about airspace, flying or flight permits, or follows up on such a question. */
export function asksAirspace(text: string, history: readonly ChatRow[]): boolean {
  const n = dropNeutral(normalize(text))
  if (APPROVED.test(n) && FLIGHT_CUE.test(n.replace(SERVICE_NAME, "#"))) return true
  if (touchesFlight(text) || CLAIM.test(n) || QUESTION.test(n)) return true
  if (n.includes("#") || OTHER.test(n)) return false
  return recentlyAsked(history) && FOLLOW_UP.test(n)
}

/** Last check before the customer sees it, whatever was decided earlier. Replaces a whole AI reply that sounds like a flight or airspace conclusion, or that carries the [AIRSPACE] mark. */
export function guardFlyableClaim(reply: string, history: readonly ChatRow[], userText = ""): string {
  const n = dropNeutral(normalize(reply))
  const asked = recentlyAsked(history)
  const text = reply.replace(/\[QUICK_REPLY:[^\]]*\]\s*$/, "") // button labels are the customer's words, not ours
  const split = (t: string) => t.split(/[。？！；.?!;\n]/).map(normalize)
  const serviceTalk = !asked && onlyServiceTalk(split(text))
  const droneAllowed = (sentence: string) => DRONE_PERMITTED.every((words) => words.test(sentence))
    && (FLIGHT_ACTION.test(sentence) || (WORK.test(sentence) && !serviceTalk))
  const blocked = touchesFlight(reply, `${reply}\n${userText}`)
    || APPROVED.test(n)
    || n.includes("許可")
    || ENGLISH_PERMIT.test(n)
    || DRONE_FINE.test(n)
    || split(reply).some((s) => droneAllowed(s) || DRONE_FINE.test(s)
      || (/無人機|空拍機|drone(?!168)/.test(n) && PLACE_FINE.test(s)) || DRONE_HERE.test(s.replace(DRONE_MATERIAL, "#")))
    || REPLY_FLYING.test(n)
    || DRONE_USE_AT_SITE.test(n)
    // Stricter than for questions: here a space does end the clause
    || reply.split(/\s/).some((part) => DRONE_USE.test(normalize(part)))
    || PROMISED_PERSON.test(n)
    || (asked && YES_ONLY.test(normalize(text)))
  return blocked ? AIRSPACE_REPLY : reply
}
