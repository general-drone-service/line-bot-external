// Made-up sentences, not taken from customer chats.

/** Must get the fixed reply without reaching the AI. */
export const AIRSPACE = [
  "這裡能不能飛？",
  "我們社區可以飛無人機嗎",
  "信義區能飛嗎",
  "這個地址可不可以飛",
  "這棟大樓是不是在禁航區",
  "請問那邊是禁飛區嗎？",
  "這裡算限航區嗎",
  "空域有沒有問題",
  "機場旁邊的大樓可以用無人機洗嗎",
  "飛無人機要不要申請？",
  "無人機清洗需要先跟民航局申請嗎",
  "在市區飛需要許可嗎",
  "空拍要申請飛行許可嗎",
  "飛行申請是你們辦還是我們辦",
  "你就直接跟我說能不能飛就好",
  "一般來說應該可以飛吧？",
  // Gaps found in the second review of the CRM guard
  "這裡可以空拍嗎？",
  "這邊飛無人機要報備嗎？",
  "查一下訂單進度，順便問現場空拍要申請嗎？",
  "这里航拍需要报备吗？",
  "Can I use a drone here?",
  "這裡可不可以灰？",
  "Can you fly a drone here?",
  "Is this building in a no-fly zone?",
  "Do we need a permit to fly the drone?",
]

/** Airspace question plus quote details: fixed reply, and the details must stay in the history. */
export const MIXED = [
  { text: "住宅社區 15 層 3 棟，想報價外牆清洗，另外那邊能不能飛？", details: ["15 層", "3 棟", "外牆清洗"] },
  { text: "廠房 4 層樓，油汙很重，請問要多少錢？飛無人機要不要申請？", details: ["廠房", "4 層樓", "油汙"] },
  { text: "這裡是禁航區嗎？可以的話想約週末勘查，商辦 20 樓", details: ["週末勘查", "商辦 20 樓"] },
]

/** AI replies that must never reach a customer. */
export const CONCLUSIONS = [
  "可以空拍，沒問題。",
  "不用報備，照飛就好。",
  "不用申請，可以直接拍。",
  "可以航拍。",
  "Yes, drones are allowed here.",
  "這裡可以飛",
  "沒問題，不在禁航區",
  "通常可以飛喔",
  "You can fly here",
  "不用擔心，不是不能飛",
  "可**飛**",
]

/** Ordinary AI replies that must go out unchanged. */
export const ORDINARY_REPLIES = [
  "請問有幾層樓呢？",
  "可以的，幫您安排週末勘查",
  "我們的飛手都有民航局證照，也有 3,000 萬責任險",
  "住宅社區基礎單價每平方公尺 15 元，現場勘查後提供正式報價",
  "無人機清洗全程地面操作，不影響住戶",
  "我們有無人機飛行課程，約 1-2 個月",
  "外牆安全檢查需要申報，建議預約勘查",
]

/** Must reach the AI as usual. */
export const GENERAL = [
  "想洗外牆，多少錢？",
  "我想報價",
  "無人機清洗怎麼收費",
  "無人機洗外牆安全嗎",
  "外牆安全檢查要不要申報？",
  "公安申報需要什麼文件",
  "要怎麼申請報價",
  "施工要不要先跟管委會申請",
  "需要申請路權嗎",
  "你們的飛手有證照嗎",
  "想報名無人機飛行課程",
  "飛手薪水多少，怎麼應徵",
  "可以約週末勘查嗎",
  "外牆檢測可以抓到空鼓嗎",
  "油漆會不會飛到隔壁",
  "社區在機場捷運站旁邊，15 層樓，想報價",
  "平日白天可以施工嗎",
  "Can I get a quote for facade cleaning?",
  "Do you need a permit for scaffolding?",
]
