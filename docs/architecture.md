# 卡費追蹤 — 架構文件

> 適用版本：`APP_VERSION = '1.1.0'`（`js/app.js:7`）、storage key `card-tracker-v1`（`js/store.js:5`）。
> 本文只描述程式碼實際內容；程式碼看不出來的地方標為「不確定」。
> 文件撰寫時的測試現況：`npm test` 47 個測試全數通過。

純前端 PWA：沒有後端、沒有 build 步驟，所有資料存在瀏覽器 `localStorage`。程式分成三層：

- 純邏輯模組（可在 Node 直接測試）：`dates.js`、`money.js`、`billing.js`、`rates.js`、`store.js`
- 介面層：`app.js`（畫面渲染、事件委派、對話框、匯入／匯出）
- 外殼與離線層：`index.html`、`sw.js`、`manifest.webmanifest`、`styles.css`

---

## 1. 檔案地圖

| 檔案 | 職責 |
| --- | --- |
| `index.html` | 頁面骨架：頂欄 `#topbar`、內容區 `#main`、右下新增鈕 `#fab`、底部分頁列 `#tabbar`、共用對話框 `#sheet`，並以 ES module 載入 `js/app.js`（`index.html:20-44`）。 |
| `styles.css` | 手機優先的版面與元件樣式；`:root` 定義顏色、圓角、最大寬度等設計變數（`styles.css:1-15`），其餘為各元件樣式（本次未逐行分析）。 |
| `manifest.webmanifest` | PWA manifest：App 名稱、standalone 顯示、直向、主題色與 192／512 圖示（`manifest.webmanifest:1-17`）。 |
| `sw.js` | Service worker：安裝時 precache App 外殼（`sw.js:5-28`），activate 時清舊快取（`sw.js:30-37`），fetch 採 stale-while-revalidate、只處理同源 GET（`sw.js:39-61`）。 |
| `js/app.js` | 全部 UI 與互動：四個分頁（帳單／消費／固定／設定）、帳單明細頁、所有對話框、匯率抓取觸發、匯出匯入、service worker 註冊（共 1457 行）；含消費／退款類型切換與帳單明細頁的退款／折抵入口。 |
| `js/dates.js` | 純日期工具：以 `YYYY-MM-DD` 字串與 UTC 毫秒做閏年、月底夾日、加減日、加月、星期與格式化，不依賴系統時區（`js/dates.js:1-114`）。 |
| `js/billing.js` | 信用卡帳單規則：截單日、帳期、到期日、消費歸屬哪一期、固定扣費展開、單期明細合併與總額（含退款負項）、到期／截單文案（`js/billing.js:1-177`）。 |
| `js/money.js` | 幣別清單（17 種，基準 HKD）、金額四捨五入、換算、數字／金額／匯率格式化（`js/money.js:1-60`）。 |
| `js/rates.js` | 匯率抓取與解析：組出 currency-api 主／備援網址、解析回應、`lookupRate` 快取與往前找 7 天、未來日用 latest、`RateError`（`js/rates.js:1-96`）。 |
| `js/store.js` | 資料層：預設 state、備份／還原格式驗證 `parseBackup`（含交易類型 `type` 正規化）、`localStorage` 讀寫、刪卡連帶清除（`js/store.js:1-227`）。 |
| `tests/dates.test.js` | `dates.js` 的單元測試（9 個）。 |
| `tests/money.test.js` | `money.js` 的單元測試（3 個）。 |
| `tests/billing.test.js` | `billing.js` 的單元測試（18 個）。 |
| `tests/rates.test.js` | `rates.js` 的單元測試（9 個）。 |
| `tests/store.test.js` | `store.js` 的單元測試（8 個）。 |
| `tools/make_icons.py` | 只用 Python 標準庫重新產生三個 PNG 圖示的腳本（`tools/make_icons.py:1-95`）。 |
| `README.md` | 給使用者的說明：功能、使用流程、隱私、匯率來源、本機預覽、專案結構、改版注意事項。 |
| `.gitignore` | 忽略本地資料夾、備份 JSON（`kafei-backup-*.json` 等）、系統檔與 `node_modules`（`.gitignore:1-12`）。 |
| `package.json` | `"type": "module"`，`npm test` 執行 `node --test`（`package.json:1-8`）。 |

---

## 2. 依賴關係

### 模組 import 圖

```
index.html ──> js/app.js
                  ├── js/dates.js
                  ├── js/billing.js ──> js/dates.js, js/money.js
                  ├── js/money.js
                  ├── js/store.js ────> js/money.js, js/dates.js
                  └── js/rates.js ────> js/dates.js
index.html ──> styles.css
sw.js / manifest.webmanifest 的資產清單（見 sw.js:5-19）
```

對應原始碼：`js/app.js:1-5`、`js/billing.js:5-6`、`js/rates.js:5`、`js/store.js:2-3`；`dates.js` 與 `money.js` 沒有 import。

### 主要呼叫關係

- `app.js` 啟動時：`loadState()` 讀 localStorage（`js/app.js:11`）→ 綁定文件層點擊委派（`js/app.js:1319`）→ `render()` 畫第一個分頁（`js/app.js:1379`）。
- 任何寫入：`persist()`（`js/app.js:36-42`）→ `saveState()`（`js/store.js:225-227`）。
- 帳單畫面：`renderBills` / `renderStatementPage`（`js/app.js:196,271`）→ `computeStatement`（`js/app.js:136-146`）→ `billing.statementFromCutoff`、`billing.buildStatementItems`（`js/billing.js:13-27,93-159`）→ 需要的匯率由 `cachedRateInfo` 同步查快取（`js/app.js:73-88`）→ 缺匯率時 `runRateJobs` 呼叫 `rates.lookupRate` 非同步補抓（`js/app.js:97-132`）。
- 消費對話框：`openTxDialog`（`js/app.js:668`）→ `lookupRate`（`js/app.js:818-842`）→ 儲存後 `render()`。
- 固定扣費分頁：`renderFixed` → `scheduleText` / `periodText`（`js/app.js:388-407`）→ `billing.occurrencesBetween`（`js/billing.js:54-89`）。
- 設定分頁：`renderSettings`（`js/app.js:437`）→ `exportBackup` / `parseBackup` / `deleteCardCascade`（`js/app.js:523-541,492-520`、`js/store.js:39-199,202-212`）。
- 測試檔只 import 對應的純邏輯模組，不 import `app.js`。

---

## 3. 資料流：記一筆消費

以「在帳單或消費分頁按右下角＋，記一筆外幣消費」為例：

1. **按下新增鈕**：`#fab` 按鈕帶 `data-action="add-tx"`（`index.html:23`）；`render()` 只在帳單或消費分頁顯示它（`js/app.js:1313-1314`）。空狀態下的「記一筆消費」按鈕也是同一個 action（`js/app.js:351`）。
2. **事件委派**：文件層 click listener 找到 `[data-action]`（`js/app.js:1319-1322`），`case 'add-tx'` 呼叫 `openTxDialog()`（`js/app.js:1339-1341`）。
3. **前置檢查與初始值**：`openTxDialog`（`js/app.js:668`）若 `state.cards` 為空先開「先新增卡片」提示（`js/app.js:669-672`、`556-572`）；否則預設卡片為第一張、幣別 HKD、模式 auto、日期為今天（`js/app.js:674-681,698`）。
4. **輸入外幣與日期 → 抓匯率**：幣別 `change`（`js/app.js:882-888`）或日期 `change`（`js/app.js:890-898`）時，若模式是 auto 且非 HKD，呼叫 `fetchAuto`（`js/app.js:818-842`）。`fetchAuto` 以遞增 token 丟棄過期回應（`js/app.js:822,828,837`），呼叫 `lookupRate({currency, date, today, cache: state.rates, fetchJson})`（`js/app.js:827`）。
5. **匯率查詢細節**：`lookupRate`（`js/rates.js:60-96`）先查 `state.rates['幣別:日期']` 快取（`js/rates.js:80-86`）；沒有就依序打 jsDelivr 與 pages.dev 兩個網址（`js/rates.js:27-33,43-53,87`）；失敗就往回找最多 7 天（`js/rates.js:9,81-94`）；成功寫入 `state.rates['幣別:實際匯率日']`（`js/rates.js:90`）。若是未來日（固定扣費才會用到），改用 latest 端點並以 `fetchedOn` 當日快取（`js/rates.js:65-78`）。
6. **暫存匯率快取**：`fetchAuto` 成功後把 `state.rates` 立刻 `persist()` 寫入 localStorage（`js/app.js:831-835`），並更新 `f.autoRate = {rate, rateDate}`（`js/app.js:829`）。`http` 包裝是 `fetchJson`（`js/app.js:66-70`）。
7. **畫面換算預覽**：使用者輸入金額觸發 `syncConv`（`js/app.js:880`、定義 `751-816`），以 `money.convert(amount, rate)` 顯示約當 HKD 並決定儲存鈕是否可用（`js/app.js:771-779`）。`parseAmount` 限制正數、最多兩位小數（`js/app.js:44-49`）。
8. **送出表單**：`#tx-form` submit listener（`js/app.js:919-990`）：
   - 驗證金額、幣別、日期格式且不得晚於今天（`js/app.js:925-931`）。
   - 決定匯率欄位（`js/app.js:933-962`）：HKD → `rate=1, rateSource='fixed'`；auto → 用 `f.autoRate`、`rateSource='auto'`、`hkd=convert(amount, rate)`；自訂匯率 → `rateSource='manual'`、`rateDate=date`；實際 HK$ → `hkd=輸入值`、`rate=hkd/amount`、`rateSource='manual-hkd'`。
9. **組出消費紀錄**：`rec = { id, cardId, date, currency, amount, note, hkd, rate, rateDate, rateSource, createdAt, updatedAt }`（`js/app.js:965-978`）；編輯時沿用 `id`／`createdAt`（`js/app.js:966,976`）。
10. **寫入記憶體 state**：新增時 `state.transactions.push(rec)`；編輯時以 `id` 找到索引覆蓋（`js/app.js:980-986`）。
11. **持久化**：`persist()`（`js/app.js:36-42`）→ `saveState(state)`（`js/store.js:225-227`）→ `localStorage.setItem('card-tracker-v1', JSON.stringify(state))`（key 見 `js/store.js:5`）。若 `setItem` 失敗（例如空間不足），`persist` 跳出 `alert` 提示先匯出備份（`js/app.js:37-41`）。
12. **重畫畫面**：`dlg.close(); render()`（`js/app.js:988-989`）。`render` 依 `ui.route` 與 `ui.tab` 呼叫對應的 render（`js/app.js:1296-1307`）。
13. **回到帳單顯示**：`renderBills` 對每張卡用 `billing.statementForDate(card, today)` 找目前進行中的帳單（`js/app.js:209-211`），再用 `computeStatement`（`js/app.js:136-146`）呼叫 `billing.statementFromCutoff` 算期間、`billing.buildStatementItems` 篩出期間內交易與固定扣費並加總（`js/billing.js:96-100,150-158`）。若外幣固定扣費缺匯率，`runRateJobs` 非同步補抓後再 persist + render（`js/app.js:97-132,268,339`）。
14. **之後查看**：消費分頁由 `renderTx` 依交易日期月份分組、依日期與 `createdAt` 倒序（`js/app.js:349-389`）；點任一列走 `edit-tx` 委派重開同一個對話框。

### 退款／折抵流程

- 帳單明細頁的「＋ 退款／折抵」按鈕帶 `data-action="add-refund"` 與卡片、截單日；事件委派呼叫 `openTxDialog({ preset })`，預設 `type: 'refund'`，日期夾在該期 `periodStart`～`min(today, periodEnd)`，卡片與類型鎖定（`js/app.js` 的 `case 'add-refund'`）。
- 一般新增／編輯消費對話框也可切換類型「消費」／「退款／折抵」；金額一律輸入正數，儲存時交易增加 `type: 'purchase' | 'refund'`。
- 退款沿用交易相同的日期、幣別、匯率與 `hkd` 儲存方式；`buildStatementItems` 以 `txEffect(tx)` 計算 `effect`，退款為 `-tx.hkd`，總額加總 `effect`。退款列顯示負金額、綠色「退款」標籤，可點擊編輯或刪除。

---

## 4. 資料結構

### 頂層 state（`js/store.js:8-18`）

```js
{
  version: 1,            // STATE_VERSION（js/store.js:6），parseBackup 只接受 1（js/store.js:49）
  cards: [],             // 卡片陣列
  transactions: [],      // 消費紀錄陣列
  fixed: [],             // 固定扣費範本陣列
  overrides: {},         // 單期固定扣費調整，key = `${fixedId}|${YYYY-MM-DD}`
  rates: {},             // 匯率快取
  settings: {},          // 目前只有 lastExportAt（js/store.js:190-193）
}
```

### 卡片 card（建立：`js/app.js:641`；清理驗證：`js/store.js:72-79`）

| 欄位 | 型別 | 意義 |
| --- | --- | --- |
| `id` | string | `makeId()` 產生的唯一識別（`js/store.js:20-27`）。 |
| `name` | string | 簡稱（1–6 字元輸入框，`js/app.js:598`），列表與徽章顯示前兩字（`js/app.js:30-34`）；不可與其他卡重名（不分大小寫，`js/app.js:627-631`）。 |
| `label` | string | 選填名稱／說明（例如銀行卡名），預設空字串（`js/app.js:599`）。 |
| `cutoffDay` | int 1–31 | 每月截單日，短月夾到月底（`js/billing.js:8-11`）。 |
| `dueDay` | int 1–31 | 截單月的下一個月的繳費日，短月夾到月底（`js/billing.js:17-19`）。 |
| `color` | string | 徽章底色，新增時從 8 色輪替（`js/app.js:8,641`），預設 `#4f46e5`（`js/store.js:78`）。 |

### 消費紀錄 transaction（建立：`js/app.js:965-978`；驗證：`js/store.js:82-113`）

| 欄位 | 型別 | 意義 |
| --- | --- | --- |
| `id` | string | 唯一識別（`makeId()` 或編輯時沿用）。 |
| `cardId` | string | 所屬卡片 id。 |
| `date` | `YYYY-MM-DD` | 消費日，不可晚於今天（`js/app.js:931`），只用本地日期字串。 |
| `currency` | string | 幣別代碼，必須在 `money.CURRENCIES` 內（`js/money.js:5-22`、`js/store.js`）。 |
| `amount` | number > 0 | 原幣金額絕對值，最多兩位小數（`js/app.js:44-49`）；退款同樣輸入正數。 |
| `note` | string | 備註，可空（輸入上限 60 字；儲寫入時再 slice 80）。 |
| `hkd` | number >= 0 | 換算後的港幣金額絕對值，建立當下即固定寫入。 |
| `rate` | number > 0 | 1 單位原幣兌 HKD 的匯率；HKD 為 1。 |
| `rateDate` | `YYYY-MM-DD` | 匯率日期：HKD／手動為消費日；auto 為實際抓到匯率的日期（可能早於消費日，`js/rates.js:81-94`）。 |
| `rateSource` | `'auto' \| 'manual' \| 'manual-hkd' \| 'fixed'` | 匯率來源（`js/store.js`）：`auto` 自動抓取、`manual` 自訂匯率、`manual-hkd` 直接輸入實際港元扣款、`fixed` 用於 HKD（匯率固定 1）。 |
| `type` | `'purchase' \| 'refund'` | `purchase` 為一般消費（正項）；`refund` 為退款／折抵，於帳單合計時取負值。舊備份沒有此欄位時 `parseBackup` 正規化為 `purchase`。 |
| `createdAt` | ISO 時間字串 | 建立時間（UTC ISO），同日期排序用（`js/billing.js`）。 |
| `updatedAt` | ISO 時間字串 | 最後更新時間，每次儲存都重寫。 |

> 相容性注意：`type` 是新增欄位，`STATE_VERSION` 仍為 1。舊備份可正常匯入並將缺少的 `type` 視為 `purchase`；但舊版 App 匯入含 `refund` 的新備份時會忽略 `type`，把退款當成一般消費，因此更新後應同步更新所有裝置的 App 快取。

### 固定扣費範本 fixed（建立：`js/app.js:1179-1191`；驗證：`js/store.js:115-154`）

| 欄位 | 型別 | 意義 |
| --- | --- | --- |
| `id` | string | 唯一識別。 |
| `name` | string | 名稱（最多 40 字，`js/app.js:1029`）。 |
| `cardId` | string | 所屬卡片 id。 |
| `amount` | number > 0 | 每期原幣金額（單期可被 override 改）。 |
| `currency` | string | 幣別代碼，支援清單同上。 |
| `cycle` | `'monthly' \| 'yearly'` | 週期（`js/store.js:127`）。 |
| `day` | int 1–31 | 扣款日，短月夾到月底。 |
| `month` | int 1–12，僅 yearly | 年度扣款的月份；monthly 不存此欄位（`js/app.js:1187`、`js/store.js:138-140,149`）。 |
| `startMonth` | `YYYY-MM` | 開始年月（含）。 |
| `endMonth` | `YYYY-MM \| null` | 結束年月（含），可空；不可早於 `startMonth`（`js/store.js:137`）。 |
| `active` | boolean | 停用後 `occurrencesBetween` 回傳空陣列（`js/billing.js:55`、`js/app.js:1044`）。 |

### 單期調整 overrides（`js/store.js:156-172`、`js/billing.js:105-109`、`js/app.js:1223-1273`）

- key：`${fixed.id}|${date}`（`js/billing.js:105`、`js/app.js:1224`）。
- value：`{}` 不會被存；有效欄位：
  - `skipped: true`：略過該期，不列入帳單（`js/billing.js:107`、`js/app.js:1253`）。
  - `amount: number > 0`：只改該期金額（`js/billing.js:108-109`、`js/app.js:1268`）。
- 若改回與範本相同金額會直接刪除該 override（`js/app.js:1267`）；`parseBackup` 會清掉 `skipped: false` 之類的無效值（`js/store.js:163-171`）。

### 匯率快取 rates（`js/rates.js:65-94`、`js/store.js:174-188`）

- `rates['JPY:2026-12-26'] = { rate, date }`：某幣別某實際日期的匯率（`js/rates.js:90`；未來日抓 latest 時也會順便寫入實際匯率日 key，`js/rates.js:75`）。
- `rates['JPY:latest'] = { rate, date, fetchedOn }`：未來日固定扣費用的最新匯率，`fetchedOn` 為抓取當天，用來做每日一次的快取（`js/rates.js:68-70,76`）。
- 匯率以「1 單位外幣 = ? HKD」表示，API 路徑 `/v1/currencies/<外幣>.json` 取 `data[外幣].hkd`（`js/rates.js:18-25,27-33`）。

### settings（`js/store.js:190-193`、`js/app.js:525-526`）

- `lastExportAt`：上次匯出備份的 ISO 時間字串，顯示在設定分頁（`js/app.js:439`）。

---

## 5. 帳期規則（依 `billing.js` 與 `dates.js` 實際實作）

### 5.1 日期基礎（`js/dates.js`）

- 所有日期以 `YYYY-MM-DD` 字串傳遞；`parseISO` 以正規表示式解析並檢查月份 1–12、日數不超過該月天數（`js/dates.js:31-41`）；`isValidISO` 即 `parseISO !== null`（`js/dates.js:43-45`）。
- 閏年規則：4 年一閏、100 年不閏、400 年再閏（`js/dates.js:10-12`）；`daysInMonth` 用固定天數表處理 2 月例外（`js/dates.js:3,14-17`）。
- **月底夾日** `clampDay(year, month, day)`：回傳 `min(day, daysInMonth(year, month))`（`js/dates.js:19-21`）。
- 加減日：把日期轉成 UTC 毫秒（`Date.UTC`，`js/dates.js:47-51`）加 `n * 86400000` 再轉回 ISO（`js/dates.js:53-56`），因此不受本地時區與夏令時間影響。`diffDays` 同理取毫秒差除以一天（`js/dates.js:58-60`）。
- 加月 `addMonths(ym, n)`：以「年 × 12 + (月 - 1) + n」換算，支援跨年與負數（`js/dates.js:67-73`）。
- 星期以 UTC 取得 `getUTCDay()` 再對照 `['日','一','二','三','四','五','六']`（`js/dates.js:4,84-90`）。
- 唯一取「今天」的地方是 `todayISO()`，用本地時間的年月日組 ISO（`js/dates.js:62-65`）；`app.js` 的 `today()` 只是轉呼叫（`js/app.js:22-24`）。

### 5.2 截單日

- `cutoffInMonth(card, ym)`（`js/billing.js:8-11`）：把 `ym` 拆成年、月，回傳 `toISO(y, m, clampDay(y, m, card.cutoffDay))`。
- 也就是「該月第 `cutoffDay` 天；若該月沒有這一天，取月底」。例：截單日 31 號在 2026-02 為 2026-02-28、2028-02 為 2028-02-29（測試 `tests/billing.test.js:12-13`）。
- 每個月只有一個截單日（`cutoffInMonth` 是 `ym` 的函式）。

### 5.3 帳單期間（`statementFromCutoff`，`js/billing.js:13-27`）

給定卡片與某個截單日 `cutoffISO`（必須是該月 `cutoffInMonth` 算出的日期）：

- `cutoff` = `cutoffISO`（`js/billing.js:22`）
- `periodEnd` = `cutoffISO`（含當天，`js/billing.js:24`）
- `periodStart` = 上月截單日 `cutoffInMonth(card, addMonths(ym, -1))` 的**翌日** `addDays(prevCutoff, 1)`（`js/billing.js:15-16,23`）
- 回傳 `{ cardId, cutoff, periodStart, periodEnd, dueDate }`（`js/billing.js:20-26`）

也就是註解所寫：「一期帳單 = 上月截單日翌日 ～ 本月截單日（含當天）」（`js/billing.js:1-3`）。相鄰帳期首尾相接：前期 `periodEnd` 的下一天就是下期 `periodStart`；月底夾日後仍保持連續（例：截單日 31 號，2/28 截單的期間是 2/1–2/28，測試 `tests/billing.test.js:69-73`）。

### 5.4 到期日（繳費日）

- 在 `statementFromCutoff` 內計算（`js/billing.js:17-19`）：取截單月 `ym` 的**下一個月** `nextYM = addMonths(ym, 1)`（`js/billing.js:17`），到期日為下個月的第 `dueDay` 天，短月用 `clampDay` 夾到月底（`js/billing.js:18-19`）。
- 注意：到期月是「截單月 + 1」，不是「消費月 + 1」也不是「帳期結束月 + N」。
- 例：截單 23 號、繳費 13 號，2027-01-23 截單 → 2027-02-13 到期（測試 `tests/billing.test.js:26-33`）；截單 31 號、繳費 31 號，2026-01-31 截單 → 2026-02-28 到期（測試 `tests/billing.test.js:74`）；截單 30 號、繳費 31 號，2026-01-30 截單 → 2026-02-28 到期（測試 `tests/billing.test.js:79-84`）。

### 5.5 某筆消費屬於哪一期（`statementForDate`，`js/billing.js:30-36`）

1. 解析消費日 `iso` 取得年月 `ym`（`js/billing.js:31-32`）。
2. `c = cutoffInMonth(card, ym)` 算本月截單日（`js/billing.js:33`）。
3. 若 `iso <= c`：歸屬本月截單的那一期（`cutoff = c`）；否則歸屬下個月的截單日 `cutoffInMonth(card, addMonths(ym, 1))`（`js/billing.js:34`）。
4. 以該截單日呼叫 `statementFromCutoff` 得到完整帳期與到期日（`js/billing.js:35`）。
5. 結論：**截單日當天算本期**，截單日翌日起算下一期（註解 `js/billing.js:29`，測試 `tests/billing.test.js:36-56`）。月底夾日時也成立：例如截單日 31 號，2026-02-28 屬於 2/28 那期，2026-03-01 屬於 3/31 那期（測試 `tests/billing.test.js:75-76`）。

### 5.6 決定要列出哪些帳單（`app.js` 的用法）

`renderBills`（`js/app.js:196-269`）對每張卡：

1. `openStmt = statementForDate(card, today)` 取得「進行中」這一期的截單日（`js/app.js:210`）。
2. 起算月份 `fromYM` 取該卡最早交易月或固定扣費最早 `startMonth`（`earliestMonthForCard`，`js/app.js:148-156,212`），下限夾在 `2000-01`（`js/app.js:213`）。
3. 從 `fromYM` 逐月走到 `openYM` 前一個月（`js/app.js:217-226`）：對每月截單日呼叫 `computeStatement`（`js/app.js:218-220`）：
   - 截單日 `< today` 且 `dueDate >= today` → 「即將繳費」（`js/app.js:219-221`）
   - 截單日 `< today` 且 `dueDate < today` → 「歷史帳單」（`js/app.js:219,222`）
   - 截單日 `>= today` 的當月不在此迴圈，而是由第 1 步的 `openStmt` 放入「進行中（未截單）」（`js/app.js:228-230,244-246`）
4. 各組排序：即將繳費依 `dueDate`、進行中依 `cutoff`、歷史依 `cutoff` 反序（`js/app.js:233-235`）。每期金額是把該期交易與固定扣費的 HKD 加總，缺匯率的項目不計入並計入 `pendingCount`（`js/billing.js:150-158`）。

### 5.7 固定扣費如何落入帳期（`occurrencesBetween` 與 `buildStatementItems`）

- `occurrencesBetween(tpl, fromISO, toISO)`（`js/billing.js:54-89`）是純函式推算，**不儲存實際扣款紀錄**（註解 `js/billing.js:53`）：
  - 停用、`fromISO > toISO`、無 `startMonth`、`endMonth < startMonth` 都回傳空陣列（`js/billing.js:55-59`）。
  - 把查詢區間換成月份，與範本的 `startMonth`／`endMonth` 取交集 `[lo, hi]`（`js/billing.js:61-65`）。
  - `yearly`：從 `lo` 年到 `hi` 年逐年組出 `tpl.month` 月 `tpl.day` 號（夾月底），只保留落在 `[lo, hi]` 月份與 `[fromISO, toISO]` 日期內的（`js/billing.js:68-77`）。
  - `monthly`：從 `lo` 逐月加一（上限 1200 次迴圈）組出該月 `tpl.day` 號（夾月底），同樣篩日期區間（`js/billing.js:78-87`）。
- `buildStatementItems`（`js/billing.js:92-165`）：
  1. 交易：`tx.cardId === stmt.cardId` 且 `stmt.periodStart <= tx.date <= stmt.periodEnd` 才列入；`effect = txEffect(tx)`，一般交易為 `tx.hkd`、`type === 'refund'` 為 `-tx.hkd`（`js/billing.js:92-105`）。
  2. 固定扣費：同卡且 `occurrencesBetween(tpl, periodStart, periodEnd)` 的每個日期都列入；以 key `${tpl.id}|${date}` 查 `overrides`，`skipped` 則跳過、有 `amount` 則改用該金額（`js/billing.js`）。
  3. 匯率：`currency === 'HKD'` 時 `rate = 1`、`hkd = roundMoney(amount)`；外幣用傳入的同步 `rateLookup(currency, date)`（`app.js` 傳 `cachedRateInfo`，查的是 `state.rates`），查到才 `convert(amount, rate)`，查不到 `hkd = null` 代表待補；固定扣費項目的 `effect` 等於其 `hkd`（待補時為 `null`）。
  4. 排序：先日期、同日固定扣費排在交易前、再依 `order`（交易用 `createdAt`，固定扣費為空字串）。
  5. 加總：各項 `effect` 為有限數字的才加總（退款為負數），其餘 `pendingCount++`；總額 `roundMoney`，因此退款可讓總額變成負數（`js/billing.js:156-164`）。
- 提醒文案：`dueLabel`／`cutoffLabel` 以 `diffDays(today, target)` 顯示「還有 N 天／今日／已過 N 天」（`js/billing.js:161-173`）；帳單名稱 `statementName` 只顯示「M 月 D 日帳單」（`js/billing.js:175-178`）。

---

## 6. 測試清單

執行方式：`npm test` → `node --test`（`package.json:5-7`），共 43 個測試、全部通過。測試只覆蓋純邏輯模組，`app.js`／`sw.js`／`index.html` 沒有任何自動化測試。

| 測試檔 | 數量 | 驗證內容 |
| --- | --- | --- |
| `tests/dates.test.js` | 9 | 閏年與月底天數（`5-12`）、`clampDay`（`14-20`）、`toISO`/`parseISO`/`isValidISO` 合法與非法輸入（`22-34`）、`addDays` 跨月／跨年／閏日（`36-43`）、`diffDays` 正負與零（`45-49`）、`addMonths` 跨年（`51-56`）、`monthOf`/`endOfMonthISO`（`58-64`）、`weekdayZh`（`66-71`）、各格式化函式（`73-79`）。 |
| `tests/money.test.js` | 3 | `roundMoney`/`convert` 的四捨五入邊界（`5-12`）；`formatHKD`（含負數顯示為 `-HK$...`）/`formatSignedHKD`/`formatOriginal`/`formatRate`；`CURRENCIES`/`isSupported`/`currencyName` 與大小寫敏感。 |
| `tests/billing.test.js` | 18 | `cutoffInMonth`；`statementFromCutoff` 期間與到期日；`statementForDate` 跨月、截單日當天、截單日翌日、跨年；截單日與繳費日 31 號夾月底；`statementsFromMonths`；`occurrencesBetween` 月繳、月底夾日、無結束月、年繳、晚開始、2/29、停用、倒序；`txEffect`/`buildStatementItems` 混合交易與固定扣費、override 略過／改金額、外幣匯率查詢呼叫、排序與總額、退款負項與淨額、退款為主的負總額、缺匯率計為 pending 而非 0、預設參數安全；`dueLabel`/`cutoffLabel`/`statementName`。 |
| `tests/rates.test.js` | 9 | `parseCurrencyApi` 合法與非法值；HKD 不抓網路；主網址成功與之後讀快取；主網址失敗改用 pages.dev；往前找 7 天與快取 key；無效匯率跳過；8 天都失敗丟 `RateError` 且不寫快取；未來日用 latest 且同日重用、隔日重抓；latest 備援網址。 |
| `tests/store.test.js` | 8 | `defaultState` 可被 `parseBackup` 接受；JSON 與物件輸入 round-trip；拒絕非 JSON、錯版本、壞卡／壞交易／壞幣別／壞日期／壞交易類型／壞固定扣費／壞 override／壞匯率；舊交易缺少 `type` 時預設為 `purchase`；保留 `refund` 類型；`settings` 只保留 `lastExportAt`；`deleteCardCascade` 刪卡、交易（含退款）、範本與其 overrides，保留無關 override 與 rates；`saveState`/`loadState` 以假 storage round-trip、空值與壞 JSON 回預設。 |

---

## 7. 可疑或沒把握的地方

### 7.1 疑似 bug

1. **未來日外幣固定扣費的匯率不會每日刷新**
   - `cachedRateInfo` 對 `date > today` 只檢查 `state.rates['幣別:latest']` 存在就回傳，沒有檢查 `fetchedOn`（`js/app.js:78-81`）。
   - `runRateJobs` 只要 `cachedRateInfo(...)` 有值就 `continue`（`js/app.js:105`），因此第一次抓到 latest 之後，`lookupRate` 永遠不會再被呼叫。
   - 但 `lookupRate` 未來日分支原本設計成「同一天內重用快取、隔天重抓」（`js/rates.js:65-78`，測試 `tests/rates.test.js:110-133`）；只有交易對話框的 `fetchAuto` 直接呼叫 `lookupRate`（`js/app.js:827`）才會觸發每日重抓。固定扣費路徑的隔日刷新實質上到不了，跨日後帳單會一直用舊 latest 匯率。

2. **截單日當天詳情頁顯示「未截單」，但同一頁又顯示「今日截單」**
   - `renderStatementPage` 以 `isOpen = cutoff >= t` 判斷（`js/app.js:283`），截單日當天 `cutoff === today` 為真，摘要標題附加「未截單」（`js/app.js:323`），截單日欄位顯示 `cutoffLabel` 的「今日截單」（`js/app.js:330`、`js/billing.js:171`）。
   - 依 `statementForDate` 規則截單日當天已是最後一天（`js/billing.js:29-35`）；帳單列表也把當天截單的那期放在「進行中（未截單）」（`js/app.js:210,244-246`）。語意上「未截單」是否該改成「今日截單」屬產品判斷，但同頁兩種說法並存。

3. **已停用且有結束年月的固定扣費，列表不顯示「已停用」**
   - `renderFixed` 的標題只看 `tpl.active` 決定是否加「已停用」標籤（`js/app.js:422`）；但 `periodText` 在有 `endMonth` 時提早回傳期間與剩餘期數，完全沒看 `tpl.active`（`js/app.js:394-405`）。若使用者同時勾「設定結束年月」又取消「啟用」，列表只會顯示「x/y – a/b・共 N 期」，看起來仍像啟用中（實際上 `occurrencesBetween` 因 `active === false` 不產生任何項目，`js/billing.js:55`）。

### 7.2 設計取捨需你確認

4. **固定扣費是「每次開啟即時由範本重算」，不是歷史快照**
   - `occurrencesBetween` 由範本參數直接展開，`buildStatementItems` 每次都重新合併（`js/billing.js:53-159`）；固定扣費沒有像交易那樣把某一期寫成獨立紀錄。
   - 後果：修改範本的扣款日、金額、幣別、起訖月，會**回溯改變過去已截單帳單**的內容與總額；把 `day` 從 20 改成 25，原本 key 為 `fixedId|舊日期` 的單期 override 不會被刪除但再也對不上（`js/billing.js:105`、`js/app.js:1125-1127` 只列出以 `fixedId|` 開頭的 key，無從對應到實際發生的日期）。是否刻意接受「歷史可重算」需要你確認。

5. **匯入備份不檢查參照完整性，孤兒資料可被接受並累積**
   - `parseBackup` 只驗各欄位型別與格式，不檢查 `transactions[].cardId`、`fixed[].cardId` 是否存在於 `cards`（`js/store.js:55-154`），也不檢查 `overrides` 的 key 是否對應存在的 `fixed.id`（`js/store.js:156-172`），也不檢查 id 重複。
   - `tests/store.test.js:49` 的樣本本身就含孤兒 override `'fx|2027-01-01'`，且測試斷言它會被保留（`tests/store.test.js:145`）。
   - 畫面上孤兒交易／固定扣費以灰色 `?` 徽章顯示（`js/app.js:375,420`）；孤兒 override 在固定扣費編輯畫面的還原清單看得到（`js/app.js:1125-1138`），但永遠不會被帳單使用。刪卡只刪 `removedFixed` 內的 override（`js/store.js:207-210`），這類孤兒會一直留著。是否要在匯入時嚴格拒絕或自動清掃，需要你決定。

6. **`loadState` 解析失敗時靜默回傳空狀態**
   - `loadState` 若 localStorage 內容不是合法 JSON、或 `parseBackup` 驗證失敗，直接回傳 `defaultState()`，不保留原始資料也不提示（`js/store.js:214-223`）。
   - 下一個寫入動作就會覆蓋掉原本的 localStorage 內容，等於無聲丟失資料（`js/app.js:36-42`、`js/store.js:225-227`）。是否接受（例如認為版本不合就重置）需要確認；目前沒有任何舊版遷移邏輯（`STATE_VERSION` 固定 1，`js/store.js:6,49`）。

7. **版本號全部硬寫，需要人工同步**
   - `APP_VERSION = '1.0.0'` 寫死在 `js/app.js:7`（顯示於 `js/app.js:487`）；service worker 快取版本 `CACHE = 'kafei-v1'` 寫死在 `sw.js:3`；README 要求每次改前端檔案就手動加一（`README.md:105-109`）。
   - 兩者沒有連動、也沒有自動檢查；若忘記 bump `CACHE`，使用者會先拿到舊快取、要等下次開啟才會換新（stale-while-revalidate 行為，`sw.js:46-59`）。此外目前 fetch 快取策略會把任何同源 GET 成功回應都寫回快取（`sw.js:50-55`）。

8. **匯率自動抓取失敗後，同一工作階段不會再重試**
   - `runRateJobs` 在嘗試前就把 key 放進 `pendingRateAttempts`（`js/app.js:106-107`），失敗時不移除（catch 僅留白，`js/app.js:118-120`），註解說這是刻意的「每次開啟只自動嘗試一次」（`js/app.js:96`）。只有重新載入頁面或匯入備份時才會清空（`js/app.js:13,511`）。網路恢復後使用者必須手動重整才會補抓，這點是否可接受請確認。

### 7.3 無法從程式碼確認

9. **Service worker 在實際部署環境的行為**：`sw.js` 以相對路徑 precache `'./'` 等資產（`sw.js:5-19`），但 GitHub Pages 專案頁子路徑、查詢字串網址、或跨版本更新時的實際快取命中情況，無法只讀程式碼確認。
10. **currency-api 目前可用性與回應格式**：程式假設 `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@<date>/v1/currencies/<外幣>.json` 與 pages.dev 備援仍存在，且回應為 `{ date, <外幣>: { hkd } }`（`js/rates.js:1-3,18-41`）；外部服務現況與 CORS 無法從 repo 確認。
11. **瀏覽器儲存與 PWA 行為**：README 所稱 iPhone 主畫面 App 與 Safari 分頁 `localStorage` 分開（`README.md:54`）、`localStorage` 實際容量上限、`alert`/`confirm` 在 standalone PWA 的呈現方式，皆為平台行為，程式碼無法確認。
12. **`styles.css` 的完整視覺行為**：本次只核對變數與基本版面區段，其餘 600 餘行樣式未逐行分析，不同裝置的實際呈現不確定。

---

## 附錄：死碼與效能備註

- **未被使用的匯出／import**：
  - `billing.statementsFromMonths`（`js/billing.js:42-51`）只出現在測試（`tests/billing.test.js:86-91`），`app.js` 沒有呼叫。
  - `dates.formatMD`、`dates.formatYMD`（`js/dates.js:102-110`）只被測試使用。
  - `money.currencyName`（`js/money.js:24-26`）在 `js/app.js:3` 被 import 但 `app.js` 內沒有使用；UI 改用 `CURRENCIES[].name`（`js/app.js:586-588`）。
  - `billing.statementKey`（`js/billing.js:38-40`）在 app 與測試都未被使用（`app.js` 直接手寫 `${tpl.id}|${date}`，`js/app.js:1224`、`js/billing.js:105`）。
- **效能**：`renderBills` 每次重畫都從最早月份逐月迴圈到當月（上限 1200 個月，`js/app.js:215-226`、`js/billing.js:46`），每月呼叫 `buildStatementItems` 又線性掃過全部交易與範本（`js/billing.js:96-142`），為「月數 ×（交易數 + 範本數）」；資料量長期累積後每次任何操作觸發 `render()` 都會重算全部歷史。
