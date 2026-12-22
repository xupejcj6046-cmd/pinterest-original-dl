# Pinterest 原圖下載

**在 Pinterest 按愛心或「儲存」時，順便把那張 pin 的原畫質圖存到電腦，並記下它的原出處。**

Chrome 擴充（Manifest V3），不上架商店，用「載入未封裝項目」安裝。免費、沒有廣告、不上傳任何資料（每天會自動問 GitHub 一次有沒有新版，可以關）。

*A Chrome (MV3) extension that saves the original-resolution image of a Pinterest pin when you press its heart or Save button, and records where the pin came from. Not affiliated with or endorsed by Pinterest. UI is in Traditional Chinese.*

## 功能

- **按愛心或儲存就存原圖**：只認你自己按的愛心和儲存鈕（取消愛心、取消儲存不會下載）。縮圖網址換成 `originals`，先用 HEAD 問原圖在不在，沒有原圖就退回 736x、564x。
- **有新版會說**：每天最多一次問 GitHub 這個倉庫有沒有新的 Release，有就在工具列圖示加紅色「新」，小視窗附下載頁；不會自動下載或安裝，小視窗可以關掉。
- **多張圖的 pin 一次存全部張**：檔名 `pinterest_<pin編號>_<第幾張>_<原檔名>`；某張沒存到，下次再按只補缺的。
- **影片 pin 只存封面**（影片本體不在允許的網域，不存）。
- **記原出處**：pin 上有「前往網站」連結就記下來（例如 pixiv、X）。
- **工具列小視窗**：開關、總張數、最近 10 筆縮圖（點了開那個 pin）、清除紀錄。
- **匯出原出處清單**：存成 `原出處清單.html`（縮圖畫廊，多張的可切換，每張有 SauceNAO／ascii2d／Google Lens 的「找原圖」連結）和 `原出處清單.csv`（Excel 用，一張圖一列）。每次匯出覆蓋同一個檔。

## 安裝

1. 下載這個倉庫（Code → Download ZIP 解壓縮，或 `git clone`）。
2. Chrome 網址列輸入 `chrome://extensions`，右上角打開「開發人員模式」。
3. 按「載入未封裝項目」，選這個資料夾本身（有 `manifest.json` 的那一層）。
4. （建議）按工具列拼圖圖示，把它釘選出來。
5. 已經開著的 Pinterest 分頁要重新整理一次，擴充才會接上。

更新：`chrome://extensions` 在這張卡片按「重新載入」，Pinterest 分頁再重新整理。

## 怎麼用

照平常一樣按 pin 的愛心或「儲存」。右下角會跳小提示：

| 提示 | 意思 |
|---|---|
| 已存原圖 | 成功 |
| 已存 736x（沒有原圖） | 那張沒有原圖，存了次大的 |
| 影片沒存，只存封面原圖 | 影片 pin 只存封面 |
| 已存 3 張原圖 | 多張圖的 pin，一張一張下載，要等幾秒 |
| 只找到 1 張 | 格子裡只看得到第 1 張；點進那個 pin 的頁面再按一次，會補存其他張 |
| 已經存過 | 不會重複下載 |
| 沒存到：… | 後面寫原因 |

圖存在 **Chrome 下載資料夾底下的 `Pinterest備份\`**。要換位置，請改 Chrome 的下載位置（設定 → 下載）。

## 它會碰到什麼（隱私）

- 只在 `pinterest.com`（含 `jp.`、`tw.` 等子網域）頁面上看你按了什麼；擴充自己發出的請求只有 `i.pinimg.com`（確認原圖在不在、下載圖），和下一點的 GitHub 查新版。
- 不讀 cookie、不呼叫 Pinterest API、不上傳任何東西。原出處只從當下頁面上已有的資料和連結拿。
- 會連 GitHub 查新版：每天最多一次問 `api.github.com` 這個倉庫最新的 Release 版本號，不帶 cookie、不送任何紀錄或設定（GitHub 會看到一般連線都有的 IP 位址）。小視窗「每天查一次有沒有新版」取消勾選就不會再連。
- 一次按只處理一個 pin（多張的存那個 pin 的全部張，一張一張慢慢下載、中間隔 0.5～1 秒），不會自己捲頁、點輪播或掃整個看板。
- 「找原圖」連結只有你點了才會開；擴充不會自己去搜。你點了之後，瀏覽器會連到 SauceNAO／ascii2d／Google Lens，網址裡帶那張圖的 `i.pinimg.com` 網址。
- 權限：`downloads`（存檔）、`storage`（記存過哪些）、`pinterest.com` 和 `i.pinimg.com` 的網站權限，以及查新版用的 `api.github.com`。

## 已知問題與限制

> 內容來自 [決策紀錄.md](./決策紀錄.md) 和測試結果。

- 沒有原圖的 pin 只能存 736x 或 564x。
- 圖小通常是上傳者本來就傳了壓縮過的圖；要更高畫質只能回原出處找。大部分 pin 沒附原出處（作者的樣本 7 個只有 1 個有），要靠以圖搜圖。
- 多張圖的 pin 在格子裡可能只找到第 1 張，要點進 pin 頁再按一次補齊。
- 影片 pin 只存封面。
- 只能存在 Chrome 下載資料夾底下的子資料夾，不能直接指定別的磁碟或路徑。
- Pinterest 改版換了按鈕時，擴充可能突然沒反應。
- 自動測試用的是假的 Pinterest 頁面；真站只有作者手動試過。
- 沒驗證：CSV 裡檔名的 `HYPERLINK` 連結只確認格式對，沒在真的 Excel 點過；「找原圖」只確認網址組得對，沒驗證各搜尋網站的結果頁。
- 匯出的 HTML 要靠同資料夾的圖顯示縮圖；圖被移走或改名時，會改顯示 Pinterest 網路上的那張。擴充不能列資料夾，所以「舊下載（沒有紀錄）」區是從 Chrome 下載紀錄找的，清過下載紀錄就列不出來。

## 開發與測試

```
npm install        # 只裝 playwright-core
npm run test:unit  # 純函式測試（不連網路）：70 項＋查新版 17 項
npm run test:e2e   # 無頭 Chrome 載入擴充，Pinterest、i.pinimg.com 和 api.github.com 指到本機假伺服器：84 項
```

`test:e2e` 需要本機裝了 Chrome；下載存到暫存資料夾，不會碰你真實的下載資料夾。

## 贊助

覺得好用的話，可以到 [Ko-fi 請我喝杯咖啡](https://ko-fi.com/azucatcom)。不贊助也能使用全部功能。

## 免責與授權

- 這是個人工具，與 Pinterest 無關，也未獲其認可。「Pinterest」是 Pinterest, Inc. 的商標。
- 圖片的著作權屬於原作者。請只用在個人備份和找出處，並自行遵守 Pinterest 的服務條款和各地法律。
- 授權：[MIT](./LICENSE)。
