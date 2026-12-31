# 規則帳本

本檔為套件設計與開發階段之規則帳本(藍圖),為要求程式碼須長成什麼樣,或由規格產出之測試(項目/說明/流程)有哪些,包含軸、單一擁有者、已知限制、破壞性變更紀錄,以及對應是哪些測試檔案或指令等,由agent自行編列、擴充與維護.當前已做到哪些記於`sgud/state/state.md`.過長時依類型拆為`rulebook_<類型>.md`,本檔只留索引.

## 索引

- R-BIN 外部執行檔(mseed2ascii.exe 與兩個 dll 之檔案組)之存放、下載、校驗與離線:本檔下節.
- R-RUN 轉檔子行程之工作路徑、執行檔訊息之判讀、略過與覆蓋之察覺:本檔下下節.
- R-LIST-LEVEL 輸出夾列舉層數(wsemi 列舉函數須以設定物件明寫層數意圖):R-RUN 之後.
- R-DIAG 診斷輸出(`src/` 不直接用主控台):R-LIST-LEVEL 之後.
- R-OPT 選項讀取(`fdOutPre` 嚴格讀取):R-DIAG 之後.
- R-ROWS 輸出檔資料之還原(數字頻道之非數字列不得變成 0,文字頻道如實回傳原文,資料量核對 `sample_count`):本檔末節.

## R-BIN 外部執行檔 mseed2ascii 之存放、下載、校驗與離線(2026-10-29 立;bin-mseed;D 類、檔案組;制式規格正本:主控 dspec 之〈外部執行檔之存放下載校驗與離線〉,本節只摘要本套件之落實,規則不得與正本偏離)

### R-BIN-00 單一擁有者

- 取得執行檔路徑只有一個入口:`src/ensureBins.mjs`(轉呼叫 wsemi `fsEnsureBins`,`pkgRoot` 由 `import.meta.url` 推得為 `src/` 或打包後 `dist/` 之上一層,不依賴工作目錄)。**本套件不得自寫下載、快取、校驗、鏡像**(規格 E2)。唯一使用處為 `src/WDataMseed.mjs` 之主函數(每次呼叫;取不到則在建輸出夾之前整個 reject)。
- 清單 `bin/manifest.json`(`mode:"pinned"`、`repo:"yuda-lyu/w-data-mseed"`、`commit` 為含 `bin/mseed2ascii/` 之提交 `b296900a3b8ceccfbecec747955a28484299120f`、頂層 `bundles` 一組 `mseed2ascii`)由 `toolg/genBinManifest.mjs --commit <提交>` 依實檔產生,**不手寫**;`bin/` 內有未列入清單之檔時該工具拒絕產生。
- 組內三檔:`mseed2ascii.exe`(2.6)、`cygwin1.dll`、`cygz.dll`;exe 須與兩 dll 相鄰(單獨複製 exe 啟動為 0xC0000135),故為檔案組(規格 M6)。主函數取 `r.bundles.mseed2ascii.files['mseed2ascii.exe']` 啟動(即快取內組資料夾之 exe)。

### R-BIN-01 規則

| 編號 | 規則 | 規格 | 落點 |
|---|---|---|---|
| B1 | 執行檔與 dll 不入 npm 包,只有 `bin/manifest.json` 入包;舊路徑資料夾 `mseed2ascii-2.6/` 整個不入包 | S1 | `.npmignore`:`/bin/*`、`!/bin/manifest.json`、`/bin-cache/`、`/test/_tmp/`、`/mseed2ascii-2.6/` |
| B2 | 執行檔放自家 repo 之 `bin/mseed2ascii/`(入 git;`bin/** binary`);D 類舊路徑 `mseed2ascii-2.6/` 內之三檔已移除(舊版隨 npm 包發布,不自 GitHub 取);該資料夾之原始碼、`LICENSE`(GPL-3)、`doc/`、`說明.md` 留在 repo 供提供原始碼 | S2、F12 | `bin/mseed2ascii/`、`.gitattributes`、`mseed2ascii-2.6/` |
| B3 | 快取 `bin-cache/` 不入 git 與 npm 包 | S5 | `.gitignore`、`.npmignore` |
| B4 | 首次使用才取得,不在 `postinstall` | D1 | 主函數;`package.json` 無 install 類 script |
| B5 | 快取為內容定址之組資料夾 `<快取>/<組識別>/{exe,dll×2}`(`W_BIN_CACHE` 時 `<W_BIN_CACHE>/w-data-mseed/<組識別>/`),組識別為組內 `(path, sha256)` 排序後之雜湊(sha256sum 格式);各檔逐一校驗後整組原子發布,一檔不符整組重取;命中亦校驗;`W_BIN_CACHE`、`W_BIN_MIRROR`、`W_BIN_OFFLINE` 由 wsemi 統一讀取;`ensureBins()` 不轉傳 `floatingManifestUrl` | D3、D4、M6、O1~O3 | `src/ensureBins.mjs` |
| B6 | 匯出 `ensureBins()`:`WDataMseed.ensureBins`(靜態屬性;主檔 default 匯出,**不加具名匯出**,UMD 形態不變)。README 之 API 表由發布流程依 JSDoc 產生,名稱欄只能是函數名 `ensureBins`,故於其 JSDoc 第一行寫明以 `WDataMseed.ensureBins` 取用。README 只列 `names`、`cacheDir`、`mirror`、`offline`、`onProgress` 五個選項,不以「…」帶過 | D1、E2③ | `src/WDataMseed.mjs` 末段;`src/ensureBins.mjs` JSDoc;`api-readmeExamples` › `README gives the arguments of both kinds of calls…` |
| B7 | 取不到執行檔之錯誤:主函數 reject 字串 `[<code>] <訊息>`(沿用本函數以字串 reject 之契約),`ensureBins()` 自身 reject 帶 `code` 之 `Error`;不再是字串 `can not find folder for mseed2ascii`。該字串直接取錯誤物件之 `rejectText`(wsemi `fsEnsureBins` 於失敗時附上),**不得自行由 `message` 或 `missing` 組字串**;離線缺檔(`E_OFFLINE_MISSING`)時只含組名 `mseed2ascii` 與固定說明(離線準備請呼叫 `ensureBins()` 並讀 `err.missing[]` 取得放置位置),不帶 sha256、路徑、網址、大小(V20) | E3、V20 | 主函數;`api-WDataMseed` › 離線案 |
| B8 | 離線(`W_BIN_OFFLINE=1`)缺組內任一檔:`E_OFFLINE_MISSING`,`err.missing[0]` 列全組各檔(path、sha256、大小、`cachePath`、`mirrorPath`、`url`)與應放之組資料夾(`cachePath`、有鏡像時 `mirrorPath`);訊息只含組名與準備方法,不含 sha256、大小與路徑(V20,wsemi 1.9.64 起,2026-11-18) | O3、O5、M6 | wsemi;`api-ensureBins` › T6、T5(竄改鏡像之離線案) |
| B9 | 輸出夾(`opt.fdOutPre` 前綴之臨時夾)建於 `os.tmpdir()`(R-RUN R6),不在執行檔所在夾,亦不在呼叫端工作路徑;執行檔所在之快取夾不得新增任何檔。`fdOutPre` 無效者於取得執行檔之前即 reject(R-OPT O1、O3) | §9 交換檔 | 主函數;`api-WDataMseed` 首案、R6 各案;`api-WDataMseedDiag` › 選項拒絕各案 |
| B10 | 隨 GitHub 散布之第三方檔(`cygwin1.dll`、`cygz.dll`)其授權全文留在 repo `licenses/`(入 npm 包,作法同 w-mousekey);`licenses/README.md` 每個組內檔一列,載明檔內實際版本與文本來源;組內檔更新時須同步更新(測試自檔案內讀版本比對) | 第三方授權 | `licenses/`;`unit-binManifest` › `should keep the full license texts…` |

### R-BIN-02 更新流程(規格 U1,兩步提交)

1. 重編 mseed2ascii(步驟見 `mseed2ascii-2.6/說明.md`),產物(三檔)複製到 `bin/mseed2ascii/`。
2. **提交並推 GitHub**(得提交雜湊;執行檔之提交在前),再 `node toolg/genBinManifest.mjs --commit <該提交>` 產生清單(工具會拒絕 `bin/` 與該提交不一致者,及未列入任何組之檔),清單於下一個提交。
3. 跑 `unit-binManifest`(清單與實檔一致,且釘選提交內之位元組與工作樹相同),發布新版。

### R-BIN-03 對應測試(規格 §8)

| 規格 | 測試檔 › 案例 |
|---|---|
| T1 打包清單無執行檔、dll、舊路徑 | `unit-binManifest` › `should not pack external executables, dlls or the old folder…`(先在 `bin-cache/`、`test/_tmp/`、`mseed2ascii-2.6/` 放誘餌;`npm pack --dry-run --json`:無 exe/dll/msi/zip/7z/分割、`bin/` 下只有 `manifest.json`、`src/ensureBins.mjs` 在包內) |
| T2 `bin/` 實檔與清單一致;無漏列;提交內位元組＝工作樹 | `unit-binManifest` › `should match the real files in bin/ and list every file there`、`should have the bytes of bin/mseed2ascii/ in the pinned commit equal to the working tree` |
| M1/M2/M6 清單形狀、組識別 | `unit-binManifest` › `should pass the schema check…`、`should be a pinned manifest…`、`should derive the bundle id…` |
| 舊路徑三檔已移除、原始碼與 GPL-3 授權文留存 | `unit-binManifest` › `should drop the executables from the old path…` |
| T3 首次整組下載→校驗→快取;第二次不連網;併發共用 | `api-ensureBins` › `T3`(2 案) |
| T4 組內任一檔雜湊/大小不符→整組拒用、不留檔 | `api-ensureBins` › `T4`(3 檔 × 同大小異內容/截短/加長) |
| T5 鏡像(本地資料夾)整組取得;組內一檔被竄改→拒用(連網補自 GitHub、離線 `E_OFFLINE_MISSING`) | `api-ensureBins` › `T5`(2 案) |
| T6 離線缺檔之錯誤格式(`err.missing[]` 列全組;缺一檔亦列全組;鏡像路徑;訊息不帶 sha256 與路徑;主函數字串之固定說明;README 之放置位置範例) | `api-ensureBins` › `T6`(3 案)、`api-WDataMseed` › 離線案、`unit-binManifest` › README 案 |
| T7 快取組內一檔被竄改/截短/刪除→整組重取;離線不回傳 | `api-ensureBins` › `T7`(2 案) |
| T8 主幹模式 | 不適用(本套件為釘選模式) |
| 不轉傳 `floatingManifestUrl`、套件根與 cwd 無關、靜態屬性且無具名匯出 | `api-ensureBins` › 後三案 |
| 主函數:不連網(攔截全域 `fetch`)、啟動者為快取組資料夾內之 exe(攔截 `child_process.spawn`)、他處 cwd 載入並轉檔 | `api-WDataMseed` › 首案、離線案、`works when loaded and called from another working directory` |
| 功能測試之執行檔來源 | `test/tools/binEnv.mjs`:把 `bin/mseed2ascii/` 依清單放成本機鏡像(`test/_tmp/<tag>/mirror/w-data-mseed/<組識別>/`),設 `W_BIN_CACHE`、`W_BIN_MIRROR`、`W_BIN_OFFLINE=1`;組識別由測試獨立計算 |
| 執行期斷網守門 | `test/tools/netGuard.mjs`:攔下本行程連往非迴路位址之連線並記錄,各案末斷言為 0 次;`api-WDataMseed`、`api-WDataMseedDiag` 使用,守門有效性見後者 › `control: without the offline switch…` |

### R-BIN-04 已知限制

1. 首次使用需連 GitHub 或有鏡像;無網路且無鏡像者以 `E_OFFLINE_MISSING` 明確失敗(README〈External executable〉有離線部署步驟)。
2. `cygwin1.dll`(Cygwin 3.3.4-2)、`cygz.dll`(zlib 1.2.12)之授權全文在 `licenses/`(B10);`mseed2ascii` 之 GPL-3 文與原始碼在 `mseed2ascii-2.6/`。
3. `mseed2ascii-2.6/src/*.o` 為舊有之建置產物,留在 repo(未動)。
4. (已解決,2026-10-29 bin-mseed2)臨時輸出夾原建在模組載入時之工作路徑,現改建於 `os.tmpdir()`,見 R-RUN R6。

## R-RUN 轉檔子行程之工作路徑(2026-10-29 立;bin-mseed)

| 編號 | 規則 | 落點 / 測試 |
|---|---|---|
| R1 | mseed2ascii 預設把輸出檔寫在工作路徑且無輸出夾參數,故以 wsemi `execProcess(prog, args, { cwd: fdOut })`(spawn 模式,wsemi ≥ 1.9.33)之 `cwd` 指向各次轉換專用之輸出夾;**不得用 `process.chdir`**(全域狀態,併發轉換會互相還原到對方已刪之夾;舊版實測 `chdir ENOENT`) | `src/WDataMseed.mjs`(`execProcess` 呼叫);`api-WDataMseed` › `runs two conversions at the same time…`、首案(`opt.cwd`、`process.cwd()` 不變) |
| R2 | 呼叫端之 `process.cwd()` 於任何情形(成功、失敗、併發)皆不變 | `api-WDataMseed` 之 `afterEach`、`rejects with spawn[ENOENT] and the fixed cwd wording…`(明斷言) |
| R3 | 啟動子行程為 `windowsHide: true`、`shell: false`(`execProcess` 之 spawn 模式內建);`error` 事件之處理由 `execProcess` 負責(須先於存取 stdout/stderr 監聽) | `api-WDataMseed` 首案(`c.opt.windowsHide`)、`rejects with spawn[code]…`(假子行程之 error 事件) |
| R4 | 無輸出檔時 reject 之值為字串:離開碼非 0 為 `code[N]:\n輸出`,無法啟動為 `spawn[錯誤碼]:\noperation failed (code 錯誤碼)`(`execProcess` 之格式;wsemi ≥ 1.9.66 起帶錯誤碼之原生錯誤改為此固定詞彙,**不得**再斷言原生訊息原文;測試須同時斷言錯誤碼與輸出夾保留之末行,並斷言原生訊息不外帶),離開碼為 0 而無輸出檔(如輸入非 miniSEED)為 mseed2ascii 之輸出訊息(`execProcess` resolve 之 stdout+stderr 合併字串);無輸出檔亦無訊息(全為空白;記錄皆無取樣值或取樣率皆為 0)為固定字串 `the converter wrote no output file`,不得以空字串 reject;輸出夾保留供查找,**訊息末行附其絕對路徑**(`output folder kept for inspection: <路徑>`,R6;輸出夾已建立後之 reject 皆經 `rejectKeep`,reject 之值一律為字串。盤點指令:`git grep -nE "rejectKeep\(" -- src`,8 行:定義 1、使用 7)。README〈失敗時之訊息〉須列出全部字串(`api-readmeExamples` 逐一比對) | `api-WDataMseed` › `rejects with the message of mseed2ascii…`、`rejects with spawn[code]…`、`rejects with code[N]…`、`rejects with the output of the child when it exits with code 0…`(皆全文相等斷言) |
| R5 | 輸出夾於子行程啟動前已不存在時,reject 為 `spawn[ENOENT]:\ninvalid cwd: must be an existing folder` 加本庫自附之末行 `output folder kept for inspection: <夾>`(`execProcess` 之固定詞彙,wsemi 1.9.70 起不帶 cwd 路徑〔V20〕;1.9.69 以前為 `cwd is not an existing folder: <夾>`),**不得**指向執行檔(node 原訊息 `spawn <exe> ENOENT`),且 `execProcess` 之部分不含 cwd 路徑;輸出夾存在而絕對路徑逾 258 字元者,Windows 亦回 `ENOENT`,同一格式而第二行為 `invalid cwd: must not be longer than 258 characters on Windows`;兩種字樣皆為 wsemi 所定,README 與 JSDoc 照列,wsemi 改字樣時由 `api-WDataMseedInput` › `README and JSDoc list the rejections for an output folder…` 轉紅;已廢:wsemi 1.9.30 無 `cwd` 選項而有自有 `runExe`(2026-10-30 第 179 項改回 `execProcess`,`runExe` 已刪) | `api-WDataMseed` › `rejects with spawn[ENOENT] and the fixed cwd wording (no cwd path from execProcess) when the output folder is gone…`(測試於 `cp.spawn` 攔截內先刪夾再啟動真子行程) |
| R6 | 臨時輸出夾(`path.resolve(os.tmpdir(), fdOutPre + 時間戳 + '-' + 亂數)`,`os.tmpdir()` 於每次呼叫時取值)建於作業系統暫存夾,呼叫端工作路徑內不出現任何檔;成功且 `readWithData=true` 刪除該夾;失敗保留並於 reject 訊息附其絕對路徑。`fdOutPre` 仍為夾名前綴(預設 `_`;相對值落在 `os.tmpdir()`,絕對值照給);不得再以 `path.resolve()`(工作路徑)為基底。建夾結果須檢查:失敗即 reject `can not create the output folder`(有系統錯誤碼者接 ` (code <碼>)`),不進入複製,**不附**保留夾(夾不存在)。讀輸出檔失敗以 `can not read the output file` 加保留夾 reject,不刪夾;成功後刪夾失敗不影響回傳,只出診斷(R-DIAG) | `src/WDataMseed.mjs` `rejectKeep`、`fdOut`;`api-WDataMseedDiag` › 建夾失敗、讀檔失敗、刪夾失敗各案;`api-WDataMseed` › `works when loaded and called from another working directory…`、`fails from another working directory…`、`creates the output folder in os.tmpdir()…`、`names the absolute path of the kept output folder in every reject…`(測試以 `TEMP`/`TMP` 把 `os.tmpdir()` 導向 `test/_tmp/WDataMseed/` 下專用夾) |
| R7 | **執行檔回報讀取或寫入錯誤者一律 reject** `the converter reported an error, the output files may be incomplete`(加保留夾),`readWithData: false` 亦同;不得因離開碼為 0 或仍有輸出檔而當成成功。代表錯誤者只有:離開碼不為 0(或無法啟動),或訊息中有任一列以下列文字**開頭**(`ERROR_LINES`,2026-12-29 逐一核對 mseed2ascii 2.6 與 libmseed 原始碼之全部訊息):`Error: `(libmseed 錯誤等級之前綴)、`Error reading `、`Error, unrecognized `、`Unrecognized sample type: `、`Cannot open output file: `、`Error adding entry data for `。其餘文字不算錯誤:`Wrote <N> samples for <SID>` 為正常列;其他非空白列(`Truncated record at …`、`…Warning: …`、`…Reported sample rate different…` 及不認得者)只出診斷 `warn` 一次,照常回傳。`Error: ` 不再細分例外:`Unknown blockette length` 於 blockette 1000 之後者無害,於其前者使取樣值全錯(encoding 未讀到而以預設解碼),兩者訊息相同。**換執行檔版本時須重查** | `src/WDataMseed.mjs` `ERROR_LINES`、`sortLines`(定義 1、使用 1);盤點指令:`git grep -nE "sortLines\(" -- src`(2 行);`api-WDataMseedInput` › `rejects when the converter reports an error…`(真執行檔 7 種輸入)、`rejects when an output file can not be written…`;`api-WDataMseedDiag` › `treats this line of the converter as an error…` 6 案、`…as a warning…` 7 案 |
| R8 | 執行檔以 128 位元組步進尋找記錄,略過者不作聲。本套件於轉檔後以同一方式走訪輸入副本(`findSkipped`),內容不是填補而被略過者出診斷 `skip` 一次,**照常回傳**。不算略過:補零、空白、空白記錄、SEED 控制標頭(至下一筆記錄止)。控制標頭之判定(`isControlHeader`):執行檔之函式庫不辨識控制標頭,一律不作聲略過;序號欄 6 位元組與類型後之 1 位元組,採其對資料記錄標頭所容許之範圍(`MS_ISVALIDHEADER`:數字、空白、NUL;空白、NUL),另加接續前一筆之 `*`。序號欄含空白或 NUL 者幾無特徵(大部分為零之取樣值即可湊成),而判為控制標頭後至下一筆記錄止皆不計,故另須其後為 3 位數字之欄位類型(接續者為 3 個可見字元),否則仍通報。不判定:標頭未載長度(無 blockette 1000)之記錄以後、舊式封裝檔。檔尾不完整之記錄由執行檔自行回報(R7),不足 128 位元組之殘餘由此計入,兩者不重複。走訪失敗只出診斷 `scan`。判定方式須與執行檔相同,以 `-vvv` 列出之略過位置作差分測試;不以 `-v` 類旗標執行正式轉檔(`-v` 會使 `Truncated record` 等訊息消失) | `src/WDataMseed.mjs` `findSkipped`、`getRecordLength`、`isControlHeader`;`api-WDataMseedInput` › `converts without any diagnostic…` 17 案(其中控制標頭之各種寫法 10 案)、`resolves and gives one diagnostic when the converter skipped…` 30 案(其中似控制標頭之雜訊 14 案)、`finds the records as the converter does…` 14 案(時分秒、年日、位元組序、記錄長度、blockette 位置之邊界,封裝檔字樣只認檔首)、`gives no diagnostic … (no blockette 1000…)` 2 案、`…for a packed file…`、`closes the input copy…`、`agrees with the skipped positions listed by the converter itself…` |
| R9 | 執行檔所稱已寫出之檔數(`Wrote` 列數)多於輸出夾內之檔數者,即有同名而被覆蓋者,出診斷 `overwrite` 並 reject:有只差大小寫之頻道**寫入同一檔**者(Windows 檔名不分大小寫,留下之檔名與內容可能分屬二頻道)為 `some channels differ only in letter case and their output files overwrote each other`,否則(同一頻道有起始時刻相同之數段,留下者未必是較長之一段)為 `some parts of a channel start at the same time and their output files overwrote each other`(主控裁定 2026-12-29:結果確定缺少資料,依原則 3 收嚴)。只差大小寫而起始時刻不同者各有一檔,不得因 SID 清單中有此二者即判為大小寫。判定(`isCaseOverwritten`)為下列任一:①相異之 SID 多於檔數;②有檔之檔名與其標頭之 SID(須為執行檔稱已寫出者)只差大小寫(覆寫既有檔時檔名為最先寫入者、內容為最後寫入者)。兩種成因並存者擇一:①或②成立即回大小寫;皆不成立者(同一檔之最先與最後寫入為同一頻道,中間另有只差大小寫者)回起始時刻相同,所回者必確有其事。檔首讀不到者、所載之 SID 非執行檔稱已寫出者不計入②。標頭之 SID 以 UTF-8 解讀(同執行檔之訊息與 `heads.SID`);代碼含不成 UTF-8 之位元組者,於檔名為 U+F080～U+F0FF、於 SID 為 U+FFFD,比對時視為相同 | `src/WDataMseed.mjs` 主函數、`isCaseOverwritten`、`readSID`;`api-WDataMseedInput` › `…when an output file overwrote another one…` 8 案、`names a cause which did happen…` 14 案、`names the cause also for a station code with…` 4 案、`closes the output files after looking for the cause…`;`api-WDataMseedDiag` › `names the same start time when…`;`control: channels which differ in more than letter case…` |
| R10 | `fp` 與輸出夾之位置於呼叫當下(第一個 `await` 之前)即轉為絕對路徑,其後只用該值:等待期間呼叫端可能 `process.chdir` | `src/WDataMseed.mjs` `fpAbs`、`fdOut`;盤點指令:`git grep -nE "fsIsFile\(\|realpathSync\(\|fpAbs" -- src/WDataMseed.mjs`(表格內之 `\|` 執行時還原為 `|`;5 行:`fp` 只用於檔案檢查與轉絕對路徑,其後之複製只用 `fpAbs`);`api-WDataMseed` › `uses the input file and the temporary folder which relative paths meant at the call…`(子行程) |

## R-LIST-LEVEL 輸出夾列舉層數(2026-11-26 立;wsemi 1.9.80)

| 編號 | 規則 | 落點 / 測試 |
|---|---|---|
| L1 | wsemi 1.9.80 起,`fsTreeFolder`、`fsTreeFolderWithHash`、`fsGetFilesInFolder`、`fsGetFilesWithHashInFolder`、`fsGetFoldersInFolder`(及各 `*Core`)之第 2 參數為設定物件 `opt = {}`:`opt.levelLimit` 為有效正整數才限層,**未給即窮舉全部層級**(舊版第 2 參數為層數、預設 1 層);第 2 參數給了而非物件(舊寫法之數字)拋 `invalid opt: must be an object`,第 3 個引數有給拋 `invalid arguments: must be fd and opt only`。本套件呼叫這類函數時,第 2 參數一律為物件且明寫層數意圖:要第 1 層者寫 `{ levelLimit: 1 }`;本意窮舉者可省略但須在呼叫處註明為刻意窮舉;不寫舊式數字,不依賴省略即第 1 層 | 盤點指令:`git grep -nE "\b(fsTreeFolder\|fsTreeFolderWithHash\|fsGetFilesInFolder\|fsGetFilesWithHashInFolder\|fsGetFoldersInFolder)(Core)?\s*\(" -- . ':!dist' ':!docs'` |
| L2 | 轉檔後僅列舉輸出夾(`fdOut`)第 1 層:`fsTreeFolder(fdOut, { levelLimit: 1 })`(`src/WDataMseed.mjs`,1 站,已套)。mseed2ascii 只於工作路徑平放輸出,輸出夾下之子夾內之檔不得被當成輸出檔回傳;第 1 層之輸出檔全數回傳。**該呼叫包在 `try/catch` 內**:列舉拋錯(如舊式數字之 `invalid opt`)時 reject 仍為無輸出檔之字串(內容為執行檔之輸出,可能是成功訊息),列舉之錯誤只見於診斷(`step: 'list'`,R-DIAG),故層數寫法須由測試守住 | `src/WDataMseed.mjs`(`fsTreeFolder` 呼叫處);`api-WDataMseedLevel` › `lists only the first level of the output folder…`(真 exe 轉檔,於輸出夾首次被列舉時注入 `sub/n1.csv`、`sub/deeper/n2.csv`,斷言回傳不含 `n1.csv`、`n2.csv`、`deeper`,第 1 層輸出檔與未注入之對照轉檔相同,且 `fs.readdirSync` 只讀輸出夾本身、不讀其子夾;僅 Windows) |

判準:盤點指令之每一處第 2 參數皆為物件;`api-WDataMseedLevel` 全綠;植入「改回舊式數字／省略／`levelLimit: 2`／`null`／`0`／空物件」皆須轉紅(變異證據見 `sgud/exp/experience.md`)。站點全集:`src/WDataMseed.mjs` 1 站;根目錄範例 `g.mjs`、README、JSDoc 無此類呼叫。

## R-DIAG 診斷輸出(2026-12-23 立;跨套件規格〈診斷輸出與遮罩〉)

本套件無靜態秘密(不收帳號、密碼、權杖);不得外洩於預設輸出者為**路徑**(輸入檔、輸出夾、執行檔)與**執行檔之輸出原文**(其內含路徑)。

| 編號 | 規則 | 落點 / 測試 |
|---|---|---|
| D1 | `src/` 不直接呼叫 `console`;診斷一律經 wsemi `getDiag` 所得之 `diag('[w-data-mseed] <固定標籤>', { step, ...diag.brief(err) }, () => 細節)`,`safeKeys` 只有 `step`、`line`、`expected`、`actual` | 盤點指令:`git grep -nE "^\s*console\." -- src`(0 站)、`git grep -nE "^\s*diag\(" -- src`(11 站;其中 1 站為輸出檔不能採用者共用,標籤與摘要由 `errData` 帶入) |
| D2 | 預設只輸出固定標籤與摘要(`step`、`errType`、`errCode`、`line`、`expected`、`actual`);細節只在 `opt.logDetail` 恰為 `true` 時輸出,或交 `opt.funLog(label, safe, detail)`(給予時主控台 0 行)。兩鍵無效視為未給,不拒絕 | `api-WDataMseedDiag` › 各失敗階段 × 四種模式 |
| D3 | 站點全集(`step` → 時機 → 結果):`copy` 複製輸入檔失敗 → reject;`input` 複製後副本不存在 → reject;`list` 列舉輸出夾拋錯 → 依無輸出檔 reject;`exec` 執行檔回報錯誤**而仍有輸出檔**(R-RUN R7)→ reject,執行檔之訊息只在細節;`warn` 執行檔之其他訊息 → 照常回傳,細節為該些列;`overwrite` 輸出檔被同名者覆蓋(R-RUN R9)→ reject,摘要為 `expected`(應有檔數)與 `actual`(實有),細節為 `{ SIDs, names }`;`skip` 輸入檔有被略過之部分(R-RUN R8)→ 照常回傳,摘要之 `expected` 為檔案大小、`actual` 為其中未被略過者,細節為 `{ offset, bytes, size }`;`scan` 走訪輸入副本失敗 → 照常回傳;`read` 讀輸出檔失敗 → reject,細節為 Node 原錯誤;過大者(R-ROWS W10)標籤另為 `the output file is too large to read`,摘要之 `expected` 為上限、`actual` 為檔案大小;`parse` 輸出檔內容無法判讀 → reject,分兩種:①數字頻道有非數字之資料列:摘要只有 `line`(該列於檔案中之列號,自 1 起算),細節為 `{ name, line, text }`(`text` 為該列原文,截至 100 字);檔尾缺執行檔所寫之換行者(W8,數字與文字頻道皆同)同此形,`line` 為檔尾之列號,細節另帶 `lineBreak: false`;②資料量與 `sample_count` 不符:摘要只有 `expected`(標頭者;不是非負整數時為 `null`)與 `actual`(實際),細節為 `{ name, sample_count, rows }` 或文字頻道之 `{ name, sample_count, bytes }`(`sample_count` 為原文,截至 100 字);`clean` 成功後刪夾失敗 → 仍 resolve | `src/WDataMseed.mjs`;同上 |
| D4 | reject 字串已帶全部資訊者不另出診斷:執行檔無輸出檔(含回報錯誤者與沒有訊息者)、建夾失敗(字串已含錯誤碼)、選項無效、取不到執行檔 | `api-WDataMseedDiag` › `exec` 無輸出檔案、建夾失敗案(主控台 0 行) |

刻意不套:讀檔前刪除輸入副本之 `fs.unlinkSync(fpIn)` 仍為空 `catch`(失敗時僅 `readWithData: false` 之輸出夾內多留輸入副本;見 state 已知缺口)。

## R-OPT 選項讀取(2026-12-23 立;跨套件規格〈輸入參數之檢測機制〉K3、V4、V5、V7、V11、V19、V20)

| 編號 | 規則 | 落點 / 測試 |
|---|---|---|
| O1 | `opt` 一律經 wsemi `getOptReader` 讀取:只讀自有屬性、每鍵只讀一次,業務鍵先於 `debug`、`funLog`;不得以 `get(opt, …)` 或 `opt.x` 直接讀 | 盤點指令:`git grep -nE "get\(opt\b\|\bopt\.[a-zA-Z]+\b" -- src/WDataMseed.mjs`(表格內之 `\|` 執行時還原為 `|`;7 行:JSDoc 6、固定訊息 1);`api-WDataMseedDiag` › 讀取順序與次數、繼承鍵各案 |
| O2 | `fdOutPre` 決定建夾與其後遞迴刪除之位置,屬 K3 之例外:以 `rd.strictPath` 讀取,給了而非字串、為空字串或含 NUL 即 reject `invalid opt.fdOutPre: …`;`undefined`、`null` 取預設 `'_'`。因有嚴格鍵,`opt` 給了而非一般物件亦 reject `invalid opt: must be a readable object` | 同上 › 選項拒絕各案 |
| O3 | 順序:作業系統檢查 → 選項 → `fp` → 取得執行檔 → 建夾。選項無效時不得取得執行檔(可能下載)、不得建夾 | 同上(空快取加離線環境:須先報選項錯誤,而非 `E_OFFLINE_MISSING`) |
| O4 | `readWithData`、`logDetail`、`funLog`、`debug` 為一般鍵,無效取預設。已移除之 `ver`(從未生效)給了照舊忽略,不拒絕(V7) | 同上 |
| O5 | `fp` 以 `fsIsFile(fp, { followLink: true })` 判定:指向檔案之連結可用(取實際路徑後複製其所指之檔),懸空連結、資料夾、含 NUL 者 reject `fp is not a file`;一般檔案照給原路徑(只轉為絕對路徑,R-RUN R10)複製,不取實際路徑(所在磁碟機可能無法解析) | 同上 › 連結各案、`copies a plain file by the path given…` |
| O6 | `debug` 之警告於每個行程對同一函數與鍵只出現一次,為 wsemi `getOptReader` 之共同行為,本套件不改;README〈選項〉須寫明 | `api-WDataMseedDiag` › `debug=true warns once…` |
| O7 | 主函數不收取得執行檔之選項(`cacheDir`、`mirror`、`offline`),只讀環境變數;這些選項只作用於該次 `ensureBins(opt)`。兩者布置不同:`<cacheDir>/<組識別>/` 與 `<W_BIN_CACHE>/w-data-mseed/<組識別>/`,README〈External executable〉須寫明 | `api-ensureBins` › `cacheDir…` 案 |

## R-ROWS 輸出檔資料之還原(2026-12-23 立)

把執行檔寫出之 GeoCSV 資料區(第 10 列起)如實還原:數字頻道為數字陣列(`records`),文字頻道為原文(`text`);每項 `data` 之形狀恆為 `{ heads, records, text }`。不得以預設值代替讀不懂之列,不得把文字當成數字。W1~W3、W8 只適用於數字頻道。非使用端交給計算函數之輸入,不屬跨套件規格〈輸入參數之檢測機制〉之 N2(主控裁定)。

| 編號 | 規則 | 落點 / 測試 |
|---|---|---|
| W1 | 有效數字(wsemi `isenum`)以 `Number` 轉換,含 `-0` 與次正規值。不用 `cdbl`(非數字得 0)、`isnum`(收 `0x10`、`1e400`) | `src/WDataMseed.mjs` `parseRows`(1 站);盤點指令:`git grep -nE "parseRows\(" -- src`(2 行:定義與使用)、`git grep -nE "import (cdbl\|isnum) " -- src`(0 行;表格內之 `\|` 執行時還原為 `|`);`api-WDataMseedDiag` › `converts numeric rows…` |
| W2 | 執行檔對浮點資料會寫出而非有效數字之形式只有六種,列於 `SPECIAL_ROWS`:`nan`、`-nan` → `NaN`,`inf` → `Infinity`,`-inf` → `-Infinity`,`1.797693135e+308`、`-1.797693135e+308`(接近雙精度最大值者經 `%.10g` 進位)→ 正負 `Number.MAX_VALUE`。其他寫法(`NaN`、`+inf`、`INF`、`1.#QNAN`)執行檔不會寫出,屬 W3。**換執行檔版本或輸出格式時須重查** | 同上 › `restores a row written as…` 六案;真執行檔 encoding 4、5 各一案 |
| W3 | 其餘非數字列(含資料中間之空行)整檔失敗:`can not parse the output file` 加保留夾一行,另出診斷 `parse`(R-DIAG D3)。檔尾之空行不算資料列 | 同上 › `rejects the whole file when a row is not a number…` 各案、`does not count blank lines…` |
| W4 | 文字頻道(標頭 `field_type` 恰為 `ASCII`,即 encoding 0 之記錄)為合法輸入,不使整檔失敗,亦不影響同檔之數字頻道:`records` 為空陣列,`text` 為記錄之原文,內容全是數字者(`12345`)亦同。執行檔於標頭後**原樣寫出全部位元組再加一個換行**,故只去除末位元組,其餘換行、空白、控制字元、NUL 皆保留 | `src/WDataMseed.mjs` `parseText`(1 站);同上 › `gives the text of a text channel…`、`returns the text of a file with only a text record…`(真執行檔 18 案)、`returns numeric and text channels of the same file…`(真執行檔) |
| W5 | `text` 以 UTF-8 解碼。記錄內沒有字元編碼之資訊,非 UTF-8 之位元組無法判定原字元,成為 U+FFFD,不猜其他編碼;需原位元組者用 `readWithData: false` | 同上 › `replaces the bytes of a text record which are not UTF-8…`(真執行檔) |
| W6 | 數字頻道之 `text` 為空字串;`field_type` 為 `FLOAT`、`INTEGER` 以外之不明值(執行檔不會寫出)者照數字頻道處理 | 同上 › `treats an unknown field_type as a numeric channel` |
| W7 | 資料量須等於標頭之 `sample_count`,且後者須為非負整數(只含數字字元),否則整檔失敗(訊息同 W3,診斷見 R-DIAG D3 ②)。數字頻道比**列數**,文字頻道比**位元組數**(不是字元數:`溫度` 為 2 字元 6 位元組,`sample_count` 為 6)。同檔兼有非數字列者先報該列;文字頻道兼缺末尾之換行者先報缺換行(W8),此時去除末位元組後之數量不是實際數量 | `src/WDataMseed.mjs` `chkCount`(定義 1、使用 2);盤點指令:`git grep -nE "chkCount\(" -- src`(3 行);同上 › `rejects the whole file when the number of rows…` 12 案、`…number of bytes…` 7 案、`rejects an output file cut within its header…` |
| W8 | 數字頻道之輸出檔須以換行結尾:執行檔於每列後皆寫換行,檔尾沒有換行即末列未寫完,該列可能少了末幾位數字而仍是數字,由列數看不出;最後一個換行之後只有空白者不算。文字頻道亦須以執行檔所加之換行結尾,否則檔尾被截或標頭不完整。整檔失敗(訊息同 W3,診斷見 R-DIAG D3 ①)。數字頻道之非數字列(W3)與資料量不符(W7)先報;文字頻道則先判本條:①標頭之後有位元組而末位元組不是換行者,缺;②末位元組是換行,而標頭之後之位元組數(含該換行)恰為 `sample_count` 者,該換行屬文字自身,亦缺。②之換行屬於何者由位元組本身分不出來,以標頭宣告之 `sample_count` 為準,故「文字以換行結尾而缺執行檔之換行」與「文字不以換行結尾而 `sample_count` 多 1」內容完全相同,一律回報前者;③標頭之後沒有任何位元組者,`sample_count` 為 0 時缺,否則報資料量不符(實際為 0,數量無誤)。截於文字自身之換行之後者與較短之文字分不出來,報資料量不符 | `src/WDataMseed.mjs` `parseText`(`isEnd`)、`chkEnd`(定義 1、使用 2);盤點指令:`git grep -nE "chkEnd\(" -- src`(3 行);同上 › `…does not end with a line break…` 5 案、`reports a row which is not a number, then the number of rows…`、`…text channel does not end with the line break of the converter…` 9 案、`rejects a text channel cut at any byte of its text` |
| W9 | 每個輸出檔只讀一次(`readBytes`),標頭、列數、位元組數與文字皆由同一份位元組得出;讀取失敗以固定字串 `can not read the output file` reject,原錯誤只在細節 | `src/WDataMseed.mjs` `readBytes`(定義 1、使用 1);盤點指令:`git grep -nE "readBytes\(\|readFileSync" -- src`(表格內之 `\|` 執行時還原為 `|`;4 行:定義 1、使用 1、函數內之讀檔 1、舊註解 1);`api-WDataMseedDiag` › `reads each output file once…`、`read` 各階段案 |
| W10 | 讀取之前先看檔案大小,逾 `SIZE_TEXT_MAX`(536870888 位元組,Node 單一字串之長度上限 `2^29 - 24`)以固定字串 reject 並指引 `readWithData: false`;恰為上限者照讀。以常數寫出而不取 `buffer.constants`:值固定才寫得進 README,且不必改打包之外部模組清單 | 同上 › `read, too large` 階段案、`reads an output file whose size is exactly the limit` |

已知限制(執行檔之行為,非本套件可改;README〈已知限制〉須逐一寫明,`api-WDataMseedInput` › `known limits…` 以真執行檔釘住其中三項):取樣率為 0 或沒有取樣值之記錄不輸出(紀錄頻道常見);同一頻道有起始時刻相同之數段者輸出檔同名而互相覆蓋(R-RUN R9,一律 reject);取樣值區毀損而標頭完好者無法察覺;浮點取樣值只寫出 8 位(32 位元)或 10 位(64 位元)有效數字,執行檔沒有調整精度之選項;1970 年以前且含小數秒者檔名之小數秒為負值,時刻以標頭 `start_time` 為準。
