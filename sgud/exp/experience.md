# 累積經驗

本檔為執行工作時特有之累積經驗,留給後續之嘗試、執行與判斷,由agent自行編列、擴充與維護.過長時抽出舊者為`experience_<年月日>.md`,並於本檔註明何時抽出.

## fi1952(2026-12-31;覆寫之成因、控制標頭、文字頻道缺換行)

- **以「清單中有這種東西」推成因會說錯**:只差大小寫之頻道存在,不代表就是它們互相覆寫(起始時刻不同者各有一檔)。成因須由實際共用同一檔者推得:相異之 SID 多於檔數者必有共用;檔數相同者看檔名與標頭之 SID 是否只差大小寫(Windows 覆寫既有檔時,檔名保留最先寫入者,內容為最後寫入者)。
- **mseed2ascii 之函式庫不辨識 SEED 控制標頭**:對不上資料記錄標頭者一律不作聲往前 128 位元組,原始碼中沒有「控制標頭」之判斷可供沿用;能沿用者只有它對資料記錄標頭所容許之位元組(序號欄可為數字、空白、NUL)。
- **放寬判定時須同時造「最像而不是」之反例**:序號欄放寬為可含空白與 NUL 後,大部分為零之取樣值加一個 `V`、`A`、`S`、`T` 即可湊成,而一判為控制標頭,至下一筆記錄止皆不通報。故另加其後 3 位數字之欄位類型;放寬後之每一種寫法各配一案雜訊。
- **末位元組是換行,不代表那是執行檔加的**:文字自身以換行結尾而檔案缺末位元組時,只看「檔尾有無換行」會當成完整,再由位元組數報錯,把「檔案被截」說成「數量不符」。須與標頭宣告之筆數一併判讀;兩種成因產生完全相同之位元組時(文字以換行結尾而缺一位元組、文字不以換行結尾而宣告多 1),無從分辨,於帳本寫明以何者為準。
- **測試原釘住之期望可能就是錯的**:`the last byte of the file is cut` 一案原斷言報位元組數不符。改行為前先以被改之名搜測試,錯者連同內容完全相同之另一案一併改,否則兩案互相矛盾。
- **頻道代碼不必然是 ASCII**:轉檔程式照收測站等代碼內之任何位元組.同一代碼於三處之樣子不同:執行檔之訊息與輸出檔標頭為原位元組(以 UTF-8 解讀,不成者為 U+FFFD),檔名則把不成 UTF-8 之位元組各換為 U+F080～U+F0FF.以 latin1 讀標頭再與訊息之 SID 相比者,含非 ASCII 字元即對不上.此缺口由變異檢查之存活者(把編碼引數改為未給)查出:先判等價之理由「代碼只含 ASCII」經真執行檔一試即不成立,故寫等價理由時,對輸入之假設也要實跑.

## ms1782(2026-12-29;毀損與特殊輸入、執行檔訊息之判讀)

- **執行檔之離開碼不反映讀寫結果**:`main()` 不看寫檔函數之回傳值,固定回 0;以真執行檔試 30 餘種輸入,離開碼皆為 0。錯誤只見於 stderr:libmseed 之錯誤等級一律帶前綴 `Error: `,其他等級(含 `Truncated record`)不帶;執行檔自己之訊息沒有統一前綴,須逐一列出。
- **同一則錯誤訊息,資料可能完好也可能全錯**:`Unknown blockette length for type 999` 在 blockette 1000 之後者取樣值正確,在其前者 encoding 未讀到,以預設之 Steim1 解碼而全錯,兩者訊息相同、列數皆與 `sample_count` 相符。原打算把這類「只是標頭」之訊息列為例外,實測後作罷。
- **檔尾截斷依剩餘長度有三種結果**:剩餘恰為 2 之次方(128、256)→ `Error: … Record length in Blockette 1000 … != specified length`,且照樣寫出末筆(後段為錯誤值);其他 128 位元組以上 → `Truncated record`;不足 128 位元組 → 不作聲。只測「截去一半」會剛好落在第一種,測不到另外兩種。
- **記錄之間多出之位元組數不是 128 之倍數時,其後全部記錄遺失而不作聲**:尋找記錄每次前進 128 位元組,對不上位置後不會再對上。補零亦同。
- **加 `-v` 會使訊息變少**:`Truncated record`、`Record length in Blockette 1000` 兩則只在特定等級輸出,加 `-v` 後反而消失;`-vvv` 逐筆列出略過之位置(`Skipped 128 bytes of … at byte offset N`),適合當測試之標準答案,不適合用於正式轉檔。
- **測記錄判定之邊界時,在該筆之後接一段雜訊**:只斷言「沒有診斷」者,判定失敗而提早停止走訪時同樣沒有診斷,錯了也是綠燈;接雜訊後須報出其起點與長度,判定錯一點即對不上。同一檔內之自製記錄須各用不同頻道,否則會先因同名覆蓋而多出診斷。
- **需起 node 子行程之案集中放在 `api-WDataMseed`**:變異檢查工具之單一行程模式遇測試檔內有一案起 node 子行程即整檔退回逐行程執行,慢數倍;起執行檔者不在此限。
- **變異存活者判為等價之前,先找能使兩者結果不同之輸入**:`blockette 1000` 位置之界線原以「必為末筆」判為等價,實際上鏈結可指到記錄之外,補一案即轉紅;封裝檔字樣之界線同理(字樣恰在第二次讀入之起點者才分得出來)。等價者則以大量輸入新舊對拍為證,並附數項已知不等價之對照。
- **自製 SEED 控制標頭須恰為 512 位元組**:多 1 位元組即使其後記錄全部對不上,測試失敗之訊息為 `No SEED data detected`,看起來像產品之錯。
- **假子行程之輸出文字須用執行檔真會印出之格式**:原測試以 `ok` 代替,判讀訊息後成為「不認得之訊息」而多出一則診斷。
- **README 範例之實跑**:以暫存之 `node_modules/w-data-mseed/`(轉呼叫本庫 `src/`)代表安裝後之專案,不建目錄連結;範例讀套件所附之 `test/g.mseed`,註解所列之輸出與實際逐字比對。

## ms1499c(2026-12-23;文字頻道、資料量核對)

- **文字記錄之輸出檔可逐位元組還原**:以真 `mseed2ascii.exe` 逐位元組比對 20 餘種內容(換行、CRLF、NUL、Ctrl-Z、全部 256 個位元組值、多位元組字元、Latin-1、Big5、看似標頭者),標頭 9 列之後恆為「原位元組加一個換行」,離開碼皆為 0。原文自己有無結尾換行因此分得清楚:只去掉末位元組即可,不可用 `trim` 或去空行。
- **`sample_count` 對文字頻道是位元組數,不是字元數**:兩者只在純 ASCII 時相同(`溫度 23°C é 😀` 為 20 位元組、12 字元)。核對須以位元組計;已解碼成 UTF-8 之字串遇無效位元組即算不回原位元組數,故另以位元組讀檔。以 latin1 解碼時一個位元組恰為一個字元,可放心分列與計數。
- **取樣率為 0 之記錄,執行檔不寫輸出檔**(`numsamples == 0 || samprate == 0.0` 即返回,離開碼 0、沒有訊息);紀錄頻道常見此設定,測試用之文字記錄須沿用非 0 之取樣率才會有輸出。
- **時刻相接之文字記錄會併成一檔**(每位元組算一個取樣點,故下一筆起始時刻須為前一筆加「位元組數 ÷ 取樣率」),多位元組字元被切在兩筆之間者併後仍正確;起始時刻相同者輸出檔同名,後者覆蓋前者。
- 筆數大於資料區時,執行檔照筆數讀到記錄之外,`sample_count` 與寫出之位元組數仍相符,核對看不出;屬不合法之輸入。
- 探測腳本以案名建資料夾時不要用 Windows 保留名(`nul`):`mkdir` 不報錯而其後起執行檔失敗。

## ms1499b(2026-12-23;資料列還原)

- **執行檔寫出之特殊形式**:以位元樣式逐一造 encoding 4、5 之取樣值,用真 `mseed2ascii.exe` 轉檔查得。NaN 依符號位元為 `nan` 或 `-nan`(signaling 與帶 payload 者亦同),正負無限大為 `inf`、`-inf`,沒有其他寫法。
- **接近雙精度最大值之有限數會被 `%.10g` 進位成 `1.797693135e+308`**,`Number` 得 `Infinity`,`isenum` 判為無效。原本之 `cdbl` 剛好把它壓回最大值;改用 `isenum` 而不另列此形式,會把合法檔整檔拒收。
- **合法 miniSEED 不一定是數字**:encoding 0 之記錄(紀錄頻道)輸出原文,`sample_count` 為位元組數(見 ms1499c)、與列數無關。以「列數須等於 sample_count」或「每列須為數字」判定檔案是否損毀前,須先想到此類。
- `sep` 會丟掉所有空行(含中間者),列號因此對不上原檔;要報列號或判定空行者改用 `split('\n')`。
- **並行測試檔互相干擾**:`unit-binManifest` 驗發布範圍時會在套件根短暫建立 `bin-cache/decoy`,而 `api-WDataMseed` 有一案比對套件根前後之項目;時機重疊即偶發紅(本輪全套遇到 1 次)。以「該案開始後才建立 bin-cache」可確定重現(3/3 紅)。該比對改為不計 `bin-cache`,其他名稱照抓。新測試要比對共用資料夾之內容前,先查有無他檔會在該處暫放檔案。

## ms1499(2026-12-23;診斷輸出、選項讀取、讀檔失敗之 reject 形狀)

- **浮點 miniSEED 之 NaN、Inf 為合法輸出**:`test/g.mseed` 之各筆皆為 encoding 5(FLOAT64)。取首筆把取樣值改為 NaN、正負無限大(encoding 4、5 各一),真 `mseed2ascii.exe` 離開碼 0,輸出檔該列為 `nan`、`inf`、`-inf`。故「非數字列即整檔失敗」會拒收合法檔;口徑已定並實作(R-ROWS)。
- **`fsIsFile` 有 `followLink` 而 `fsCopyFile` 沒有**:後者對來源以 `lstat` 判定,連結一律拒收。故 `fp` 為連結時先 `fs.realpathSync` 再複製;一般檔案照給原路徑。
- **`chkFsResult` 只留固定訊息與 `code`**,原錯誤不在拋出之 `Error` 內;wsemi 之 `fsCreateFolder`、`fsCopyFile`、`fsDeleteFolder` 失敗結果另有不可列舉之 `cause`(原錯誤),`fsReadText` 沒有。診斷之細節優先取 `cause`。
- **細節內之路徑**:`getDiag` 對原錯誤之 `path` 欄位會遮成 `***`,需要使用端據以自行刪夾者(`clean`)須另附 `fdOut`。
- **本機無權建立檔案連結時**(`EPERM`),真連結案會略過;另有一案以替身模擬連結,於任何機器皆執行。目錄連結(junction)不需權限,經它指到之檔案為一般檔案。
- `strBinError` 已刪(下方 2026-11-18 所記為當時作法),改取 wsemi 所附之 `rejectText`;離線缺檔字串由列出三個檔名改為組名。

## wsemi 1.9.80 列舉函數第 2 參數改為 opt(R-LIST-LEVEL,2026-11-26)

- **本函數實際不會產生子夾,層數只能靠注入證明**:mseed2ascii 只平放輸出,第 1 層與窮舉之結果在真實情形相同。`api-WDataMseedLevel` 於輸出夾「首次被 `fs.readdirSync` 讀取」時(wsemi 以 Node 內建 `fs` 物件注入,測試端 `import fs from 'fs'` 為同一物件,暫時換掉 `readdirSync`、`finally`/`after` 還原)於其內建 `sub/n1.csv`、`sub/deeper/n2.csv`,再斷言回傳不含它們、`readdirSync` 沒讀 `sub`;並先做一次不注入之對照轉檔,取得 exe 實際輸出之檔名作預期值,且斷言注入之檔確實存在於磁碟(證明斷言有鑑別力)。回傳會含 `sub` 資料夾項目本身(`fsTreeFolder` 於第 1 層即列出資料夾),測試不釘住該項。
- **`try/catch {}` 吞掉列舉錯誤**:`src/WDataMseed.mjs` 之 `fsTreeFolder` 呼叫包在空 `catch` 內,舊式數字(升 1.9.80 後拋 `invalid opt`)不會直接現形,而是 `rs=[]` → 走「無輸出檔」之 reject,訊息像是 exe 沒輸出;任何轉檔測試都會因此紅,但訊息誤導。層數寫法之任何偏差,以 `api-WDataMseedLevel` 與既有 `api-WDataMseed` 共同守住。
- **修前紅形狀**:升 1.9.80 後尚未改 src 時,省略第 2 參數為窮舉,新測試紅於 `deepStrictEqual`(多出 `deeper`、`n1.csv`、`n2.csv`)。
- **變異驗證**(鏡像根 `tmp/<案名>/mirror`,只複製檔案〔`src/`、`bin/`、`package.json`、`test/tools/`、`test/g.mseed`、新測試〕,不建目錄連結;`pkgRoot` 由 `import.meta.url` 推得為鏡像根,故鏡像須帶 `bin/manifest.json` 與 `bin/mseed2ascii/`):對照(原碼)綠;改回舊式數字、省略、`{ levelLimit: 2 }`、`{ levelLimit: null }`、`{}`、`{ levelLimit: 0 }` 共 6 項皆轉紅。

## wsemi 1.9.70 之 cwd 不存在訊息不帶路徑(2026-11-19)

- 實測(`./tmp` 探測腳本,`execProcess(prog, ['--version'], { cwd: <不存在之夾> })`,prog 為 `node` 與真 `mseed2ascii.exe` 皆同):reject 為 `spawn[ENOENT]:\ninvalid cwd: must be an existing folder`,不含 cwd 路徑、不含執行檔路徑;1.9.69 為 `spawn[ENOENT]:\ncwd is not an existing folder: <cwd>`。
- 本庫主函數於輸出夾已建立後之 reject 末行恆附 `output folder kept for inspection: <夾>`(本庫自附,供呼叫端找夾),故整段 `err.e` 仍含該夾路徑;「不含 cwd 路徑」之斷言只能對 `execProcess` 之部分(去末行)下,不可對整段下。測試以 `split('\n')` 取前兩行全文相等、斷言其不含 `cwdSpawn`,末行與 `lineKept(cwdSpawn)` 全文相等。升 `^1.9.70` 後、改期望前,該案紅於第一個比對斷言(其餘 12 案綠)。

## wsemi 1.9.66 之 `execProcess` 固定詞彙(2026-11-18)

- 帶錯誤碼之原生錯誤(同步拋出、`error` 事件)之 reject 由 `spawn[碼]:\n原生訊息` 改為 `spawn[碼]:\noperation failed (code 碼)`(實測 `./tmp` 探測腳本:假 `cp.spawn` 拋 `{code:'EPERM',message:'boom'}` → `spawn[EPERM]:\noperation failed (code EPERM)`;`error` 事件 `{code:'ENOENT',message:'not found'}`(其後 `close(-2)`)→ `spawn[ENOENT]:\noperation failed (code ENOENT)`;真 spawn 找不到執行檔亦同)。**無錯誤碼者(無 `code` 之 Error、拋出字串)不變**,仍為 `spawn[UNKNOWN]:\n原文`;cwd 不存在於 1.9.66 仍為 `spawn[ENOENT]:\ncwd is not an existing folder: <cwd>`(1.9.70 起改為不帶路徑,見上節)。
- 測試不得再把假子行程之原生訊息當預期值;斷言「錯誤碼＋固定詞彙＋輸出夾保留末行」全文相等,另斷言原生訊息(`boom`、`not found`)不外帶。升 `^1.9.66` 之前,舊期望於 1.9.66 下紅於 `api-WDataMseed.test.mjs` 該案第一個斷言(1.9.65 全綠 38 案)。

## 第 179 項(2026-10-30;`runExe` 改回 wsemi `execProcess`)

- **`execProcess(prog, args, { cwd })` 與舊 `runExe` 之對應**:離開碼 0 → resolve「stdout+stderr 依到達順序合併」之字串(即舊 `text`);離開碼非 0 → reject `code[N]:\n輸出`;無法啟動 → reject `spawn[錯誤碼]:\n訊息`。故主檔以 `.then((r) => { msgExe = r }).catch((err) => { errTemp = err })` 取代 `{ err, text }`,後段 `errTemp || msgExe` 不變,對外之成功與失敗字串皆與舊版相同(假子行程案改為全文相等後在舊碼上亦綠,證明形狀未變)。
- **唯一可見差異:cwd 不存在**。node 對不存在之 cwd 回 ENOENT 而訊息指向執行檔;`execProcess` 改寫為 `spawn[ENOENT]:\ncwd is not an existing folder: <cwd>`。測法:在 `cp.spawn` 攔截內先 `fs.rmSync(opt.cwd)` 再呼叫真 `spawn`(不需假子行程);舊碼上該案確定性紅(`spawn <exe> ENOENT`)。已寫入 README〈Breaking changes〉。
- **攔截 `cp.spawn` 仍有效**:wsemi `execProcess` 以 `import cp from 'child_process'`、`cp.spawn(...)` 呼叫(default 匯出同一物件),測試改 `cp.spawn` 屬性照樣攔得到(含假子行程:只需 `stdout`、`stderr`、`on`,無 `pid` 亦可);但主檔已不 import `child_process`。
- **子行程 stdin 由 `'ignore'` 變為預設 pipe**:mseed2ascii 只讀檔案參數,不讀 stdin,實測轉檔與併發皆正常;非可見行為。
- **`rejectKeep` 不查夾是否存在**:cwd 不存在案之訊息末行仍寫「kept for inspection」,但夾已被測試刪除(罕見競態,列入 state 已知缺口,未改)。
- **變異在副本做且不需 junction**:`./tmp/a-mseed/mut/` 放 `src/`、`test/`、`bin/`、`package.json`,bare import 往上層解析到 repo 之 `node_modules`;腳本一次取鎖跑完全部變異(`tmp/a-mseed/mutate.mjs`,8 項全擊殺)。無 `cwd` 之變異會在副本根留 `*.csv` 與 `_<時間>-<id>` 夾,腳本於每項前清除。

## bin-mseed2(2026-10-29;輸出夾改 `os.tmpdir()`、第三方授權文)

- **測輸出夾落點:用 `TEMP`/`TMP` 導向,不比對系統暫存夾**。`os.tmpdir()` 在 Windows 讀 `TEMP`→`TMP`,且每次呼叫重讀;子行程以 `env: {...process.env, TEMP, TMP}` 指到 `test/_tmp/WDataMseed/` 下專用夾,本行程內測試暫改 `process.env.TEMP/TMP` 並還原。如此斷言「專用夾內恰有一個保留夾/成功後為空」才精確,不受系統暫存夾他人之檔干擾。主檔因此須在**呼叫當下**取 `os.tmpdir()`(不在模組載入時取)。
- **成功路徑的輸出夾刪除後無從事後觀察**:測「夾建在哪」須在啟動子行程當下記錄(`childConvert.mjs` 與主測試皆攔截 `cp.spawn` 記 `opt.cwd`),只斷言「事後工作路徑內無檔」在舊碼也綠(夾已刪),不是紅燈。
- **非 miniSEED 輸入之 reject 訊息天然含夾路徑**(mseed2ascii 的 `Error reading <夾>\temp.mseed: …`),故「訊息含保留夾路徑」在真 exe 案單獨斷言並不分辨有無 `rejectKeep`;分辨力來自假子行程案(無輸出訊息)與 `fsCopyFile error`/`fpIn is not file` 兩案。
- **對 `fs.copyFileSync` 暫改可觸發 `fsCopyFile error`/`fpIn is not file`**(wsemi `fsCopyFile` 以 `import fs from 'fs'` 之同一物件呼叫);暫改前先 `await wds.ensureBins()`,避免快取尚空時下載/鏡像複製被誤傷;`finally` 還原。
- **舊碼把輸出夾建在專案根**:修前紅時 `fpIn is not file`/`fsCopyFile error` 兩案在專案根留下空夾 `_<時間>-<id>`,須手動清;修後不再發生(夾在 `os.tmpdir()`,測試以專用夾承接)。
- **授權文取得**:`cygwin1.dll`/`cygz.dll` 的版本不要憑記憶,從檔案內嵌字串讀(`cygwin-<版本>-<修訂>.x86_64` 建置路徑、`deflate <版本> Copyright <年>`),再依版本取官方原文。Cygwin 原始碼 tag 為 `cygwin-3_3_4-release`(不是 `cygwin-3.3.4`;以 `git ls-remote --tags https://sourceware.org/git/newlib-cygwin.git` 查);`winsup/CYGWIN_LICENSE` 稱「見 COPYING.LIB」之 LGPLv3 全文在 **`winsup/COPYING.LIB`**(根目錄 `COPYING.LIB` 是 LGPL 2.1,不同檔);`winsup/COPYING` 是 GPLv3,只涵蓋未連入 DLL 之工具。zlib 1.2.12 無獨立 LICENSE 檔,取其 `README` 之 Copyright notice(與 `zlib.h` 檔頭之授權段逐字相同)。
- 測試 `unit-binManifest` 的授權案自 dll 內讀版本與年份,與 `licenses/README.md`、`zlib-license.txt` 對照,日後換 dll 而忘了更新授權文會變紅。

## bin-mseed(2026-10-29;D 類改檔案組、移除 `process.chdir`)

- **wsemi 1.9.30 之 `execProcess` 沒有 `cwd` 選項**(只有 mode、cbStdout、cbStderr、codeCmd、useChcp、timeout、onTrace),而 mseed2ascii 的輸出檔預設寫在工作路徑、無輸出夾參數(`-o` 會把所有 channel 合成單檔,不是要的結果)。故當時自有 `runExe`(`child_process.spawn` 加 `cwd`)。(2026-10-30 wsemi 1.9.33 增 `opt.cwd`,已換回 `execProcess`,`runExe` 已刪,見上節。)
- **舊版 `process.chdir` 之併發錯誤可穩定重現**:呼叫 B 開始時 cwd 已被 A 切到 A 的輸出夾,B 記下的「原工作路徑」就是 A 的輸出夾;A 結束後刪掉它,B 結束時 `process.chdir(A的輸出夾)` 丟 `ENOENT`(修前紅:`src/WDataMseed.mjs:189`)。測「併發」須兩個輸入不同(取 `g.mseed` 前 200 筆與後 200 筆記錄,channel 不同、輸出檔名不同),並以獨立執行的 exe 當 oracle。
- **mseed2ascii 的行為**:成功時離開碼 0,訊息(`Wrote N samples for …`)在 stderr;輸入非 miniSEED 時**離開碼仍為 0**、無輸出檔、stderr 為 `Error reading …: No SEED data detected`。舊碼只在 execProcess reject 時才記錯誤字串,現行 wsemi 於離開碼 0 即 resolve,故舊版對壞檔 reject `null`(訊息遺失);主檔一律保留 resolve 之合併輸出(`msgExe`),無輸出檔時以之 reject。
- **攔截 `child_process.spawn` 之寫法**:被測碼須 `import cp from 'child_process'` 並以 `cp.spawn(...)` 呼叫(default 匯出即 CJS 物件,測試改其屬性才會生效);若改成具名匯入 `{ spawn }`,測試改屬性無效而攔不到。(自第 179 項起啟動者為 wsemi `execProcess`,其即以 default 匯入呼叫 `cp.spawn`,攔截照常有效;主檔已不 import `child_process`。)wsemi 之 `fsEnsureBins` 自己用具名匯入 spawn(只用於 tar),不受影響。
- **`E_OFFLINE_MISSING` 對檔案組之 `missing` 旗標**:組不整齊(缺一檔)時,錯誤物件 `missing[0].bundle.files[*].missing` 對**全組各檔**皆為 `true`(意為「本次未取得」),不是只標缺的那一檔;測試只斷言全組被列出與應放之組資料夾,不斷言單檔旗標。
- **git 命令的 `^{commit}` 在 `execSync`(經 cmd.exe)下 `^` 被當跳脫字元吃掉**,`git cat-file -e <c>^{commit}` 變成找不到,測試因此被 `this.skip()` 而「靜默略過」(pending 1 案才發現);改 `execFileSync('git', [...])` 傳陣列。
- **T1 誘餌**:先在 `bin-cache/decoy/`、`test/_tmp/…/leak/`、`mseed2ascii-2.6/` 放 exe/dll 再 `npm pack --dry-run --json`,缺任一條 `.npmignore` 規則即確定性變紅(變異 M11~M15 全擊殺);`bin/mseed2ascii/` 三檔本身是真檔,由 `/bin/*` 排除。測完在 `finally` 刪誘餌並還原 `bin-cache/`。
- **變異工具**:副本內跑 4 個測試檔,以 `--reporter json --reporter-option output=<檔>` 取失敗案例;`.npmignore` 等檔在 Windows 為 CRLF,變異之文字比對須容許 `\r?\n`;無 `cwd` 之變異(M01)會在副本根留下 `*.csv` 與 `_<時間>-<id>` 夾,須在下一項前清掉,否則污染下一項之「專案根無輸出檔」斷言。對 wsemi 內部之變異(快取不校驗、只校驗首檔)在副本的 `node_modules/wsemi/src` 做,不動 repo 之 `node_modules`。
- **UMD 實測不動 repo 之 `dist/`**:`rollupFiles` 給 `fdTar` 時會先清空該夾,故建到 `tmp/bin-mseed/umd/dist/` 並於 `tmp/bin-mseed/umd/bin/` 放清單,`require` 後驗證套件根由 `__filename` 推得(離線缺檔時錯誤的 `cachePath` 在該層之 `bin-cache/` 下)。
- **wsemi 1.9.64 起 `E_OFFLINE_MISSING` 訊息不帶值(V20)與本套件之字串包裝**(2026-11-18):檔案組之缺檔訊息只列組名(`mseed2ascii`)與準備方法,不再列組內各檔;`WDataMseed` 之 `[E_OFFLINE_MISSING] …` 字串原轉抄訊息(組內各檔名因而消失),改由 `strBinError` 取 `err.missing[].bundle.files[].path` 重組並附固定說明;測試以 `deepStrictEqual` 比對 `missing` 全欄位(逐檔之 `archive` 為 `bundle.archives` 之索引、直接檔為 `-1`;竄改鏡像之離線案各檔 `missing` 旗標只有被竄改者為 `true`,因其餘符合清單之鏡像檔已取得);變異(包裝停用、`size` 加 1)使 4 案轉紅.
- **工作樹行尾**:`src/`、`.npmignore` 等為 CRLF(autocrlf),`Write` 新建之檔為 LF;`bin/` 下 `.gitattributes` 設 `binary`,不轉換。
