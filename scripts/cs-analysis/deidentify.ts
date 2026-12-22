/**
 * De-identifies customer-service chat exports before any analysis (Teddy LINE #1435).
 * Plan: ~/drone168/.harness/line-bot-external-cs-analysis-plan-20261107.md §5.
 * Rule based on purpose: no LLM or network call, so raw customer text never leaves the machine.
 * shortcut: rules miss some free-text names and addresses, so clean output is still internal data.
 */

/** Shape of one Meta "Download your information" message_N.json. */
export interface MetaThread {
  participants?: { name: string }[]
  messages: MetaMessage[]
}

export interface MetaMessage {
  sender_name: string
  timestamp_ms: number
  content?: string
  photos?: unknown[]
  videos?: unknown[]
  files?: unknown[]
  audio_files?: unknown[]
  gifs?: unknown[]
}

export interface CleanMessage {
  speaker: string
  /** Days since the thread's first message. */
  day: number
  /** 0 = Sunday, Asia/Taipei. */
  weekday: number
  hour: number
  text: string
  /** Length of the original text, before masking. */
  length: number
  hasAttachment: boolean
}

export interface CleanThread {
  thread: string
  messages: CleanMessage[]
}

/** Meta writes UTF-8 bytes as latin-1 code points; text with any char above 0xFF is already fine. */
export function fixMetaText(s: string): string {
  return /^[\u0000-ÿ]*$/.test(s) ? Buffer.from(s, "latin1").toString("utf8") : s
}

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g
const URL_RE = /https?:\/\/[!-~]+/g
const PHONE = /(?<!\d)(?:\+?886[-.\s]?|\(0\d{1,3}\)\s?|0)\d{1,4}(?:[-.\s]?\d{3,4}){1,2}(?!\d)|(?<!\d)9\d{8}(?!\d)|[〇零一二三四五六七八九]{8,}/g
const NATIONAL_ID = /[A-Z][12]\d{8}/g
const EIGHT_DIGITS = /(?<!\d)\d{8}(?!\d)/g
// The platform's own user, group and room ids.
const LINE_USER_ID = /(?<![A-Za-z0-9])[UCR][0-9a-f]{32}(?![A-Za-z0-9])/gi
// After an explicit "ID"/"帳號" any token is an account, even a product name.
const ACCOUNT_LABELLED = /(?<![A-Za-z])(?:(?:line|賴)\s?的?\s?)?(?:id|帳號)\s?(?:就?是|為|叫)?\s?[:：=]?\s?@?[A-Za-z0-9][\w.-]{3,19}/gi
// After "LINE"/"賴" alone, over-masks an English word but keeps "LINE Pay" and the like.
const LINE_ID_CUED = /(?<![A-Za-z])(?:line|賴)\s?的?\s?(?:加|搜尋?)?\s?(?:是|為|叫)?\s?[:：=]?\s?(?!(?:pay|bot|app|official|notify|today)(?![\w.-]))[A-Za-z0-9][\w.-]{3,19}/gi
const AT_ID = /(?<![\w.])@[A-Za-z0-9][\w.-]{2,19}/g
// An id sent on its own: starts with a letter and has a digit or underscore, so sizes ("300m2") stay.
const ID_LIKE = /(?<![\w.@-])(?=[A-Za-z][A-Za-z.-]*[\d_])[A-Za-z][\w.-]{4,19}(?![\w.-])/g
const MONEY = /(?:NT\$|\$)\s?\d[\d,]*(?:\.\d+)?|\d[\d,]*(?:\.\d+)?\s?(?:萬|元|塊)/g
const COUNTY = "((?:臺北|台北|新北|桃園|臺中|台中|臺南|台南|高雄|基隆|新竹|嘉義|苗栗|彰化|南投|雲林|屏東|宜蘭|花蓮|臺東|台東|澎湖|金門|連江)[市縣])"
const CJK = "\\u4e00-\\u9fff"
const NUM = `[\\d〇零一二三四五六七八九十百千]+`
const NO = `${NUM}(?:[-之]${NUM})?`
// Start only at the head of a number, or a long run of digits is rescanned from every position.
const NUM_HEAD = "(?<![\\d〇零一二三四五六七八九十百千])"
// House number parts in order; customers put spaces around the digits.
const HOUSE = `(?:\\s?${NUM}\\s?巷)?(?:\\s?${NUM}\\s?弄)?(?:\\s?${NO}\\s?號(?:之${NUM})?)?(?:\\s?${NUM}\\s?[樓Ff](?:之${NUM})?)?`
// shortcut: without a county the road name can swallow up to 4 preceding words; upgrade if that hurts classification.
const ADDRESS = new RegExp(
  `(?:${COUNTY})?(?:[${CJK}]{1,3}[區鄉鎮市])?[${CJK}\\d]{1,4}?(?:路(?!權)|街|大道)(?:\\s?${NUM}\\s?段)?${HOUSE}`,
  "g",
)
// Without a county the village needs a number or a district: "這里" and "公里" are not villages.
const ADDRESS_NO_ROAD = new RegExp(
  [
    `${COUNTY}(?:[${CJK}]{1,3}?[區鄉鎮市])?(?:[${CJK}]{1,3}?[里村])?\\s?${NUM}\\s?鄰${HOUSE}`,
    `${COUNTY}[${CJK}]{1,3}?[區鄉鎮市](?:[${CJK}]{2,3}?[里村])?${HOUSE}`,
    `[${CJK}]{2}[區鄉鎮市][${CJK}]{2,3}?[里村](?:\\s?${NUM}\\s?鄰)?${HOUSE}`,
    `(?:(?![住在是])[${CJK}]){2,3}[里村區鄉鎮](?:\\s?${NUM}\\s?鄰${HOUSE}|\\s?${NO}\\s?號${HOUSE})`,
    `門牌(?:號碼?)?\\s?[是為:：]?\\s?${NO}\\s?號?${HOUSE}`,
    `${NUM_HEAD}${NUM}\\s?鄰${HOUSE}`,
    `${NUM_HEAD}${NUM}\\s?[巷弄]${HOUSE}`,
    `(?:(?![這那條小窄的在是後])[${CJK}]){2,4}巷(?!子|道|口)${HOUSE}`,
    `${NUM_HEAD}${NO}\\s?號(?:之${NUM})?\\s?${NUM}\\s?[樓Ff](?:之${NUM})?`,
    `[${CJK}]{2,4}段(?:[${CJK}]{1,4}小段)?\\s?${NO}\\s?地號`,
  ].join("|"),
  "g",
)
const SURNAME =
  "(?:歐陽|司馬|上官|諸葛|張簡|范姜|[陳林黃張李王吳劉蔡楊許鄭謝郭洪曾邱廖賴周徐蘇葉莊呂江何蕭羅高潘簡朱鍾彭游詹胡施沈余盧梁趙顏柯翁魏孫戴范方宋鄧杜傅侯曹薛丁卓馬阮董温溫唐藍石蔣古紀姚連馮歐程湯黎田康姜白汪鄒尤巫鐘塗涂龔嚴韓袁])"
// Everyday words that start with a surname character.
const NOT_A_NAME = "(?!高雄|高樓|高空|高壓|高處|方便|方式|方案|許多|何時|何者|曾經|連續|連絡|連工|白天|白色|黃色|藍色|石材|石頭|古蹟|程序|簡單|江湖|馬上|馬路|施工|施作|張貼|余額|康復)"
const NAME = `${NOT_A_NAME}${SURNAME}[${CJK}]`
const HONORIFIC = new RegExp(
  `${NOT_A_NAME}${SURNAME}[${CJK}]{0,2}?(?:先生|小姐|女士|太太|經理|主委|總幹事|董事長|總經理|主任|協理|副總|老闆|師傅|老師|媽媽|大哥|大姐|大姊|阿姨)|${SURNAME}(?:董(?!事)|總(?![共價計額統幹]))|(?![我你您他她是的問請找位和跟])[${CJK}](?:先生|小姐|女士|太太|經理|主委|總幹事|董事長|總經理|主任|協理|副總|老闆)`,
  "g",
)
// shortcut: a name with no cue in the middle of a sentence ("王小明說可以") is missed; see isQuoteSafe for what may be quoted.
const NAME_CUED = new RegExp(
  [
    `(?<=我叫做|我叫|名字叫做|名字[是叫]|(?:姓名|聯絡人|聯繫人|連絡人)(?:[是為]|[:：])?\\s*)(?![不做是為叫])(?:${SURNAME}[${CJK}]{1,2}|[${CJK}]{2,3}|[A-Za-z]{2,20}(?: [A-Za-z]{2,20})?)`,
    `(?<=[叫是找(（]|聯絡|聯繫|連絡|住戶|主委|經理|窗口|總幹事|負責人|太太|先生|小姐|給)${NAME}{1,2}`,
    `(?<=我是|I'm |I am |[Tt]his is |name is )[A-Z][a-z]+(?: [A-Z][a-z]+)?`,
    `(?<=[敝我貴免]姓)(?:${SURNAME}|[${CJK}])`,
    `[A-Z][a-z]+(?: [A-Z][a-z]+)?(?=\\s*[,，:：/、(（-]?\\s*\\[電話\\])`,
    `${NAME}{1,2}(?=\\s*[,，:：/、(（-]?\\s*\\[電話\\])`,
    `(?<=\\[電話\\]\\s*[,，:：/、)）-]?\\s*)${NAME}{1,2}(?![${CJK}])`,
    `(?<=^\\s*)${NAME}{1,2}(?=\\s*$)`,
  ].join("|"),
  "gm",
)
// shortcut: names longer than 8 chars keep their head; raise the limit if spot checks find leaks.
const SITE = new RegExp(
  `([${CJK}A-Za-z0-9]{1,8})(管理委員會|管委會|幼兒園|美術館|博物館|圖書館|體育館|百貨|車站|大樓|社區|大廈|華廈|公司|醫院|學校|飯店|花園|山莊|別墅|莊園|廣場|商場|中心|會館|酒店|旅館|銀行|診所|大學|高中|國中|國小|教會|園區|集團|企業|公寓|名邸|新城|廠|寺|廟|宮)`,
  "g",
)
// After an explicit label anything is a name; after a bare "社區是" it may be a description.
const SITE_LABELLED = new RegExp(
  `(?<=(?:案名|建案|(?:社區|大樓)(?:名稱|名字|名))(?:叫做|[叫是為]|[:：])\\s*|(?:社區|大樓)(?:叫做|叫|[:：])\\s*)(?!做)[${CJK}A-Za-z0-9]{2,10}`,
  "g",
)
const SITE_DESCRIBED = new RegExp(`(?<=(?:社區|大樓)[是為])[${CJK}A-Za-z0-9]{2,10}`, "g")
// Names with no telling ending, found by the words around them.
const SITE_CUED = new RegExp(
  `(?<=我們|我家|住在?)(?![戶宅家])[${CJK}A-Za-z0-9]{2,8}?(?=想|要|需要|的?外牆|這邊|[,，。\\s]|$)`,
  "gm",
)
// Words that make a phrase after "我們" ordinary speech, not a name.
const NOT_A_SITE = /^(?:清洗|清潔|檢測|巡檢|維修|修繕|詢問|施工|洗|做|找|用|請)|覺得|價格|報價|預算|預計|預約|打算|最近|現在|目前|之前|已經|還|也|都|有|不|很|太|會|可以|可能|因為|所以|如果|今年|明年|下|上次|先|再|只|就|需|已|曾|正|剛|一直|主要|大概|樓上|樓下|隔壁|附近|這|那|是|希望|考慮|開會|討論|決定|管委會|住戶|年|的/
// Words around a building name, so the name starts after the last one. A name containing one keeps its head.
const SITE_STOP = /[的們我你他在是洗要想問價這那該貴本個棟間和與跟到從於請住找]/
// Service words and the generic modifiers asked with them: "外牆巡檢公司", "專業太陽能公司" are categories the analysis needs.
const SERVICE_WORDS = /外牆|巡檢|清洗|清潔|太陽能|光電|檢測|無人機|空拍|工程|防水|油漆|塗裝|建設|營造|物業|管理|保全|維修|修繕|住宅|商辦|商業|公共|透天|集合|老舊|整棟|電梯|客服|服務|推薦|專業|專門|優質|優良|合格|合法|知名|相關|附近|在地|一般|大型|小型|便宜/g
const SITE_GENERIC = new RegExp(`${SERVICE_WORDS.source}|社區|大樓|大廈|華廈|公司|工廠|廠房|學校|醫院|飯店|公寓|別墅|房子|屋頂|整個|一起|棟`, "g")

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/** Full names plus the parts customers write on their own ("Amy", "小明"). */
function nameVariants(names: string[]): string[] {
  const out = new Set<string>()
  for (const name of names) {
    const n = normalize(name).trim()
    if (n.length < 2) continue
    out.add(n)
    for (const part of n.split(/\s+/)) if (part.length >= 2) out.add(part)
    if (/^[一-鿿]{3}$/.test(n)) out.add(n.slice(1))
  }
  return [...out].sort((a, b) => b.length - a.length)
}

function namePattern(names: string[]): RegExp | null {
  const variants = nameVariants(names)
  if (!variants.length) return null
  return new RegExp(variants.map((v) => (/^\w+$/.test(v) ? `\\b${escape(v)}\\b` : escape(v))).join("|"), "g")
}

/**
 * One spelling for the patterns: full-width letters and digits, dash variants and zero-width characters would
 * slip past them. Runs of whitespace collapse to one, which also keeps `\s*` in the patterns linear.
 */
const normalize = (s: string) =>
  s
    .replace(/[０-９Ａ-Ｚａ-ｚ＠．＿－]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[\u200b\u2060\ufeff]/g, "")
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/\s+/g, (w) => (w.includes("\n") ? "\n" : w[0]))

const maskAddress = (_m: string, ...groups: unknown[]) => {
  const county = groups.find((g): g is string => typeof g === "string" && /[市縣]$/.test(g) && g.length === 3)
  return county ? `[地址:${county.replace("臺", "台")}]` : "[地址]"
}

export function maskText(text: string, names: string[]): string {
  const maskSite = (m: string, prefix: string) => {
    let cut = 0
    for (let i = 0; i < prefix.length; i++) if (SITE_STOP.test(prefix[i])) cut = i + 1
    const proper = prefix.slice(cut).replace(SITE_GENERIC, "")
    return proper.length >= 2 ? `${prefix.slice(0, cut)}[案場]` : m
  }
  const maskCuedSite = (m: string) => (NOT_A_SITE.test(m) || m.replace(SITE_GENERIC, "").length < 2 ? m : "[案場]")
  let s = normalize(text)
    .replace(EMAIL, "[EMAIL]")
    .replace(URL_RE, "[URL]")
    .replace(LINE_USER_ID, "[帳號]")
    .replace(NATIONAL_ID, "[ID]")
    .replace(ID_LIKE, "[帳號]")
    // Phones first: an account rule would take only the first group of "LINE ID：0912 345 678".
    .replace(PHONE, "[電話]")
    .replace(ACCOUNT_LABELLED, "[帳號]")
    .replace(LINE_ID_CUED, "[帳號]")
    .replace(AT_ID, "[帳號]")
    .replace(EIGHT_DIGITS, "[ID]")
    .replace(ADDRESS, maskAddress)
    .replace(ADDRESS_NO_ROAD, maskAddress)
    .replace(SITE, maskSite)
    .replace(SITE_LABELLED, "[案場]")
    .replace(SITE_DESCRIBED, maskCuedSite)
    .replace(SITE_CUED, maskCuedSite)
  // Names go after addresses and sites: a name part inside them would otherwise break their match.
  const byName = namePattern(names)
  if (byName) s = s.replace(byName, "[人名]")
  return s.replace(MONEY, "[金額]").replace(HONORIFIC, "[人名]").replace(NAME_CUED, "[人名]")
}

/** Kinds of identifiers still present in masked text; used for the spot check (plan §5.1 step 4). */
export function findResidue(text: string, names: string[]): string[] {
  const kinds: string[] = []
  text = normalize(text)
  if (new RegExp(PHONE.source).test(text)) kinds.push("phone")
  if (new RegExp(EMAIL.source).test(text)) kinds.push("email")
  if (new RegExp(NATIONAL_ID.source).test(text)) kinds.push("id")
  if ([ADDRESS, ADDRESS_NO_ROAD].some((re) => new RegExp(re.source).test(text))) kinds.push("address")
  if ([LINE_USER_ID, ACCOUNT_LABELLED, LINE_ID_CUED, AT_ID, ID_LIKE].some((re) => new RegExp(re.source, "i").test(text))) kinds.push("account")
  const byName = namePattern(names)
  if (byName && new RegExp(byName.source).test(text)) kinds.push("name")
  return kinds
}

/**
 * Every Han character with a numeric value in Unicode 15 (Unihan), plus "两倆俩皕" which it does not list.
 * With `\p{N}` for all other scripts and forms, this is the whole definition of a number for quotes.
 */
const HAN_NUMBER = /[㐅㒃㠪㭍一七万三九二五亖亿什仟仨伍佰億兆兩八六十千卄卅卌叁参參叄四壱壹幺廾廿弌弍弎弐拾捌柒漆玖百肆萬貮貳贰阡陆陌陸零𠀁𠁤𠃢𠄡𠤪𠦃𠦌𠦜𠫪𠫽𠬙𢎐𢦘𣬛𦉭两倆俩皕]/u
// Everyday words holding a number character. Whole words only; any other use of the character drops the quote.
// Not after 初/週/號 and the like, and not "一下午": "初一下午" is a date.
const NUMBER_FREE_WORDS =
  /(?<![初週周期拜號号樓楼])(?:一直|一起|一樣|一样|一下(?!午)|一些|一定|一般|一個|一个|一次|有一點|有一点)|什麼|什么|參考|参考|參加|参加|陸續|陆续|油漆/g
const QUOTE_DROPS = [
  // Digits as read out over the radio; each is also an ordinary character, so one is not enough.
  /[么洞拐勾].*[么洞拐勾]/,
  /[號号]/,
  /[週周][一二三四五六日天]|(?:星期|禮拜|礼拜)[一二三四五六日天]/,
  // Words that announce an identifier: whatever follows may be spelled in a way no pattern knows.
  /電話|电话|手機|手机|門牌|门牌|地址|住址|帳號|账号|帳戶|統編|(?<![依信仰])[賴赖]|信箱|郵箱|邮箱|郵件|邮件|小老鼠/,
  /臺北|台北|新北|桃園|桃园|[臺台][中南東东]|高雄|基隆|新竹|嘉義|嘉义|苗栗|彰化|南投|雲林|云林|屏東|屏东|宜蘭|宜兰|花蓮|花莲|澎湖|金門|金门|連江|连江|馬祖/,
  /農曆|农历|正月|臘月|腊月|元旦|除夕|春節|春节|過年|过年|元宵|清明|端午|中秋|重陽|重阳|國慶|国庆|聖誕|圣诞|跨年/,
]

/**
 * Whether a customer sentence may be quoted with no human check (Teddy LINE #3278). Drops the whole sentence
 * instead of quoting a masked one, and prefers losing good quotes: any number, non-Chinese letter or word like
 * "電話" could mean a phone, account, email or house number, and a sentence with one often holds another.
 * Names and site names without a cue still pass; that is the risk Teddy accepted.
 */
export function isQuoteSafe(text: string, names: string[] = []): boolean {
  const t = text.normalize("NFKC")
  const length = [...t.trim()].length
  const bare = t.replace(/[\s\p{P}\p{S}\p{M}\p{Cf}]/gu, "")
  return (
    length >= 6 &&
    length <= 40 &&
    // The raw text too: NFKC turns a few number characters into something else.
    !/[\p{N}@]|(?!\p{Script=Han})\p{L}/u.test(text + t) &&
    !HAN_NUMBER.test(bare.replace(NUMBER_FREE_WORDS, "")) &&
    !QUOTE_DROPS.some((re) => re.test(bare)) &&
    maskText(t, names) === normalize(t) &&
    findResidue(t, names).length === 0
  )
}

const DAY_MS = 86_400_000
const TAIPEI_OFFSET_MS = 8 * 3_600_000 // Taiwan has no DST.
const pad = (n: number) => String(n).padStart(4, "0")

/** Pseudonyms are shared across threads, so one customer keeps one id. `map` is the only way back. */
export function deidentifyThreads(threads: MetaThread[], staffNames: string[]): { threads: CleanThread[]; map: Record<string, string> } {
  const staff = new Set(staffNames)
  const customers = new Set<string>()
  for (const t of threads) {
    for (const p of t.participants ?? []) customers.add(fixMetaText(p.name))
    for (const m of t.messages) customers.add(fixMetaText(m.sender_name))
  }
  for (const s of staff) customers.delete(s)
  const names = [...customers, ...staff]

  const ids = new Map<string, string>()
  const speakerOf = (name: string) => {
    if (staff.has(name)) return "STAFF"
    if (!ids.has(name)) ids.set(name, `C${pad(ids.size + 1)}`)
    return ids.get(name)!
  }

  const out = threads.map((t, i) => {
    const sorted = [...t.messages].sort((a, b) => a.timestamp_ms - b.timestamp_ms)
    const start = sorted[0]?.timestamp_ms ?? 0
    return {
      thread: `T${pad(i + 1)}`,
      messages: sorted.map((m) => {
        const text = fixMetaText(m.content ?? "")
        const local = new Date(m.timestamp_ms + TAIPEI_OFFSET_MS)
        return {
          speaker: speakerOf(fixMetaText(m.sender_name)),
          day: Math.floor((m.timestamp_ms - start) / DAY_MS),
          weekday: local.getUTCDay(),
          hour: local.getUTCHours(),
          text: maskText(text, names),
          length: text.length,
          hasAttachment: [m.photos, m.videos, m.files, m.audio_files, m.gifs].some((a) => Array.isArray(a) && a.length > 0),
        }
      }),
    }
  })
  return { threads: out, map: Object.fromEntries([...ids].map(([name, id]) => [id, name])) }
}
