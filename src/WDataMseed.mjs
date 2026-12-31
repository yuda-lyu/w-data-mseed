import path from 'path'
import fs from 'fs'
import os from 'os'
import process from 'process'
import get from 'lodash-es/get.js'
import map from 'lodash-es/map.js'
import filter from 'lodash-es/filter.js'
import size from 'lodash-es/size.js'
import genID from 'wsemi/src/genID.mjs'
import now2strp from 'wsemi/src/now2strp.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import isbol from 'wsemi/src/isbol.mjs'
import isenum from 'wsemi/src/isenum.mjs'
import strTruncate from 'wsemi/src/strTruncate.mjs'
import fsIsFile from 'wsemi/src/fsIsFile.mjs'
import fsCopyFile from 'wsemi/src/fsCopyFile.mjs'
import fsCreateFolder from 'wsemi/src/fsCreateFolder.mjs'
import fsTreeFolder from 'wsemi/src/fsTreeFolder.mjs'
import fsDeleteFolder from 'wsemi/src/fsDeleteFolder.mjs'
import chkFsResult from 'wsemi/src/chkFsResult.mjs'
import execProcess from 'wsemi/src/execProcess.mjs'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import getDiag from 'wsemi/src/getDiag.mjs'
import ensureBins from './ensureBins.mjs'


function isWindows() {
    return process.platform === 'win32'
}


//rejectKeep, 輸出夾已建立後之reject: 該夾會保留供查找, 故於訊息附上其絕對路徑(夾在os.tmpdir()下, 呼叫端不知其位置)
function rejectKeep(msg, fdOut) {
    return Promise.reject(`${msg}\noutput folder kept for inspection: ${fdOut}`)
}


//readOpt, 讀取opt(經wsemi之getOptReader: 只讀自有屬性, 每鍵只讀一次, 業務鍵先於debug、funLog), 回傳{ fdOutPre, readWithData, diag }
//fdOutPre決定建夾與其後遞迴刪除之位置, 屬寫入目標, 給了而無效(含空字串、含NUL)即拋錯; 以嚴格讀取之, 故opt給了而非一般物件亦拋錯; 其餘鍵無效則取預設
function readOpt(opt) {
    let rd = getOptReader('w-data-mseed WDataMseed', opt, { keys: ['fdOutPre', 'readWithData'] })
    let fdOutPre = rd.strictPath('fdOutPre', '_', {})
    let readWithData = rd('readWithData', true, isbol, 'a boolean', 'true')

    //diag, 診斷輸出一律經此(不直接呼叫console): 預設只輸出固定標籤與安全摘要(step、errType、errCode、line、expected、actual), 不含路徑、執行檔原文與輸出檔內容; 細節只在logDetail為true時輸出或交funLog
    let diag = getDiag({ logDetail: rd.read('logDetail'), funLog: rd.read('funLog') }, { safeKeys: ['step', 'line', 'expected', 'actual'] })

    return { fdOutPre, readWithData, diag }
}


//errOf, 自wsemi檔案函數之失敗結果取錯誤供診斷: 優先取原錯誤(不可列舉之cause), 無則取error(固定詞彙)
function errOf(r) {
    return r.cause || r.error
}


//SPECIAL_ROWS, mseed2ascii對浮點資料會寫出而非有效數字之全部形式(以%.8g、%.10g輸出, 2026-12-23以真執行檔逐一確認): NaN依其符號位元為nan或-nan, 正負無限大為inf、-inf;
//最末二者為接近雙精度最大值之有限數, 經%.10g進位後超出範圍, 直接轉數字會成無限大, 故還原為正負最大值
let SPECIAL_ROWS = new Map([
    ['nan', NaN],
    ['-nan', NaN],
    ['inf', Infinity],
    ['-inf', -Infinity],
    ['1.797693135e+308', Number.MAX_VALUE],
    ['-1.797693135e+308', -Number.MAX_VALUE],
])


//SIZE_TEXT_MAX, 可讀取之輸出檔之位元組數上限: 為Node單一字串之長度上限(buffer.constants.MAX_STRING_LENGTH, 2^29-24), 逾此者無法轉為字串
let SIZE_TEXT_MAX = 2 ** 29 - 24


//errData, 輸出檔不能採用之錯誤: msg為固定字串(隨reject回傳), 診斷用之資料放於diag: label為固定標籤, safe為摘要(含step; 不含輸出檔之內容), detail為細節
function errData(msg, label, safe, detail) {
    return Object.assign(new Error(msg), { diag: { label, safe, detail } })
}


//errParse, 輸出檔內容無法判讀之錯誤
function errParse(safe, detail) {
    return errData('can not parse the output file', '[w-data-mseed] can not parse the output file', { step: 'parse', ...safe }, detail)
}


//toCount, 標頭之sample_count轉為數字, 不是非負整數(只含數字字元)者回傳null
function toCount(sample_count) {
    return /^\d+$/.test(sample_count) ? Number(sample_count) : null
}


//chkCount, 標頭之sample_count須為非負整數且等於實際數量, 不符即拋錯; unit為數量之單位(rows或bytes), 只用於細節之鍵名
//摘要之expected於標頭者不是非負整數時為null, 其原文(截斷)只在細節
function chkCount(name, sample_count, unit, actual) {
    let expected = toCount(sample_count)
    if (expected !== actual) {
        throw errParse({ expected, actual }, { name, sample_count: strTruncate(sample_count, 100), [unit]: actual })
    }
}


//chkEnd, 輸出檔須以執行檔所寫之換行結尾, isEnd為是否如此, 否則拋錯; lines為整檔以換行分列之結果
function chkEnd(lines, name, isEnd) {
    if (!isEnd) {
        let line = lines.length
        let text = lines[line - 1]
        throw errParse({ line }, { name, line, text: strTruncate(text, 100), lineBreak: false })
    }
}


//parseText, 自文字頻道之輸出檔還原記錄之文字, 回傳{ text, count, isEnd }; b為整檔之位元組(Buffer), nHead為標頭與欄名之列數, expected為標頭所宣告之位元組數
//執行檔於標頭後原樣寫出記錄之全部位元組, 再加一個換行(2026-12-23以真執行檔逐位元組確認), 故只去除末位元組, 文字自身之換行、空白與控制字元皆保留
//count為位元組數(標頭之sample_count即此數, 不是字元數); 以latin1分列則一個位元組恰為一個字元, 不因非UTF-8之位元組而改變數量
//isEnd為末位元組是否為執行檔所加之換行: 不是換行者即缺漏; 是換行而標頭後之位元組數恰為所宣告者, 該換行屬文字自身, 亦為缺漏(由位元組本身分不出來, 以宣告者為準); 標頭後沒有位元組者另由count判定
function parseText(b, nHead, expected) {
    let all = b.toString('latin1').split('\n').slice(nHead).join('\n')
    let raw = all.slice(0, -1)
    let isEnd = all.length !== expected && (all === '' || all.endsWith('\n'))
    return { text: Buffer.from(raw, 'latin1').toString('utf8'), count: raw.length, isEnd }
}


//readBytes, 讀輸出檔為位元組, 每檔只讀此一次; 讀取之前先看檔案大小, 逾上限即拋錯; 讀取失敗則拋出原錯誤
function readBytes(fp, name) {
    let n = fs.statSync(fp).size
    if (n > SIZE_TEXT_MAX) {
        throw errData('the output file is too large to read, set opt.readWithData to false', '[w-data-mseed] the output file is too large to read', { step: 'read', expected: SIZE_TEXT_MAX, actual: n }, { name, size: n })
    }
    return fs.readFileSync(fp)
}


//parseRows, 將輸出檔各列中自索引start起之資料列還原為數字陣列, 檔尾之空行不算資料列
//任一列不是數字(含資料中間之空行)即拋錯; 診斷之line為該列於檔案中之列號(自1起算), 該列原文(截斷)只在細節
function parseRows(lines, start, name) {
    let end = lines.length
    while (end > start && lines[end - 1].trim() === '') {
        end--
    }
    let rows = []
    for (let i = start; i < end; i++) {
        let t = lines[i].trim()
        if (isenum(t)) {
            rows.push(Number(t))
        }
        else if (SPECIAL_ROWS.has(t)) {
            rows.push(SPECIAL_ROWS.get(t))
        }
        else {
            throw errParse({ line: i + 1 }, { name, line: i + 1, text: strTruncate(lines[i], 100) })
        }
    }
    return rows
}


//ERROR_LINES, 執行檔(mseed2ascii 2.6與其libmseed)之訊息中代表讀取或寫入錯誤之列, 2026-12-29逐一核對其原始碼之全部訊息; 換執行檔版本時須重查
//執行檔回報這些錯誤後仍以離開碼0結束並寫出其餘輸出檔, 故不能只看離開碼. 'Error: '為libmseed之錯誤等級, 不再細分: 同一訊息(如不明之blockette)可能無害, 亦可能使取樣值全錯, 由文字分不出來
let ERROR_LINES = [
    /^Error: /,
    /^Error reading /,
    /^Error, unrecognized /,
    /^Unrecognized sample type: /,
    /^Cannot open output file: /,
    /^Error adding entry data for /,
]


//sortLines, 將執行檔之訊息分列歸類, 回傳{ hasError, warnings, SIDs }: SIDs為已寫出者(每個輸出檔一列`Wrote N samples for SID`), warnings為錯誤與已寫出者以外之全部非空白列
function sortLines(msg) {
    let r = { hasError: false, warnings: [], SIDs: [] }
    for (let line of msg.split(/\r?\n/)) {
        let m = /^Wrote \d+ samples for (.*)$/.exec(line)
        if (m) {
            r.SIDs.push(m[1])
        }
        else if (ERROR_LINES.some((re) => re.test(line))) {
            r.hasError = true
        }
        else if (line.trim() !== '') {
            r.warnings.push(line)
        }
    }
    return r
}


//readSID, 讀輸出檔標頭所載之SID, 只讀檔首; 無法讀取或無此列者回傳空字串. 以utf8解讀, 與執行檔之訊息及heads.SID相同, 否則代碼含非ASCII字元者對不上
function readSID(fp) {
    let fd = null
    try {
        fd = fs.openSync(fp, 'r')
        let b = Buffer.alloc(1024)
        let n = fs.readSync(fd, b, 0, b.length, 0)
        return get(/^# SID: (.*)$/m.exec(b.toString('utf8', 0, n)), 1, '')
    }
    catch (err) {
        return ''
    }
    finally {
        if (fd !== null) {
            fs.closeSync(fd)
        }
    }
}


//isCaseOverwritten, 已知有輸出檔被覆蓋時, 判定是否有只差大小寫之頻道寫入同一檔; SIDs為執行檔所稱已寫出者, files為輸出夾內之檔
//只差大小寫之頻道起始時刻不同者各有一檔, 並未互相覆蓋, 故不能只看有無只差大小寫之SID. 下列任一成立者為是:
//  1. 相異之SID多於檔數: 每個SID至少寫出一檔, 必有二者共用一檔
//  2. 有檔之檔名與其標頭之SID(須為SIDs之一)只差大小寫: 覆寫既有檔時檔名不變(最先寫入者), 內容為最後寫入者
//皆不成立者, 被寫入多次之檔其最先與最後為同一頻道, 即該頻道有起始時刻相同之數段; 故二種成因並存時所得者必確有其事
function isCaseOverwritten(SIDs, files) {
    let flat = (v) => `${v.replace(/[._\u{F080}-\u{F0FF}\u{FFFD}]/gu, '_')}_` //檔名以.分隔, SID以_分隔; 不成UTF-8之位元組於檔名為U+F080至U+F0FF, 於SID為U+FFFD
    return new Set(SIDs).size > size(files) || files.some((v) => {
        let SID = readSID(v.path)
        let name = flat(v.name)
        let head = flat(SID)
        return SIDs.includes(SID) && !name.startsWith(head) && name.toLowerCase().startsWith(head.toLowerCase())
    })
}


//SIZE_STEP, 執行檔找不到記錄時每次前進之位元組數, 亦為記錄長度之下限; SIZE_RECORD_MAX為記錄長度之上限, 亦為走訪時每次讀入之位元組數
//SIZE_HEAD, 判定一筆記錄之長度最多須看之位元組數(blockette之位置為16位元)
let SIZE_STEP = 128
let SIZE_RECORD_MAX = 2 ** 20
let SIZE_HEAD = 2 ** 16 + 8


//getRecordLength, 依執行檔判定記錄之方式(libmseed之ms_detect), 取b自位置p起之記錄長度: -1為不是記錄, 0為是記錄而標頭未載長度(無blockette 1000)
function getRecordLength(b, p) {
    if (!/^[\d \0]{6}[DRQM][ \0]$/.test(b.toString('latin1', p, p + 8)) || b[p + 24] > 23 || b[p + 25] > 59 || b[p + 26] > 60) {
        return -1
    }

    //標頭之位元組序由年與日是否合理判定
    let year = b.readUInt16LE(p + 20)
    let day = b.readUInt16LE(p + 22)
    let isLE = year >= 1900 && year <= 2100 && day >= 1 && day <= 366
    let u16 = (i) => isLE ? b.readUInt16LE(p + i) : b.readUInt16BE(p + i)

    //依blockette之鏈結找blockette 1000, 其記錄長度為2之次方
    let i = u16(46)
    while (i !== 0 && p + i + 8 <= b.length) {
        if (u16(i) === 1000) {
            let n = 1 << b[p + i + 6]
            return n >= SIZE_STEP && n <= SIZE_RECORD_MAX ? n : -1
        }
        let next = u16(i + 2)
        if (next !== 0 && next - 4 <= i) {
            return -1
        }
        i = next
    }
    return 0
}


//isControlHeader, s(一段之文字)是否為SEED控制標頭之開頭: 序號欄6位元組、類型碼(V、A、S、T)、接續碼(空白, 或*為接續前一筆)
//執行檔之函式庫不辨識控制標頭, 一律不作聲略過; 其對資料記錄標頭所容許者(MS_ISVALIDHEADER)為序號欄每位元組可為數字、空白或NUL, 次一位元組可為空白或NUL, 於此採相同之範圍
//序號欄含空白或NUL者本身幾無特徵(大部分為零之取樣值即可湊成), 而判為控制標頭後至下一筆記錄止皆不計, 故另須其後為欄位之類型(3位數字), 接續前一筆者為可見字元
function isControlHeader(s) {
    return /^\d{6}[VAST][ *\0]|^[\d \0]{6}[VAST](?:[ \0]\d{3}|\*[ -~]{3})/.test(s)
}


//findSkipped, 依執行檔尋找記錄之方式走訪輸入檔, 找出被略過而內容不是填補者, 回傳{ offset, bytes, size }(首處之位置、合計位元組數、檔案大小), 無則回傳null
//執行檔略過時不作聲. 略過一段長度不是128之倍數之內容後, 其後之記錄皆對不上位置而全部被略過, 即使那些記錄本身完好
//不算者: 補零、空白、空白記錄(6位數字後全為空白)、SEED控制標頭(V、A、S、T)至下一筆記錄止; 不判定者: 標頭未載長度之記錄以後, 及舊式封裝檔
//檔尾不完整之記錄由執行檔自行回報, 其餘不足128位元組者執行檔不作聲, 於此計入
function findSkipped(fp) {
    let fd = fs.openSync(fp, 'r')
    try {
        let size = fs.fstatSync(fd).size
        let buf = Buffer.alloc(Math.min(size, SIZE_RECORD_MAX))
        let b = buf.subarray(0, 0) //已讀入之內容, 對應檔案之start至end
        let start = 0
        let end = 0
        let offset = -1
        let bytes = 0
        let isControl = false
        let pos = 0
        while (pos < size) {
            if (end < size && pos + SIZE_HEAD > end) {
                start = pos
                b = buf.subarray(0, fs.readSync(fd, buf, 0, buf.length, pos))
                end = pos + b.length
            }
            let p = pos - start
            if (pos === 0 && /^(PED|PSD|PLC|PQI|PLS)/.test(b.toString('latin1', 0, 3))) {
                return null
            }
            let n = size - pos >= SIZE_STEP ? getRecordLength(b, p) : -1
            if (n === 0 || pos + n > size) {
                break
            }
            if (n > 0) {
                isControl = false
                pos += n
                continue
            }
            let s = b.toString('latin1', p, p + SIZE_STEP)
            isControl = isControl || isControlHeader(s)
            if (!isControl && !/^[\0 ]*$|^[\d\0]{6} {42}[\0 ]*$/.test(s)) {
                offset = offset < 0 ? pos : offset
                bytes += s.length
            }
            pos += SIZE_STEP
        }
        return bytes > 0 ? { offset, bytes, size } : null
    }
    finally {
        fs.closeSync(fd)
    }
}


/**
 * 讀取miniSEED檔案，只能用於Windows作業系統
 *
 * 轉檔由mseed2ascii.exe(與相鄰之cygwin1.dll、cygz.dll)完成，這些外部執行檔不含於npm包，首次轉檔時經ensureBins自GitHub(釘選提交)或環境變數W_BIN_MIRROR之鏡像取得，以bin/manifest.json之SHA-256與大小逐檔校驗後存於快取(預設為套件根之bin-cache/，可由W_BIN_CACHE改位置)，之後自快取取得(亦校驗)；環境變數W_BIN_OFFLINE=1時不連網。取得失敗則reject字串，內含錯誤代碼(如E_OFFLINE_MISSING、E_HASH_MISMATCH)與原因，詳見README〈External executable〉
 *
 * 轉檔之暫存輸出夾建於作業系統暫存夾os.tmpdir()下(夾名為`${fdOutPre}<時間>-<亂數>`)，呼叫端之工作路徑內不會出現任何檔。轉檔成功且readWithData=true時刪除該夾；失敗時保留該夾供查找，reject之訊息末行附其絕對路徑(`output folder kept for inspection: <路徑>`)
 *
 * 轉檔子行程由wsemi之execProcess(spawn模式)啟動，以其cwd選項指向輸出夾(mseed2ascii之輸出檔寫在工作路徑)，不改本行程之process.cwd()，故多個轉換可併發。無輸出檔時之reject字串依來源為：離開碼非0為`code[N]:\n輸出`，無法啟動為`spawn[錯誤碼]:\noperation failed (code 錯誤碼)`(輸出夾於啟動前已不存在時為`spawn[ENOENT]:\ninvalid cwd: must be an existing folder`，輸出夾之絕對路徑過長時為`spawn[ENOENT]:\ninvalid cwd: must not be longer than 258 characters on Windows`)，離開碼為0而無輸出檔(如輸入非miniSEED)為mseed2ascii之輸出訊息，沒有訊息者為'the converter wrote no output file'
 *
 * mseed2ascii回報讀取或寫入錯誤後仍可能以離開碼0結束並寫出部分輸出檔，此時一律reject 'the converter reported an error, the output files may be incomplete'，不當成功回傳；其他訊息(如檔尾之記錄不完整)與未作聲而略過之部分只輸出診斷，結果照常回傳。輸出檔互相覆蓋者亦reject：頻道只差大小寫者為'some channels differ only in letter case and their output files overwrote each other'，同一頻道有起始時刻相同之數段者為'some parts of a channel start at the same time and their output files overwrote each other'。全部失敗訊息、診斷與已知限制詳見README〈用法〉
 *
 * @param {String} fp 輸入檔案路徑字串，相對路徑以呼叫當下之工作路徑為準，指向檔案之連結亦可(讀取其所指之檔)；資料夾、懸空連結、不存在或含NUL者reject 'fp is not a file'
 * @param {Object} [opt={}] 輸入設定物件，須為一般物件，只讀其自有屬性，每鍵只讀一次，預設{}；給了而非一般物件(字串、陣列、類別實例等)則reject 'invalid opt: must be a readable object'
 * @param {String} [opt.fdOutPre='_'] 輸入暫存輸出夾之夾名前綴字串，預設'_'；為相對名稱時夾建於os.tmpdir()下，給絕對路徑則於該處建立；undefined與null視為未給，給了而非字串或為空字串則reject 'invalid opt.fdOutPre: must be a non-empty string'，含NUL則reject 'invalid opt.fdOutPre: must not contain a NUL character'，皆先於取得執行檔與建立任何夾
 * @param {Boolean} [opt.readWithData=true] 輸入是否讀取輸出檔數據布林值，預設true；為false時保留輸出夾，回傳之各項path為輸出檔位置，由呼叫端自行刪除；給了而非布林值則取預設
 * @param {Boolean} [opt.logDetail=false] 輸入診斷是否於主控台輸出細節布林值，須為true才生效，預設false；診斷用於複製輸入檔失敗、輸入副本不存在、列舉輸出夾失敗、執行檔回報錯誤但仍有輸出檔、執行檔之其他訊息、輸出檔被同名者覆蓋、輸入檔有被略過之部分或無法檢查有無被略過、讀輸出檔失敗或過大、輸出檔有非數字之資料列或資料量與sample_count不符、刪除輸出夾失敗，預設只輸出固定標籤與安全摘要(step、errType、errCode、line、expected、actual)，不含路徑、執行檔之輸出與輸出檔之內容；為true時改輸出細節(原錯誤、執行檔之輸出或該資料列之原文，可能含路徑)
 * @param {Function} [opt.funLog=null] 輸入診斷輸出函數，格式為(label, safe, detail)=>{}，給予時診斷只交給它而不寫主控台，label為固定標籤，safe為安全摘要，detail為細節；opt.debug之警告亦交給它，格式為(msg, { fn, reason, key })=>{}；給了而非函數則視為未給
 * @param {Boolean} [opt.debug=false] 輸入是否於opt.readWithData給了而無效時警告布林值，須為true才生效，預設false；未給opt.funLog時以console.warn輸出；同一警告於每個行程只輸出一次
 * @returns {Promise} 回傳Promise，resolve回傳陣列，每個輸出檔一項{ name, path, data }，data為{ heads, records, text }(readWithData=false時data為null)。數字頻道之records為數字陣列，浮點資料之NaN與正負無限大還原為NaN、Infinity、-Infinity(JSON.stringify會將三者轉為null)，text為空字串。文字頻道(heads.field_type為'ASCII'，記錄之encoding為0，如紀錄頻道)之records為空陣列，text為記錄之原文(含換行與控制字元)，以UTF-8解碼，非UTF-8之位元組成為U+FFFD而無法還原，需原位元組者以readWithData=false取得輸出檔自行讀取；此時heads.sample_count為位元組數，不是字元數。reject回傳錯誤訊息字串(輸出夾已建立後之錯誤，訊息末行附保留之輸出夾絕對路徑；輸出夾建立失敗為'can not create the output folder'，有系統錯誤碼者接' (code <錯誤碼>)'，不附輸出夾；讀輸出檔失敗以'can not read the output file'開頭；輸出檔逾536870888位元組〔Node單一字串之長度上限〕以'the output file is too large to read, set opt.readWithData to false'開頭；任一數字頻道之輸出檔有非數字之資料列，或任一輸出檔之資料量〔數字頻道為列數，文字頻道為位元組數〕與標頭之sample_count不符，則整個失敗，以'can not parse the output file'開頭)
 * @example
 * import WDataMseed from 'w-data-mseed'
 *
 * async function test() {
 *
 *     //fp, 套件所附之樣本檔
 *     let fp = './node_modules/w-data-mseed/test/g.mseed'
 *
 *     //WDataMseed
 *     let r = await WDataMseed(fp)
 *     console.log(r)
 *     // [
 *     //   {
 *     //     name: 'SE.RST01.00.HNE.D.2020-09-17T013552.000000.csv',
 *     //     path: null,
 *     //     data: { heads: [Object], records: [Array], text: '' }
 *     //   },
 *     //   {
 *     //     name: 'SE.RST01.00.HNN.D.2020-09-17T013552.000000.csv',
 *     //     path: null,
 *     //     data: { heads: [Object], records: [Array], text: '' }
 *     //   },
 *     //   {
 *     //     name: 'SE.RST01.00.HNZ.D.2020-09-17T013552.000000.csv',
 *     //     path: null,
 *     //     data: { heads: [Object], records: [Array], text: '' }
 *     //   }
 *     // ]
 *
 * }
 * test()
 *     .catch((err) => {
 *         console.log('catch', err)
 *     })
 *
 */
async function WDataMseed(fp, opt = {}) {
    let errTemp = null

    //isWindows
    if (!isWindows()) {
        return Promise.reject('operating system is not windows')
    }

    //readOpt, 選項檢查先於fp檢查與取得執行檔; 本函數以字串reject, 故取其訊息
    let o = null
    try {
        o = readOpt(opt)
    }
    catch (err) {
        return Promise.reject(err.message)
    }
    let { fdOutPre, readWithData, diag } = o

    //check, 跟進連結判定: 指向檔案之連結可用, 懸空連結不可
    if (!fsIsFile(fp, { followLink: true })) {
        return Promise.reject('fp is not a file')
    }

    //fpAbs, fdOut, 於呼叫當下(任何等待之前)即轉為絕對路徑, 其後只用此值: 取得執行檔與轉檔期間呼叫端可能改變工作路徑, 相對路徑會指到別處
    //fdOut建於作業系統暫存夾os.tmpdir()下(呼叫端之工作路徑不出現任何檔), 呼叫當下取值; fdOutPre為資料夾名前綴, 給絕對路徑時則於該處建立
    let fpAbs = path.resolve(fp)
    let fdOut = path.resolve(os.tmpdir(), `${fdOutPre}${now2strp()}-${genID(6)}`)
    // console.log('fdOut', fdOut)

    //fnExe
    let fnExe = `mseed2ascii.exe`

    //prog, 經ensureBins取得檔案組mseed2ascii(exe與相鄰之兩個dll; 快取命中亦校驗, 未命中則自鏡像或GitHub取得並校驗), 本函數以字串reject, 故取錯誤物件之rejectText(wsemi之fsEnsureBins於失敗時附上, 格式為`[錯誤碼] 訊息`, 不含路徑、網址與sha256)
    let prog = ''
    let errBin = null
    await ensureBins()
        .then((r) => {
            prog = get(r, ['bundles', 'mseed2ascii', 'files', fnExe], '')
        })
        .catch((err) => {
            errBin = err.rejectText
        })
    if (errBin) {
        return Promise.reject(errBin)
    }
    if (!isestr(prog)) {
        return Promise.reject(`can not find ${fnExe} in the bundle mseed2ascii`)
    }
    // console.log('prog', prog)

    //fsCreateFolder, 建立失敗則夾不存在, 訊息不附保留夾
    try {
        chkFsResult(fsCreateFolder(fdOut), 'can not create the output folder')
    }
    catch (err) {
        return Promise.reject(err.code ? `${err.message} (code ${err.code})` : err.message)
    }

    //fnIn
    let fnIn = 'temp.mseed'

    //fpIn
    let fpIn = path.resolve(fdOut, fnIn)
    // console.log('fpIn', fpIn)

    //fsCopyFile, 其來源只收檔案本身, 故輸入為連結時先取其所指之檔
    let rc = null
    try {
        rc = fsCopyFile(fsIsFile(fpAbs) ? fpAbs : fs.realpathSync(fpAbs), fpIn)
    }
    catch (err) {
        rc = { error: err }
    }
    if (rc.error) {
        diag('[w-data-mseed] can not copy the input file', { step: 'copy', ...diag.brief(errOf(rc)) }, () => errOf(rc))
        return rejectKeep('fsCopyFile error', fdOut)
    }

    //check
    if (!fsIsFile(fpIn)) {
        diag('[w-data-mseed] can not find the copied input file', { step: 'input' }, () => ({ fpIn }))
        return rejectKeep('fpIn is not file', fdOut)
    }

    //cmd, -G為輸出GeoCSV格式
    // let cmd = ['-G', `"${fpIn}"`] //`-G "${fpIn}"`
    let cmd = ['-G', fpIn] //spawn不經shell, 不需要用雙引號括住fpIn
    // console.log('cmd', cmd)

    //execProcess, 以cwd指向輸出夾(mseed2ascii預設輸出檔案是在工作路徑, 不指定則輸出檔會出現在專案下), 不改本行程之工作路徑, 故多個轉換併發時不會互相干擾
    //resolve為stdout與stderr合併之輸出(mseed2ascii之訊息輸出於stderr), 離開碼為0即resolve; reject為字串`code[離開碼]:\n輸出`或`spawn[錯誤碼]:\noperation failed (code 錯誤碼)`(wsemi 1.9.66起之固定詞彙; 輸出夾不存在時為`spawn[ENOENT]:\ninvalid cwd: must be an existing folder`, wsemi 1.9.70起不帶cwd路徑)
    let msgExe = ''
    await execProcess(prog, cmd, { cwd: fdOut })
        .then((r) => {
            msgExe = r
        })
        .catch((err) => {
            errTemp = err
        })

    //fsTreeFolder, mseed2ascii之輸出檔平放於輸出夾下, 僅列舉第1層(wsemi 1.9.80起第2參數為opt, 未給levelLimit則窮舉全部層級)
    let rs = []
    try {
        rs = fsTreeFolder(fdOut, { levelLimit: 1 })
        // console.log('rs(tree)', rs)
        rs = filter(rs, (v) => {
            return v.name !== fnIn
        })
    }
    catch (err) {
        //列舉失敗視同無輸出檔, 由下方以執行檔之訊息reject, 列舉之錯誤只見於此診斷
        diag('[w-data-mseed] can not list the output folder', { step: 'list', ...diag.brief(err) }, () => err)
    }
    // console.log('rs(filter)', rs)

    //check
    let msgAll = errTemp || msgExe
    if (size(rs) === 0) {
        return rejectKeep(msgAll.trim() === '' ? 'the converter wrote no output file' : msgAll, fdOut) //因無輸出檔, errTemp(或離開碼為0但無輸出檔時mseed2ascii之輸出訊息)可假設為錯誤訊息使用reject會傳並跳出, 且不刪除fdOut資料夾與其內輸入或可能之輸出檔, 供查找偵測之用, 訊息附fdOut之絕對路徑; 全部記錄皆無取樣值或取樣率為0者, 執行檔沒有任何訊息, 改用固定字串
    }

    //執行檔回報錯誤而仍有輸出檔: 輸出檔可能不完整, 不當成功回傳; 其訊息(可能含路徑)不隨reject帶出, 只見於診斷(無輸出檔時已於上方隨reject帶出, 不重複)
    let { hasError, warnings, SIDs } = sortLines(msgExe)
    if (errTemp !== null || hasError) {
        diag('[w-data-mseed] the converter reported an error but wrote output files', { step: 'exec', ...diag.brief(msgAll) }, () => msgAll)
        return rejectKeep('the converter reported an error, the output files may be incomplete', fdOut)
    }

    //執行檔之其他訊息(如檔尾之記錄不完整), 不影響已轉出者, 只輸出診斷
    if (size(warnings) > 0) {
        diag('[w-data-mseed] the converter reported a warning', { step: 'warn' }, () => warnings.join('\n'))
    }

    //輸出檔少於執行檔所稱已寫出者, 即有同名而被覆蓋者: Windows之檔名不分大小寫, 只差大小寫之頻道會互蓋, 且留下之檔名與內容可能分屬二者, ; 同一頻道同起始時刻者只留下其中一段(未必是較長者). 二者之結果皆確定缺少資料, 故不當成功回傳
    if (size(SIDs) > size(rs)) {
        diag('[w-data-mseed] the converter wrote fewer output files than it reported', { step: 'overwrite', expected: size(SIDs), actual: size(rs) }, () => ({ SIDs, names: map(rs, 'name') }))
        return rejectKeep(isCaseOverwritten(SIDs, rs) ? 'some channels differ only in letter case and their output files overwrote each other' : 'some parts of a channel start at the same time and their output files overwrote each other', fdOut)
    }

    //執行檔不作聲略過之部分, 只輸出診斷; 走訪失敗不影響已轉出者
    try {
        let skipped = findSkipped(fpIn)
        if (skipped !== null) {
            diag('[w-data-mseed] the converter skipped a part of the input file', { step: 'skip', expected: skipped.size, actual: skipped.size - skipped.bytes }, () => skipped)
        }
    }
    catch (err) {
        diag('[w-data-mseed] can not check the input file', { step: 'scan', ...diag.brief(err) }, () => err)
    }

    //map
    rs = map(rs, (v) => {
        return {
            name: v.name,
            path: v.path,
            data: null,
        }
    })
    // console.log('rs(map)', rs)

    // function readHeads(fp) {
    //     let bs = fs.readFileSync(fp)
    //     let record = new MSR(bs) //use libmseedjs: https://github.com/Jollyfant/libmseedjs
    //     console.log('record', record)
    //     return record
    // }

    // //heads
    // let heads = readHeads(fpIn)
    // console.log('heads.header', heads.header)
    // mSEEDHeader {
    //   sequenceNumber: '142537',
    //   dataQuality: 'D',
    //   encoding: 11,
    //   byteOrder: 1,
    //   timingQuality: 100,
    //   microSeconds: 0,
    //   recordLength: 512,
    //   sampleRate: 200,
    //   nFrames: 7,
    //   nBlockettes: 2,
    //   nSamples: 390,
    //   flags: { activity: 0, clock: 0, quality: 0 },
    //   timingCorrection: 0,
    //   start: 1609430401775,
    //   end: 1609430403725,
    //   station: 'RST01',
    //   location: '00',
    //   channel: 'HNE',
    //   network: 'SE'
    // }

    function readData(fp, name) {

        //readBytes
        let b = readBytes(fp, name)

        //lines
        let lines = b.toString('utf8').split('\n')
        // console.log('lines', lines)

        //GeoCSV
        //0 # dataset: GeoCSV 2.0
        //1 # delimiter: ,
        //2 # SID: SE_RST01_00_HNE
        //3 # sample_count: 84001
        //4 # sample_rate_hz: 200
        //5 # start_time: 2020-09-17T01:35:52.000000Z
        //6 # field_unit: Counts
        //7 # field_type: FLOAT
        //8 Sample

        //heads, 標頭各列去頭尾空白
        let heads = map(lines.slice(0, 8), (v) => v.trim())

        let t

        //dataset
        t = get(heads, 0, '')
        t = t.replace('# dataset: ', '')
        let dataset = t

        //SID
        t = get(heads, 2, '')
        t = t.replace('# SID: ', '')
        let SID = t

        //sample_count
        t = get(heads, 3, '')
        t = t.replace('# sample_count: ', '')
        let sample_count = t

        //sample_rate_hz
        t = get(heads, 4, '')
        t = t.replace('# sample_rate_hz: ', '')
        let sample_rate_hz = t

        //start_time
        t = get(heads, 5, '')
        t = t.replace('# start_time: ', '')
        let start_time = t

        //field_unit
        t = get(heads, 6, '')
        t = t.replace('# field_unit: ', '')
        let field_unit = t

        //field_type
        t = get(heads, 7, '')
        t = t.replace('# field_type: ', '')
        let field_type = t

        // //heads
        // let heads = head(lines, 1)
        // // console.log('heads', heads)
        // heads = sep(heads, ',')
        // // console.log('heads', heads)
        // // [
        // //   'TIMESERIES SE_RST01_00_HNE_D',
        // //   '17279707 samples',
        // //   '200 sps',
        // //   '2021-01-01T00:00:01.775000',
        // //   'SLIST',
        // //   'INTEGER',
        // //   'Counts'
        // // ]

        // //kpHeads
        // let kpHeads = {}
        // each(heads, (v, k) => {
        //     if (v.indexOf('TIMESERIES') >= 0) {
        //         let t = v.replace('TIMESERIES', '')
        //         t = trim(t)
        //         kpHeads['name'] = t
        //     }
        //     if (v.indexOf('samples') >= 0) {
        //         let t = v.replace('samples', '')
        //         t = cdbl(t)
        //         kpHeads['samples'] = t
        //     }
        //     if (v.indexOf('sps') >= 0) {
        //         let t = v.replace('sps', '')
        //         t = trim(t)
        //         if (isnum(t)) {
        //             t = cdbl(t)
        //         }
        //         kpHeads['sps'] = t
        //     }
        //     if (k === 3) {
        //         let t = v
        //         t = trim(t)
        //         kpHeads['time'] = t
        //     }
        // })
        let kpHeads = {
            dataset,
            SID,
            sample_count,
            sample_rate_hz,
            start_time,
            field_unit,
            field_type,
        }
        // console.log('kpHeads', kpHeads)

        //文字頻道(記錄之encoding為0), 內容不是數字: 原文放text, records為空陣列; 內容剛好全是數字者亦同
        //由位元組b還原: 已解碼之字串遇非UTF-8之位元組即無法得知原位元組數
        if (field_type === 'ASCII') {
            let { text, count, isEnd } = parseText(b, 9, toCount(sample_count))
            chkEnd(lines, name, isEnd) //先於位元組數: 末位元組不是執行檔所加者, 去除末位元組後之數量不是實際數量
            chkCount(name, sample_count, 'bytes', count)
            return {
                heads: kpHeads,
                records: [],
                text,
            }
        }

        //ds, 數字頻道(FLOAT、INTEGER, 及不明之field_type)
        let ds = parseRows(lines, 9, name)
        chkCount(name, sample_count, 'rows', ds.length)
        chkEnd(lines, name, lines[lines.length - 1].trim() === '') //執行檔於每一列後皆寫換行, 檔尾沒有換行即末列未寫完: 可能只有前幾位數字而仍是數字, 由列數看不出來; 最後一個換行之後只有空白者不算
        // console.log('ds[0]', ds[0], 'ds[1]', ds[1])

        return {
            heads: kpHeads,
            records: ds,
            text: '',
        }
    }

    //unlinkSync
    try {
        fs.unlinkSync(fpIn)
    }
    catch (err) {}

    //readWithData
    if (readWithData) {

        //readData, 任一輸出檔讀取失敗或過大、數字頻道有非數字之資料列、檔尾未寫完, 或資料量與標頭之sample_count不符, 即整個失敗, 並保留輸出夾
        try {
            rs = map(rs, (v) => {
                return {
                    name: v.name,
                    path: null, //若讀取檔案則不提供暫存檔案位置
                    data: readData(v.path, v.name), //若讀取檔案則回傳解析數據
                }
            })
        }
        catch (err) {
            if (err.diag) {
                diag(err.diag.label, err.diag.safe, () => err.diag.detail)
                return rejectKeep(err.message, fdOut)
            }
            diag('[w-data-mseed] can not read the output file', { step: 'read', ...diag.brief(err) }, () => err)
            return rejectKeep('can not read the output file', fdOut)
        }

        //fsDeleteFolder, 若readWithData=true則可刪除暫存資料夾; 刪除失敗不影響已讀得之數據, 只輸出診斷(細節附輸出夾位置, 供自行刪除)
        let rdel = fsDeleteFolder(fdOut)
        if (rdel.error) {
            diag('[w-data-mseed] can not delete the output folder', { step: 'clean', ...diag.brief(errOf(rdel)) }, () => ({ fdOut, err: errOf(rdel) }))
        }

    }

    return rs
}


//ensureBins, 以靜態屬性提供(不另加具名匯出, 使UMD打包後default匯出形態不變): 供部署前預先取得mseed2ascii.exe與其dll, 見README〈External executable〉
WDataMseed.ensureBins = ensureBins


export default WDataMseed
