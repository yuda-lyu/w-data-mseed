# 回饋

本檔記載任務中發現之自有套件、全域技能、全域設定之調整與抽提提案;只增不改,處置結果另記一列(寫明承接哪一列),供主控核實、盤點與整合.欄位:日期、類別(自有套件/全域技能/全域設定)、對象、內容(以 `#N` 起首)、依據.

| 日期 | 類別 | 對象 | 內容 | 依據 |
|---|---|---|---|---|
| 2026-12-23 | 自有套件 | wsemi `fsCopyFile` | #1 `fsIsFile` 可給 `followLink: true` 收指向檔案之連結,而 `fsCopyFile` 之來源一律不收連結、亦無對應選項;以前者判定可用後再複製,仍會失敗,使用端須自行 `fs.realpathSync`.建議 `fsCopyFile` 增同名選項(預設維持不收),或於 JSDoc 寫明與 `fsIsFile` 之 `followLink` 併用時之作法 | `src/WDataMseed.mjs` 之 `fsCopyFile` 站;`test/api-WDataMseedDiag.test.mjs` 連結各案 |
| 2026-12-23 | 自有套件 | wsemi(讀檔為位元組) | #2 wsemi 有 `fsReadText`、`fsWriteBufferAtomic`,而沒有讀檔為 Buffer 之函數.本套件核對文字頻道之位元組數時須讀原位元組,自寫 4 行之 `readBytes`(回 `{ success }` 或 `{ error }`,交 `chkFsResult`).主控之共用函數候選表已列 `fsReadBuffer`(未裁定),本套件可計為一處使用端;收錄後改用之並刪 `readBytes` | `src/WDataMseed.mjs` `readBytes`;wsemi 1.9.124 `src/` 內 `fsRead*` 只有 `fsReadJson`、`fsReadText` |
