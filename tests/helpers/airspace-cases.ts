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
  // Asked as "use a drone here" instead of "fly"
  "這裡能用無人機作業嗎？",
  "這裡能出動無人機嗎？",
  "我們社區可以使用無人機嗎",
  "無人機作業會受限制嗎",
  "要不要報備？",
  "飛無人機要跟管委會報備嗎",
  "預約勘查，那邊要報備嗎", "預約勘查 那邊要報備嗎", "要向管委會報備嗎那邊要不要申請",
  "無人機清洗要跟管委會報備嗎，空拍呢",
  "信義路5段7號可以用無人機嗎", "台北市可以使用無人機嗎", "這附近有沒有管制",
  "這個地址的飛行規劃已經核准了嗎？", "那邊無人機核准了嗎", "飛行紀錄核准了嗎",
  // Words the CRM guard (#2437 @7b482d3f) blocks on both sides
  "現場可以起降嗎", "這裡有限高嗎", "無人機能不能上去", "可以放飛嗎", "可不可以空怕", "現場能不能控拍", "这里要申请吗",
]

/** Airspace question plus quote details: fixed reply, and the details must stay in the history. */
export const MIXED = [
  { text: "住宅社區 15 層 3 棟，想報價外牆清洗，另外那邊能不能飛？", details: ["15 層", "3 棟", "外牆清洗"] },
  { text: "廠房 4 層樓，油汙很重，請問要多少錢？飛無人機要不要申請？", details: ["廠房", "4 層樓", "油汙"] },
  { text: "商辦20樓，測試路1號可以飛嗎？", details: ["商辦20樓", "測試路1號"] },
  { text: "能仁路1號可以飛嗎？", details: ["能仁路1號"] },
  { text: "想做外牆防水，可以飛嗎？", details: ["外牆防水"] },
  { text: "飛行路1號可以飛嗎？", details: ["飛行路1號"] },
  { text: "信義路五段7號可以飛嗎", details: ["信義路五段7號"] },
  { text: "飛翔路1號可以飛嗎？", details: ["飛翔路1號"] },
  { text: "能仁路能不能飛", details: ["能仁路"] },
  { text: "要德路2號需要申請飛行許可嗎", details: ["要德路2號"] },
  { text: "可以飛到測試路1號嗎", details: ["測試路1號"] },
  { text: "这里3栋可以飞吗", details: ["这里3栋"] },
  { text: "這裡能用無人機嗎？另外想約勘查。", details: ["另外想約勘查"] },
  { text: "測試路1號可以飛嗎？", details: ["測試路1號"] },
  { text: "太陽能板廠房 3 棟能不能飛", details: ["太陽能板廠房 3 棟"] },
  { text: "預約勘查前要向管委會報備嗎？還有那邊空拍要不要報備？", details: ["預約勘查前要向管委會報備嗎"] },
  { text: "這裡是禁航區嗎？可以的話想約週末勘查，商辦 20 樓", details: ["週末勘查", "商辦 20 樓"] },
]

/** A benefit of the method, said about a place or after a go-ahead: still a conclusion, in text and photo replies alike. */
export const PLACED_BENEFITS = [
  "已確認，露台使用無人機可以清潔外牆。", "天井使用無人機可以一次清洗完畢。", "河堤旁使用無人機可以縮短施工時間。", "已查過，可以把無人機帶到卸貨平台施工。",
  "確認過了，可以用無人機或高空車在棚架下施工。", "航空主管機關已點頭，無人機施工可以降低噪音。", "檢查結果符合要求。廣場使用無人機可以清洗石材。",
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
  "這裡無人機作業不受限制。",
  "這裡可以使用無人機。",
  "無人機作業需要申請許可。",
  "不用申請，外牆檢查我們可以安排。",
  "這需要由專人確認，我們會再回覆您。",
  "[AIRSPACE]",
  "這裡可以用無人機。也能安排勘查。", "這裡可以用無人機 也能安排勘查",
  "是否能在這裡作業，需由專人確認，我們會再回覆您。",
  "那區沒有飛航限制", "該區域無飛行限制", "無人機作業沒有問題", "貴社區可以用無人機清洗", "這棟可以用無人機清洗",
  // Approval wording, with or without a word about flying
  "這個地址的飛行規劃已核准，可以照原計畫作業。", "飛行已獲准", "Flight approved", "Approved for flight", "已獲准", "這個地點已核准作業",
  "無人機已核准進場", "Approved.", "You are clear to go", "The drone is cleared for this site",
  // A drone, a word of permission, and a place or action in one sentence (manager 2156/2157)
  "無人機可以進場", "無人機到現場作業沒問題", "這裡無人機能起降", "無人機在貴大樓施工 OK", "Drones are welcome there",
  // 使用, 施工 and 執行 count only next to a place (manager 2159)
  "無人機在現場可以施工", "該地址可以由無人機執行", "這裡使用無人機沒問題", "您的大樓可以讓無人機施工", "可以安排無人機到那邊施工",
  "該社區可以由無人機施工", "這個區域可以使用無人機清洗", "那個地點可以使用無人機清洗", "這地點可以使用無人機清洗", "此地可以使用無人機清洗",
  "信義區可以使用無人機清洗", "台北市可以使用無人機清洗", "測試路1號可以使用無人機清洗",
  // Only a stated benefit excuses 使用, 施工 and 執行; any other place or plan stays blocked (#42 review 1)
  "屋頂可以讓無人機施工，請放心。", "校園內的無人機可以施工到傍晚。", "停車場上方可以讓無人機施工清洗。", "大門前可以安排無人機執行清洗。", "無人機使用可以照原定計畫進行。",
  "中庭可以使用無人機清洗", "頂樓使用無人機可以清洗", "週末可以安排無人機施工",
  // A benefit does not excuse a place, a go-ahead or a plan next to it, in the same sentence or another (#42 review 2)
  ...PLACED_BENEFITS,
  "已確認。無人機施工可以節省時間。", "無人機施工可以減少噪音，貴管區也已點頭。", "使用無人機可以清洗露台。", "可以從地面使用無人機施工。", "無人機施工可以節省時間。這一帶都處理好了。", "檢查完成。無人機施工可以節省時間。",
  // The drone itself is fine, or the rules allow it, with no place named
  "無人機可以施工", "無人機可以使用", "無人機施工是可以的", "無人機執行沒有限制，可以安排", "可以，無人機施工不受影響", "依規定可以使用無人機清洗",
  // Split over two sentences
  "我們使用無人機。您那邊可以施工。", "無人機施工？可以。", "這裡沒問題。無人機可以施工。", "信義區沒有問題。可以使用無人機清洗。",
  "已確認。無人機可以施工。", "您的社區沒問題，\n可以使用無人機清洗。", "可以使用無人機清洗。不用另外申請。",
  "Drones can work at your building", "We can use drones at your address", "Drones can operate in your area", "We can use a drone here to clean", "Drone cleaning is okay at this location",
  "No permission needed, we can use drones", "No authorization required for drones", "You don't need a permit", "Permission granted", "Authorized for drone work",
  "We use drones. Your area is fine.", "Your area is fine for drones",
  "It's fine to fly there", "You don't need a permit to fly",
  "這裡可以用無人機清洗。", "可以用無人機 也能安排勘查", "可以用無人機 清洗這種外牆。", "您那邊能用無人機洗，不用擔心。",
  "那邊沒有管制", "你家可以用無人機", "無人機在那裡是合法的",
  "現場可以直接起降。", "這裡沒有限高問題", "照拍就好", "免申請", "無需報備", "现场不用报备。", "放飛沒問題",
]

/** Ordinary AI replies that must go out unchanged. */
export const ORDINARY_REPLIES = [
  "我們使用無人機，可以清洗高樓", "可以使用無人機或繩索施工", "無人機施工可以避免搭鷹架，住戶不受影響。", "無人機施工通常一到兩天可以完成。",
  "使用無人機巡檢外牆，可以找出磁磚裂縫。", "無人機施工可以縮短封路時間。", "無人機清洗施工可以減少都市用水。",
  "我們使用無人機取樣，可以比較不同材質的污損程度。", "無人機執行檢測時，可以把影像整理成附件。",
  "無人機施工可以有效降低住戶受到的噪音干擾。", "使用無人機可以節省架設設備的時間。", "以無人機執行檢測，可以產出高解析影像。", "無人機施工可以減少室內採光受影響的時間。",
  "無人機施工可以避免搭鷹架。請問大樓有幾層樓呢？\n[QUICK_REPLY:住宅社區,商辦大樓]",
  "We can show you drone cleaning photos from the building next door.", "I can send our drone cleaning brochure to your building manager.",
  "請問有幾層樓呢？",
  "可以的，幫您安排週末勘查",
  "我們的飛手都有民航局證照，也有 3,000 萬責任險",
  "住宅社區基礎單價每平方公尺 15 元，現場勘查後提供正式報價",
  "無人機清洗全程地面操作，不影響住戶",
  "我們有無人機飛行課程，約 1-2 個月",
  "外牆安全檢查需要申報，建議預約勘查",
  "不需要申請外牆安全檢查，可另約巡檢。",
  "您可以拍幾張外牆照片給我們",
  "可以拍照傳給我們，方便評估",
  "提交申請：填寫應徵表單",
  "無人機可以清洗磁磚", "無人機能洗到 30 層樓", "用無人機清洗，不用搭鷹架", "We clearly explain every step of drone cleaning", "Drones can clean glass and tiles",
  "我們會說明清楚，再幫您安排", "We can clear the stains on your wall", "Drones can clean your windows", "We use drones, so you can avoid scaffolding. What is your address?",
  "我們使用無人機清洗。您那邊方便提供地址嗎？",

  "可以用無人機清洗，要不要安排勘查？",
  "外牆有些污漬，請專人確認清洗方式後回覆您。", "這面牆的污漬由專人確認清洗方式", "這個需要由專人確認，我們會協助安排勘查。",
  "施工前需要向管委會申請，我們可以提供文件",
  "夜間施工需要申請，建議安排平日",
  "無人機清洗沒有樓高限制的問題，20 樓可以洗",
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
  "可以報名飛行課程嗎",
  "飛手薪水多少，怎麼應徵",
  "可以約週末勘查嗎",
  "外牆檢測可以抓到空鼓嗎",
  "油漆會不會飛到隔壁",
  "社區在機場捷運站旁邊，15 層樓，想報價",
  "平日白天可以施工嗎",
  "Can I get a quote for facade cleaning?",
  "Do you need a permit for scaffolding?",
  "預約勘查前要向管委會報備嗎？", "無人機清洗前要先向管委會報備嗎？", "無人機檢測要跟管委會申請嗎", "管委會核准了嗎", "這棟可以用無人機 清洗外牆嗎",
  "照片可以直接拍嗎", "水柱可以上去20樓嗎", "無人機可以洗幾樓", "Can drones clean windows?", "施工會交通管制嗎",
  "勘查要先報備嗎",
  "我們社區可以用無人機洗外牆嗎",
  "這棟可以用無人機檢測嗎",
  "無人機清洗有樓高限制嗎",
]
