# 回饋

本檔記載任務中發現之自有套件、全域技能、全域設定之調整與抽提提案;只增不改,處置結果另記一列(寫明承接哪一列),供主控核實、盤點與整合.欄位:日期、類別(自有套件/全域技能/全域設定)、對象、內容(以 `#N` 起首)、依據.

| 日期 | 類別 | 對象 | 內容 | 依據 |
|---|---|---|---|---|
| 2026-12-23 | 自有套件 | wsemi `fsCopyFile` | #1 `fsIsFile` 可給 `followLink: true` 收指向檔案之連結,而 `fsCopyFile` 之來源一律不收連結、亦無對應選項;以前者判定可用後再複製,仍會失敗,使用端須自行 `fs.realpathSync`.建議 `fsCopyFile` 增同名選項(預設維持不收),或於 JSDoc 寫明與 `fsIsFile` 之 `followLink` 併用時之作法 | `src/WDataMseed.mjs` 之 `fsCopyFile` 站;`test/api-WDataMseedDiag.test.mjs` 連結各案 |
| 2026-12-23 | 自有套件 | wsemi(讀檔為位元組) | #2 wsemi 有 `fsReadText`、`fsWriteBufferAtomic`,而沒有讀檔為 Buffer 之函數.本套件核對文字頻道之位元組數時須讀原位元組,自寫 4 行之 `readBytes`(回 `{ success }` 或 `{ error }`,交 `chkFsResult`).主控之共用函數候選表已列 `fsReadBuffer`(未裁定),本套件可計為一處使用端;收錄後改用之並刪 `readBytes` | `src/WDataMseed.mjs` `readBytes`;wsemi 1.9.124 `src/` 內 `fsRead*` 只有 `fsReadJson`、`fsReadText` |
| 2026-12-29 | 自有套件 | wsemi `fsReadText` | #3 `fsReadText` 失敗時之結果物件只有固定詞彙之 `error`(`operation failed (code ENOENT)`),沒有不可列舉之 `cause`;同類之 `fsCreateFolder`、`fsCopyFile`、`fsDeleteFolder` 有.使用端依〈診斷輸出與遮罩〉把原錯誤交給 `logDetail`／`funLog` 時,讀檔失敗這一處拿不到原錯誤與路徑.建議 `fsReadText`、`fsReadJson` 亦附 `cause`,與同類一致 | wsemi 1.9.129:`fsReadText('<不存在之檔>')` 之結果只有 `error` 鍵、`cause` 為 `undefined`;本套件改以 `readBytes` 直接讀取(R-ROWS W9) |
| 2026-12-29 | 自有套件 | wsemi(讀檔為位元組) | #4 承接 #2:本套件之 `readBytes` 改為「先看檔案大小,逾 Node 單一字串之長度上限(`2^29 - 24`)即以固定訊息拒絕,再讀一次為 Buffer」.`fsReadBuffer` 收錄時建議附位元組數上限之選項,`fsReadText` 對逾上限之檔亦宜有可辨識之固定錯誤碼,使用端才能指引改法 | `src/WDataMseed.mjs` `readBytes`、`SIZE_TEXT_MAX`;`test/api-WDataMseedDiag.test.mjs` › `read, too large` |
| 2026-12-31 | 自有套件 | w-package-tools `modifyReadme` | #5 README 之 API 表名稱欄只能是函數名:靜態屬性(如 `WDataMseed.ensureBins`)只列為 `ensureBins`,讀者會以為可具名匯入.JSDoc 之 `@memberOf`、`@name` 皆不影響名稱欄,〈自有套件README格式〉亦無此情形之寫法.建議以一個標籤(如 `@name WDataMseed.ensureBins`)指定名稱欄.現行作法:於說明欄第一句寫明以 `WDataMseed.ensureBins` 取用 | w-package-tools `readmeApi.mjs` 之名稱欄取自函數宣告;`src/ensureBins.mjs` JSDoc 首行 |
