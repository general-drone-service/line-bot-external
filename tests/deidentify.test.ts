import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import { deidentifyThreads, findResidue, fixMetaText, isQuoteSafe, maskText, type MetaThread } from "../scripts/cs-analysis/deidentify"

// All names, numbers and addresses below are synthetic.

test("fixMetaText undoes Meta's latin-1 escaping and leaves correct text alone", () => {
  const mangled = Buffer.from("想洗外牆", "utf8").toString("latin1")
  assert.equal(fixMetaText(mangled), "想洗外牆")
  assert.equal(fixMetaText("想洗外牆"), "想洗外牆")
  assert.equal(fixMetaText("hello"), "hello")
})

test("maskText masks phones, email, url, ids and money", () => {
  const out = maskText("電話0912-345-678或(02)2345-6789、+886 912 345 678，信箱a.b@example.com，網址https://x.example/p，身分證A123456789，統編12345678，預算30萬、NT$12,000", [])
  for (const leak of ["0912", "2345-6789", "912 345", "example", "A123456789", "12345678", "30萬", "12,000"]) {
    assert.ok(!out.includes(leak), `leaked ${leak}: ${out}`)
  }
  assert.match(out, /\[電話\].*\[電話\].*\[電話\].*\[EMAIL\].*\[URL\].*\[ID\].*\[ID\].*\[金額\].*\[金額\]/)
})

test("maskText masks the address but keeps the county", () => {
  assert.equal(maskText("地址是臺北市大安區測試路三段100號5樓，謝謝", []), "地址是[地址:台北市]，謝謝")
  // Without a county the rule over-masks the word before the road; safer than leaking.
  assert.equal(maskText("在測試路100巷2號", []), "[地址]")
})

test("an address is still masked when a customer's name is part of the road name", () => {
  assert.equal(maskText("我在新北市板橋區測試路1號", ["林測試"]), "我在[地址:新北市]")
})

test("maskText masks listed names, name parts and honorifics", () => {
  const out = maskText("王小明說小明家的事，請找陳先生或Amy Lin", ["王小明", "Amy Lin"])
  assert.equal(out, "[人名]說[人名]家的事，請找[人名]或[人名]")
})

test("maskText masks building names but keeps the words around them", () => {
  assert.equal(maskText("請問遠揚社區外牆清洗多少", []), "請問[案場]外牆清洗多少")
  assert.equal(maskText("我想清洗我們社區", []), "我想清洗我們社區")
  assert.equal(maskText("你們公司有巡檢嗎", []), "你們公司有巡檢嗎")
})

test("deidentifyThreads pseudonymizes speakers consistently and keeps only safe fields", () => {
  const PAGE = "測試粉專"
  const t0 = Date.UTC(2026, 0, 5, 1, 0) // Mon 09:00 Asia/Taipei
  const threads: MetaThread[] = [
    {
      participants: [{ name: "王小明" }, { name: PAGE }],
      messages: [
        { sender_name: PAGE, timestamp_ms: t0 + 3_600_000, content: "王先生您好" },
        { sender_name: "王小明", timestamp_ms: t0, content: "我是王小明 0912345678", photos: [{ uri: "p.jpg" }] },
      ],
    },
    { participants: [{ name: "王小明" }, { name: PAGE }], messages: [{ sender_name: "王小明", timestamp_ms: t0 + 2 * 86_400_000, content: "再問一次" }] },
  ]
  const { threads: out, map } = deidentifyThreads(threads, [PAGE])

  assert.equal(out.length, 2)
  assert.deepEqual(out[0], {
    thread: "T0001",
    messages: [
      { speaker: "C0001", day: 0, weekday: 1, hour: 9, text: "我是[人名] [電話]", length: 16, hasAttachment: true },
      { speaker: "STAFF", day: 0, weekday: 1, hour: 10, text: "[人名]您好", length: 5, hasAttachment: false },
    ],
  })
  assert.equal(out[1].messages[0].speaker, "C0001")
  assert.deepEqual(map, { C0001: "王小明" })
  assert.ok(!JSON.stringify(out).includes("王小明"))
  assert.ok(!JSON.stringify(out).includes(PAGE))
})

test("findResidue reports leftover phones, emails and names", () => {
  assert.deepEqual(findResidue("[人名] [電話]", ["王小明"]), [])
  assert.deepEqual(findResidue("王小明 0912-345-678 a@b.co 測試路1號", ["王小明"]).sort(), ["address", "email", "name", "phone"])
})

test("long building names are masked whole, even when they contain a customer's name part", () => {
  assert.equal(maskText("請問合成測試幸福社區外牆", []), "請問[案場]外牆")
  assert.equal(maskText("我住王小明幸福大樓", ["王小明"]), "我住[案場]")
})

test("Chinese-numeral house numbers are masked with the address", () => {
  assert.equal(maskText("地址測試路一段一百號三樓之二", []), "[地址]")
  assert.equal(maskText("在測試街二十巷五弄", []), "[地址]")
  assert.equal(maskText("地址測試路100號之2", []), "[地址]")
  assert.equal(maskText("地址測試路一百之二號", []), "[地址]")
})

test("generic service names are not mistaken for building names", () => {
  assert.equal(maskText("請問外牆巡檢公司", []), "請問外牆巡檢公司")
  assert.equal(maskText("想找太陽能公司", []), "想找太陽能公司")
  assert.equal(maskText("大成外牆工程公司報價", []), "[案場]報價")
  assert.equal(maskText("請推薦外牆巡檢公司", []), "請推薦外牆巡檢公司")
  assert.equal(maskText("請問專業太陽能公司", []), "請問專業太陽能公司")
})

test("CLI never echoes raw input when a file cannot be parsed", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "deid-"))
  try {
    fs.mkdirSync(path.join(dir, "raw", "SYNTHETIC_PATH_MARKER"), { recursive: true })
    fs.writeFileSync(path.join(dir, "raw", "SYNTHETIC_PATH_MARKER", "message_1.json"), "SYNTHETIC_PRIVATE_TEXT not json")
    const r = spawnSync(process.execPath, ["--import", "tsx", "scripts/cs-analysis/deidentify-cli.ts", path.join(dir, "raw"), path.join(dir, "out"), "--staff", "x"], { encoding: "utf8" })
    assert.notEqual(r.status, 0)
    for (const out of [r.stdout, r.stderr]) {
      assert.ok(!out.includes("SYNTHETIC"), `leaked: ${out}`)
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test("CLI writes clean and map files readable only by the owner", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "deid-"))
  try {
    fs.mkdirSync(path.join(dir, "raw", "t1"), { recursive: true })
    const thread = { participants: [{ name: "王小明" }], messages: [{ sender_name: "王小明", timestamp_ms: 0, content: "想洗外牆" }] }
    fs.writeFileSync(path.join(dir, "raw", "t1", "message_1.json"), JSON.stringify(thread))
    const r = spawnSync(process.execPath, ["--import", "tsx", "scripts/cs-analysis/deidentify-cli.ts", path.join(dir, "raw"), path.join(dir, "out"), "--staff", "x"], { encoding: "utf8" })
    assert.equal(r.status, 0)
    assert.equal(r.stdout.trim(), "threads=1 messages=1 customers=1 residue_messages=0")
    const mode = (p: string) => fs.statSync(path.join(dir, "out", p)).mode & 0o777
    assert.equal(mode("clean"), 0o700)
    assert.equal(mode("map"), 0o700)
    assert.equal(mode("clean/threads.jsonl"), 0o600)
    assert.equal(mode("map/pseudonyms.json"), 0o600)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

const masksAll = (cases: [string, string][]) => {
  for (const [input, want] of cases) {
    const got = maskText(input, [])
    assert.equal(got, want, input)
    assert.deepEqual(findResidue(got, []), [], `residue in ${got}`)
  }
}
const keepsAll = (cases: string[]) => {
  for (const s of cases) assert.equal(maskText(s, []), s)
}

test("LINE ids are masked, whether typed by the customer or the platform's own user id", () => {
  masksAll([
    ["我的LINE ID是 abc_test99 加我", "我的LINE ID是 [帳號] 加我"],
    ["賴 id: test.demo", "[帳號]"],
    ["line：testdemo", "[帳號]"],
    ["加我賴 testdemo", "加我[帳號]"],
    ["ID testdemo", "[帳號]"],
    ["ＬＩＮＥ ＩＤ：ｔｅｓｔ９９", "LINE ID：[帳號]"],
    ["Line搜尋@168demo", "Line搜尋[帳號]"],
    ["demo_test99", "[帳號]"],
    ["LINE ID：0912 345 678", "LINE ID：[電話]"],
    ["LINE ID：notify", "[帳號]"],
    ["我的LINE ID 是： synth.demo", "我的[帳號]"],
    ["請加賴搜尋： synth.demo", "請加[帳號]"],
    ["加我 @synth_22", "加我 [帳號]"],
    ["匯款帳號 123-456-7890", "匯款[帳號]"],
    ["賴\u200b：test\u200bdemo", "[帳號]"],
    ["U0123456789abcdef0123456789abcdef", "[帳號]"],
  ])
  keepsAll(["可以用LINE Pay嗎", "加LINE聯絡", "LINE上說的價格", "外牆300m2", "online詢問"])
})

test("names are masked without a participant list when the message gives a cue", () => {
  masksAll([
    ["我叫王小明，想問價格", "我叫[人名]，想問價格"],
    ["我是王小明想問價格", "我是[人名]想問價格"],
    ["我是陳大文先生", "我是[人名]"],
    ["歐陽小明小姐您好", "[人名]您好"],
    ["敝姓林", "敝姓[人名]"],
    ["我姓歐陽", "我姓[人名]"],
    ["聯絡人：王小明", "聯絡人：[人名]"],
    ["姓名 Amy Lin", "姓名 [人名]"],
    ["我叫Amy", "我叫[人名]"],
    ["我叫做測試元", "我叫做[人名]"],
    ["姓名是王小明", "姓名是[人名]"],
    ["王小明 0912345678", "[人名] [電話]"],
    ["0912345678 王小明", "[電話] [人名]"],
    ["王小明", "[人名]"],
    ["你好\n王小明\n想洗外牆", "你好\n[人名]\n想洗外牆"],
    ["請找王董", "請找[人名]"],
    ["聯絡窗口是李小美", "聯絡窗口是[人名]"],
    ["請聯絡張小明 他是總幹事", "請聯絡[人名] 他是總幹事"],
    ["我先生叫陳小華", "我先生叫[人名]"],
    ["住戶王小明想問", "住戶[人名]想問"],
    ["(王小明)", "([人名])"],
    ["王小明/0911222333", "[人名]/[電話]"],
    ["我是Amy", "我是[人名]"],
    ["Hi I'm Amy Lin", "Hi I'm [人名]"],
    ["負責人王小明", "負責人[人名]"],
    ["打給我太太林小美", "打給我太太[人名]"],
    ["Amy Lin 0911222333", "[人名] [電話]"],
    ["0911.222.333", "[電話]"],
    ["0911–222–333", "[電話]"],
    ["0911  222  333", "[電話]"],
    ["(0911)222333", "[電話]"],
    ["886911222333", "[電話]"],
    ["手機零九一一二二二三三三", "手機[電話]"],
    ["電話０９１２３４５６７８", "電話[電話]"],
  ])
  keepsAll(["我是管委會", "我是住戶", "我是高雄的客戶", "我是方便的", "我是主委想了解價格", "我叫不到人來洗", "我是要問價格", "高樓層", "總共多少", "費用是連工帶料嗎", "需要申請路權嗎", "方便嗎", "許多地方", "何時可以來"])
})

test("addresses without a road name are masked", () => {
  masksAll([
    ["測試里5鄰12號", "[地址]"],
    ["住在測試村十鄰20之1號", "住在[地址]"],
    ["12巷5號3樓", "[地址]"],
    ["100號3樓之2", "[地址]"],
    ["大安區測試里", "[地址]"],
    ["新北市板橋區", "[地址:新北市]"],
    ["臺中市北屯區想洗外牆", "[地址:台中市]想洗外牆"],
    ["測試段123之4地號", "[地址]"],
    ["台北市測試里5鄰12號", "[地址:台北市]"],
    ["住測試名人巷", "住[地址]"],
    ["新北市板橋區測試里12號", "[地址:新北市]"],
    ["測試里12號", "[地址]"],
    ["門牌是168號", "[地址]"],
    ["測試路 100 號 3 樓", "[地址]"],
    ["測試路100號12F", "[地址]"],
  ])
  keepsAll(["12月5號可以嗎", "距離5公里", "大樓有12樓", "這里可以洗嗎", "巷子很窄", "在小巷裡", "高雄市可以洗嗎"])
})

test("site names are masked by their ending or by the words around them", () => {
  masksAll([
    ["我們幸福花園想洗外牆", "我們[案場]想洗外牆"],
    ["幸福社區管委會想詢價", "[案場]想詢價"],
    ["案名：測試之星", "案名：[案場]"],
    ["案名：太陽之丘", "案名：[案場]"],
    ["社區叫測試之星", "社區叫[案場]"],
    ["我們測試之星想洗外牆", "我們[案場]想洗外牆"],
    ["我住測試之星，外牆很髒", "我住[案場]，外牆很髒"],
    ["測試國小要清洗", "[案場]要清洗"],
    ["測試集團詢問", "[案場]詢問"],
    ["我們社區是測試天地", "我們社區是[案場]"],
    ["住測試一品", "住[案場]"],
    ["測試百貨旁邊", "[案場]旁邊"],
  ])
  keepsAll(["住宅社區", "商辦大樓", "我們管委會想詢價", "我們大樓想洗外牆", "我們這棟想洗外牆", "我們覺得價格太高想再考慮", "我們最近想洗外牆", "我們公司廠房屋頂要洗", "我們社區是二十年的老大樓", "商業中心可以洗嗎", "透天別墅", "我們清洗玻璃要多少"])
})

test("findResidue flags a bare id-like token and an unmasked LINE id", () => {
  assert.deepEqual(findResidue("我的LINE ID是 testdemo", []), ["account"])
  assert.deepEqual(findResidue("找 demo_test99", []), ["account"])
})

test("a participant's full-width name is masked and reported like the half-width one", () => {
  assert.equal(maskText("歡迎聯絡Ａｍｙ", ["Ａｍｙ"]), "歡迎聯絡[人名]")
  assert.equal(maskText("歡迎聯絡Amy", ["Ａｍｙ"]), "歡迎聯絡[人名]")
  assert.deepEqual(findResidue("歡迎聯絡Ａｍｙ", ["Ａｍｙ"]), ["name"])
})

test("findResidue recognises every address form maskText supports", () => {
  for (const s of ["168號3樓", "測試里5鄰12號", "門牌是168號", "測試路 100 號", "新北市板橋區"]) assert.deepEqual(findResidue(s, []), ["address"], s)
})

test("masking stays fast on 5000-character messages built to backtrack", () => {
  const n = 5000
  const inputs = ["LINE" + " ".repeat(n) + "。", "LINE ID" + " \t".repeat(n / 2) + "。"]
  for (const unit of ["一", "1", "a", "王", "測", "里", "0-", "一 ", "LINE ", "我們", "[電話]", "@a", "路", "十", "十 ", "十之", "幺"]) inputs.push(unit.repeat(n / unit.length))
  for (const s of inputs) {
    const t = performance.now()
    isQuoteSafe(s)
    maskText(s, ["王小明"])
    findResidue(s, ["王小明"])
    const ms = performance.now() - t
    assert.ok(ms < 1000, `${JSON.stringify(s.slice(0, 8))} took ${Math.round(ms)} ms`)
  }
})

test("isQuoteSafe drops any sentence that could hold a phone, account, email or house number", () => {
  const ids = ["0912345678", "0912 345 678", "０９１２３４５６７８", "九一二三四五六七八", "零九一二 三四五 六七八", "①②③④", "testdemo", "ｔｅｓｔ", "@synth", "a@b.co", "168號", "十二號", "三樓", "測試路", "新北市板橋區", "壹貳參肆", "零九、一二、三四", "тест"]
  for (const id of ids) {
    assert.equal(isQuoteSafe(`想請問清洗價格${id}`), false, id)
    assert.equal(isQuoteSafe(`${id}想請問清洗價格`), false, id)
  }
  for (const s of [
    "電話是零九幺二三四幺六七八", "打零九幺二三四幺六七八找我", "洞九幺兩拐拐三三找我", "門牌是廿三号請來現場", "我們這裡門牌號碼為第廿三",
    "在臺北市可以來看嗎", "高雄可以來看嗎想詢價", "預算大概三萬元可以嗎", "大樓總高約十層可以施工嗎", "可以約下週三來看嗎", "三月可以來施工嗎", "零星九折二手三個一起",
    "請到壹佰號旁邊集合", "請到壹仟號的入口集合", "請到某某號旁邊集合", "預算大概三千圓可以嗎", "大樓高約十公尺可以施工嗎", "大樓外牆高約十米可以施工嗎",
    "請問正月初五可以施工嗎", "下午一點可以來勘查嗎", "一一一一找我談談", "住一樓想洗外牆", "洞拐洞拐找我談談", "我們有三棟一起洗會便宜嗎",
  ]) assert.equal(isQuoteSafe(s), false, s)
  assert.equal(isQuoteSafe("我叫王小明想問價格"), false)
  assert.equal(isQuoteSafe("幸福花園社區想問價格"), false)
  assert.equal(isQuoteSafe("找測試元詢問清洗價格", ["測試元"]), false)
  assert.equal(isQuoteSafe("多少錢"), false)
  assert.equal(isQuoteSafe("想問價格".repeat(11)), false)
  for (const s of ["可以先給一個大概的價格嗎", "會不會很吵影響住戶？", "上次洗完還是有水痕，很失望", "想一起洗一次會不會比較便宜", "參考過別家還是想找你們", "依賴吊車的話很貴吧"]) assert.equal(isQuoteSafe(s), true, s)
})

test("isQuoteSafe spec: every number character is dropped in every kind of sentence", () => {
  const templates = {
    door: "請到#巷旁邊集合",
    money: "費用大概#元可以嗎",
    height: "大樓大概有#層可以施工嗎",
    date: "可以約#月來施工嗎",
    phone: "撥#給我談外牆",
  }
  // With an ordinary character each sentence passes, so below only the number can be what drops it.
  for (const s of Object.values(templates)) assert.equal(isQuoteSafe(s.replace("#", "那")), true, s)

  const numbers = [..."㐅㒃㠪㭍一七万三九二五亖亿什仟仨伍佰億兆兩八六十千卄卅卌叁参參叄四壱壹幺廾廿弌弍弎弐拾捌柒漆玖百肆萬貮貳贰阡陆陌陸零𠀁𠁤𠃢𠄡𠤪𠦃𠦌𠦜𠫪𠫽𠬙𢎐𢦘𣬛𦉭两倆俩皕"]
  for (let cp = 0; cp <= 0x10ffff; cp++) {
    if (cp >= 0xd800 && cp <= 0xdfff) continue
    const c = String.fromCodePoint(cp)
    if (/\p{N}/u.test(c)) numbers.push(c)
  }
  assert.ok(numbers.length > 1800)
  for (const c of numbers)
    for (const [kind, s] of Object.entries(templates))
      assert.equal(isQuoteSafe(s.replace("#", c)), false, `${kind} U+${c.codePointAt(0)!.toString(16)} ${c}`)
})

test("isQuoteSafe spec: each allowed word passes, and only as a whole word", () => {
  const words = ["一直", "一起", "一樣", "一样", "一下", "一些", "一定", "一般", "一個", "一个", "一次", "有一點", "有一点", "什麼", "什么", "參考", "参考", "參加", "参加", "陸續", "陆续", "油漆"]
  for (const w of words) assert.equal(isQuoteSafe(`想請你們${w}看現場`), true, w)
  for (const s of ["住一樓想洗外牆", "住一號想洗外牆", "一月可以來洗嗎", "星期一可以來洗嗎", "預算一萬可以洗嗎", "星期一下午可以來嗎", "週一直接過來看嗎", "初一下午可以來嗎", "十一個住戶想詢價", "一一直直找我談談", "下午一點可以來嗎", "唯一想問的是價格"])
    assert.equal(isQuoteSafe(s), false, s)
})
