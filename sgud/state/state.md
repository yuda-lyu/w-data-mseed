# 狀態(現況)

本檔只記現況(各功能做到哪裡、對應之規則帳本條目與測試檔、已知缺口與待辦、最近一次驗證或發布之版本),不寫過程;過程與教訓見 `sgud/exp/experience.md`,規則細節見 `sgud/rule/rulebook.md`。

- 套件版本:`package.json` 為 1.0.108;發布與版號由維護者與主控決定。
- 最近一次驗證(2026-12-31 fi1952,外審發現之修正,R-RUN R8、R9、R-ROWS W7、W8、R-BIN B6;晚於 1.0.108 之內容,以 `src` 執行):
  - 全套 9 檔 375 案,374 passing、1 pending、0 failing。`eslint`(`src`、`test`)0 問題。
  - 覆蓋之成因、控制標頭、文字頻道缺換行三項,於改前版皆先紅,逐項改回舊寫法皆轉紅。
  - 改動行之機械變異:首輪 121 項,殺死 106、存活 15(14 項等價,1 項為覆寫成因以 latin1 讀標頭之缺口,已改以 UTF-8 解讀並補案);其後改動之兩行另跑 17 項,殺死 11、存活 6 皆等價;自訂 10 項全殺。
- 前一次驗證(2026-12-29,晚於 1.0.107 之內容,含主控裁定之「輸出檔互相覆蓋一律 reject」;以重建之 `dist` 執行):全套 9 檔 322 案,321 passing、1 pending、0 failing。
- 依賴現況:以 `package.json` 為準。所依賴之 wsemi 行為:`fsEnsureBins` 之錯誤附 `rejectText`(R-BIN B7)、`execProcess` 之 `opt.cwd` 與固定詞彙(R-RUN R1、R4、R5)、列舉函數第 2 參數為設定物件(R-LIST-LEVEL)、`getDiag`(R-DIAG)、`getOptReader`(R-OPT)。

## 功能與規則、測試對照

| 功能 | 規則(rulebook) | 測試檔 | 狀態 |
|---|---|---|---|
| `WDataMseed(fp, opt)`:miniSEED 轉 GeoCSV 並解析(僅 Windows) | R-RUN | `WDataMseed.test`(黃金檔 `test/g.json`)、`api-WDataMseed` | 完成 |
| 轉檔子行程以 wsemi `execProcess(..., { cwd })` 指定輸出夾,不改 `process.cwd()`,併發互不干擾;輸出夾於啟動前消失時 reject 指向 cwd | R-RUN R1~R5 | `api-WDataMseed`(含全文相等之失敗訊息案、cwd 不存在案) | 完成 |
| 臨時輸出夾建於 `os.tmpdir()`;失敗保留夾且 reject 訊息附其絕對路徑;建夾失敗、讀輸出檔失敗皆為字串 reject | R-RUN R4、R6 | `api-WDataMseed`(R6 四案)、`api-WDataMseedDiag` | 完成 |
| 執行檔回報錯誤一律 reject;其他訊息、不作聲之略過出診斷;輸出檔互相覆蓋者 reject,所報成因只看實際寫入同一檔之頻道(晚於 1.0.108);控制標頭之判定與執行檔之函式庫相同範圍(晚於 1.0.108);相對路徑於呼叫當下定住 | R-RUN R4、R7~R10 | `api-WDataMseedInput`(真執行檔)、`api-WDataMseedDiag`、`api-WDataMseed`(相對路徑) | 完成(晚於 1.0.107) |
| 輸出檔只讀一次、逾 536870888 位元組者讀前即拒、文字頻道亦驗檔尾(缺換行者先於位元組數回報,晚於 1.0.108) | R-ROWS W8~W10 | `api-WDataMseedDiag` | 完成(晚於 1.0.107) |
| README 與 JSDoc 之範例可直接執行;README 列出全部失敗訊息、診斷、選項與已知限制 | R-RUN R4、R-OPT O6、O7 | `api-readmeExamples` | 完成(晚於 1.0.107) |
| 診斷輸出:主控台預設只印固定標籤與摘要,`opt.logDetail`、`opt.funLog` | R-DIAG | `api-WDataMseedDiag` | 完成(晚於 1.0.104) |
| 輸出檔資料之還原:每項 `data` 為 `{ heads, records, text }`;數字頻道之 NaN、正負無限大如實回傳,其餘非數字列整檔失敗;文字頻道(encoding 0)之原文放 `text`;資料量須等於 `sample_count`(數字頻道為列數,文字頻道為位元組數) | R-ROWS | `api-WDataMseedDiag`、`WDataMseed.test`(黃金檔含 `text`) | 完成(晚於 1.0.104) |
| 選項讀取:`fdOutPre` 無效即拒,`opt` 非一般物件即拒,只讀自有屬性;`fp` 可為指向檔案之連結 | R-OPT | `api-WDataMseedDiag` | 完成(晚於 1.0.104) |
| 第三方檔(`cygwin1.dll` Cygwin 3.3.4-2、`cygz.dll` zlib 1.2.12)授權全文留 repo | R-BIN B10 | `unit-binManifest` › `should keep the full license texts…` | 完成(bin-mseed2,2026-10-29) |
| 轉檔後僅列舉輸出夾第 1 層:wsemi 1.9.80 起第 2 參數為設定物件,改為 `fsTreeFolder(fdOut, { levelLimit: 1 })`,輸出夾下子夾內之檔不回傳(2026-11-26) | R-LIST-LEVEL L1、L2 | `api-WDataMseedLevel`(僅 Windows) | 完成 |
| **外部執行檔組 `mseed2ascii`(exe＋2 dll)之存放/下載/校驗/離線(D 類、檔案組、制式規格)** | **R-BIN** | **`unit-binManifest`(T1、T2、清單形狀;與平台無關)、`api-ensureBins`(T3~T7、環境變數、套件根、靜態屬性;與平台無關)、`api-WDataMseed`(主函數整合;僅 Windows);功能測試之執行檔由 `test/tools/binEnv.mjs` 供** | **完成** |

## 外部執行檔(R-BIN)現況

- `mseed2ascii.exe`(2.6)、`cygwin1.dll`、`cygz.dll` **不隨 npm 包發布**;包內只有 `bin/manifest.json`(pinned,`commit` b296900a3b8ceccfbecec747955a28484299120f,一個檔案組 `mseed2ascii` 三檔共 3926268 位元組)。`mseed2ascii-2.6/` 內三檔已移除,三檔在 `bin/mseed2ascii/`(入 git;`.gitattributes` `bin/** binary`);`mseed2ascii-2.6/` 其餘(原始碼、`LICENSE` GPL-3、`doc/`、`libmseed/`、`說明.md`)留在 repo,`.npmignore` 排除整個資料夾。
- 取得入口 `src/ensureBins.mjs`(wsemi `fsEnsureBins`);主函數每次呼叫經它取得快取內組資料夾之 exe;預設快取 `<套件根>/bin-cache/<組識別>/`,環境變數 `W_BIN_CACHE`、`W_BIN_MIRROR`、`W_BIN_OFFLINE`;`WDataMseed.ensureBins()` 供預先取得(靜態屬性)。離線缺檔(`E_OFFLINE_MISSING`)之訊息不帶 sha256 與路徑,各檔 sha256、大小與組資料夾(`cachePath`/`mirrorPath`)在 `err.missing[]`;主函數 reject 之字串取錯誤物件之 `rejectText`,只列組名與固定說明;README〈External executable〉附讀 `err.missing` 之範例(wsemi 1.9.64 起,2026-11-18)。
- 改 exe 之流程見 R-BIN-02(兩步提交)與 `mseed2ascii-2.6/說明.md`。
- README:〈External executable〉(含所附工具與授權、原始碼位置)與〈Breaking changes: external executable〉兩節,另有〈Breaking changes〉(晚於 1.0.104 與晚於 1.0.107 之變更);授權指向 `licenses/`。
- `licenses/`(入 git 與 npm 包):`Cygwin-CYGWIN_LICENSE.txt`、`Cygwin-LGPL-3.0.txt`、`Cygwin-newlib-COPYING.NEWLIB.txt`(Cygwin 源碼 tag `cygwin-3_3_4-release`)、`zlib-license.txt`(zlib v1.2.12 README 之 Copyright notice)、`README.md`(對照表與來源網址);`mseed2ascii` 之 GPL-3 在 `mseed2ascii-2.6/LICENSE`。
- rollup UMD:`toolg/gDistRollup.mjs` 之 external/globals 已補 `url`、`crypto`、`stream`、`stream/promises`、`os`;`dist/` 未重編(發布時自動產製);已在 `tmp` 建出 UMD 實測:default 為函數、靜態 `ensureBins`、套件根由 `__filename` 推得、轉檔等於黃金檔。
- 真實 GitHub 網址之下載已於 2026-12-29 實跑(沒有快取之狀態下以 `dist` 轉樣本檔成功;測試本身不連外網)。以舊路徑(`mseed2ascii-2.6/mseed2ascii.exe`)查找執行檔者須改用 `ensureBins`。
- `src/ensureBins.mjs` 只把使用端之 `opt` 以 `callerOpt` 交給 wsemi `fsEnsureBins`,由 wsemi 一處檢測(非一般物件或不可讀即以 `E_ARG` 拒收,只取自有屬性、每鍵讀一次,不收 `pkgRoot`、`floatingManifestUrl`),本套件不自行解構.測試 `test/unit-ensureBinsOpt.test.mjs`(4 案).

## 已知缺口與待辦

1. 讀檔前刪除輸入副本(`fs.unlinkSync(fpIn)`)失敗時無提示:`readWithData: false` 時輸出夾內會多留輸入副本 `temp.mseed`,回傳不受影響;未改。
2. 輸出夾於子行程啟動前已被他處刪除時,reject 訊息仍附 `output folder kept for inspection: <夾>`(該夾已不存在,字句不實);極罕見之競態,`rejectKeep` 不查夾是否存在,範圍外未改。
3. 執行檔之行為,本套件不處理:取樣率為 0 之記錄(紀錄頻道常見)沒有輸出檔,不會出現在結果中;同一頻道有起始時刻相同之數段者輸出檔同名而互相覆蓋(一律 reject);浮點有效位數與 1970 年以前之檔名(README〈已知限制〉)。
4. 輸入檔中段毀損而被略過者只出 `skip` 診斷,照常回傳部分資料;取樣值區毀損、整筆被零取代者無法察覺。維持不 reject(主控裁定 2026-12-29:檔尾有附加資料之完整檔也會有此診斷,一律拒絕會拒收可用之檔)。
