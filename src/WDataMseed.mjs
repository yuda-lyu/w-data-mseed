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
import fsReadText from 'wsemi/src/fsReadText.mjs'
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


//errParse, 輸出檔內容無法判讀之錯誤: 訊息為固定字串(隨reject回傳), 診斷用之資料放於parse: safe為摘要(不含輸出檔之內容), detail為細節
function errParse(safe, detail) {
    return Object.assign(new Error('can not parse the output file'), { parse: { safe, detail } })
}


//chkCount, 標頭之sample_count須為非負整數且等於實際數量, 不符即拋錯; unit為數量之單位(rows或bytes), 只用於細節之鍵名
//摘要之expected於標頭者不是非負整數時為null, 其原文(截斷)只在細節
function chkCount(name, sample_count, unit, actual) {
    let expected = /^\d+$/.test(sample_count) ? Number(sample_count) : null
    if (expected !== actual) {
        throw errParse({ expected, actual }, { name, sample_count: strTruncate(sample_count, 100), [unit]: actual })
    }
}


//chkEnd, 數字頻道之輸出檔須以換行結尾, 否則拋錯; lines為整檔以換行分列之結果
//執行檔於每一列後皆寫換行, 檔尾沒有換行即表示末列未寫完: 末列可能只有前幾位數字而仍是數字, 由列數看不出來; 最後一個換行之後只有空白者不算未寫完
function chkEnd(lines, name) {
    let line = lines.length
    let text = lines[line - 1]
    if (text.trim() !== '') {
        throw errParse({ line }, { name, line, text: strTruncate(text, 100), lineBreak: false })
    }
}


//parseText, 自文字頻道之輸出檔還原記錄之文字, 回傳{ text, count }; b為整檔之位元組(Buffer), nHead為標頭與欄名之列數
//執行檔於標頭後原樣寫出記錄之全部位元組, 再加一個換行(2026-12-23以真執行檔逐位元組確認), 故只去除末位元組, 文字自身之換行、空白與控制字元皆保留
//count為位元組數(標頭之sample_count即此數, 不是字元數); 以latin1分列則一個位元組恰為一個字元, 不因非UTF-8之位元組而改變數量
function parseText(b, nHead) {
    let raw = b.toString('latin1').split('\n').slice(nHead).join('\n').slice(0, -1)
    return { text: Buffer.from(raw, 'latin1').toString('utf8'), count: raw.length }
}


//readBytes, 讀檔為位元組, 結果之形狀同wsemi之檔案函數({ success }或{ error }), 供chkFsResult檢查
function readBytes(fp) {
    try {
        return { success: fs.readFileSync(fp) }
    }
    catch (err) {
        return { error: err }
    }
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


/**
 * 讀取miniSEED檔案，只能用於Windows作業系統
 *
 * 轉檔由mseed2ascii.exe(與相鄰之cygwin1.dll、cygz.dll)完成，這些外部執行檔不含於npm包，首次轉檔時經ensureBins自GitHub(釘選提交)或環境變數W_BIN_MIRROR之鏡像取得，以bin/manifest.json之SHA-256與大小逐檔校驗後存於快取(預設為套件根之bin-cache/，可由W_BIN_CACHE改位置)，之後自快取取得(亦校驗)；環境變數W_BIN_OFFLINE=1時不連網。取得失敗則reject字串，內含錯誤代碼(如E_OFFLINE_MISSING、E_HASH_MISMATCH)與原因，詳見README〈External executable〉
 *
 * 轉檔之暫存輸出夾建於作業系統暫存夾os.tmpdir()下(夾名為`${fdOutPre}<時間>-<亂數>`)，呼叫端之工作路徑內不會出現任何檔。轉檔成功且readWithData=true時刪除該夾；失敗時保留該夾供查找，reject之訊息末行附其絕對路徑(`output folder kept for inspection: <路徑>`)
 *
 * 轉檔子行程由wsemi之execProcess(spawn模式)啟動，以其cwd選項指向輸出夾(mseed2ascii之輸出檔寫在工作路徑)，不改本行程之process.cwd()，故多個轉換可併發。無輸出檔時之reject字串依來源為：離開碼非0為`code[N]:\n輸出`，無法啟動為`spawn[錯誤碼]:\noperation failed (code 錯誤碼)`(wsemi 1.9.66起帶錯誤碼之原生錯誤改為此固定詞彙，不再帶原生訊息原文；輸出夾於啟動前已不存在時為`spawn[ENOENT]:\ninvalid cwd: must be an existing folder`，wsemi 1.9.70起該訊息不帶cwd路徑)，離開碼為0而無輸出檔(如輸入非miniSEED)為mseed2ascii之輸出訊息
 *
 * @param {String} fp 輸入檔案路徑字串，指向檔案之連結亦可(讀取其所指之檔)；資料夾、懸空連結、不存在或含NUL者reject 'fp is not a file'
 * @param {Object} [opt={}] 輸入設定物件，須為一般物件，只讀其自有屬性，每鍵只讀一次，預設{}；給了而非一般物件(字串、陣列、類別實例等)則reject 'invalid opt: must be a readable object'
 * @param {String} [opt.fdOutPre='_'] 輸入暫存輸出夾之夾名前綴字串，預設'_'；為相對名稱時夾建於os.tmpdir()下，給絕對路徑則於該處建立；undefined與null視為未給，給了而非字串或為空字串則reject 'invalid opt.fdOutPre: must be a non-empty string'，含NUL則reject 'invalid opt.fdOutPre: must not contain a NUL character'，皆先於取得執行檔與建立任何夾
 * @param {Boolean} [opt.readWithData=true] 輸入是否讀取輸出檔數據布林值，預設true；為false時保留輸出夾，回傳之各項path為輸出檔位置，由呼叫端自行刪除；給了而非布林值則取預設
 * @param {Boolean} [opt.logDetail=false] 輸入診斷是否於主控台輸出細節布林值，須為true才生效，預設false；診斷用於複製輸入檔失敗、輸入副本不存在、執行檔回報錯誤但仍有輸出檔、列舉輸出夾失敗、讀輸出檔失敗、輸出檔有非數字之資料列或資料量與sample_count不符、刪除輸出夾失敗，預設只輸出固定標籤與安全摘要(step、errType、errCode、line、expected、actual)，不含路徑、執行檔之輸出與輸出檔之內容；為true時改輸出細節(原錯誤、執行檔之輸出或該資料列之原文，可能含路徑)
 * @param {Function} [opt.funLog=null] 輸入診斷輸出函數，格式為(label, safe, detail)=>{}，給予時診斷只交給它而不寫主控台，label為固定標籤，safe為安全摘要，detail為細節；opt.debug之警告亦交給它，格式為(msg, { fn, reason, key })=>{}；給了而非函數則視為未給
 * @param {Boolean} [opt.debug=false] 輸入是否於opt.readWithData給了而無效時警告布林值，須為true才生效，預設false；未給opt.funLog時以console.warn輸出
 * @returns {Promise} 回傳Promise，resolve回傳陣列，每個輸出檔一項{ name, path, data }，data為{ heads, records, text }(readWithData=false時data為null)。數字頻道之records為數字陣列，浮點資料之NaN與正負無限大還原為NaN、Infinity、-Infinity(JSON.stringify會將三者轉為null)，text為空字串。文字頻道(heads.field_type為'ASCII'，記錄之encoding為0，如紀錄頻道)之records為空陣列，text為記錄之原文(含換行與控制字元)，以UTF-8解碼，非UTF-8之位元組成為U+FFFD而無法還原，需原位元組者以readWithData=false取得輸出檔自行讀取；此時heads.sample_count為位元組數，不是字元數。reject回傳錯誤訊息字串(輸出夾已建立後之錯誤，訊息末行附保留之輸出夾絕對路徑；輸出夾建立失敗為'can not create the output folder'，有系統錯誤碼者接' (code <錯誤碼>)'，不附輸出夾；讀輸出檔失敗以'can not read the output file'開頭；任一數字頻道之輸出檔有非數字之資料列，或任一輸出檔之資料量〔數字頻道為列數，文字頻道為位元組數〕與標頭之sample_count不符，則整個失敗，以'can not parse the output file'開頭)
 * @example
 * import wds from './src/WDataMseed.mjs'
 *
 * async function test() {
 *
 *     //fp
 *     let fp = './g.mseed'
 *
 *     //wds
 *     let r = await wds(fp)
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

    //fdOut, 建於作業系統暫存夾os.tmpdir()下(呼叫端之工作路徑不出現任何檔), 呼叫當下取值; fdOutPre為資料夾名前綴, 給絕對路徑時則於該處建立
    let fdOut = path.resolve(os.tmpdir(), `${fdOutPre}${now2strp()}-${genID(6)}`)
    // console.log('fdOut', fdOut)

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

    //fsCopyFile, 其來源只收檔案本身, 故fp為連結時先取其所指之檔
    let rc = null
    try {
        rc = fsCopyFile(fsIsFile(fp) ? fp : fs.realpathSync(fp), fpIn)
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
    if (size(rs) === 0) {
        return rejectKeep(errTemp || msgExe, fdOut) //因無輸出檔, errTemp(或離開碼為0但無輸出檔時mseed2ascii之輸出訊息)可假設為錯誤訊息使用reject會傳並跳出, 且不刪除fdOut資料夾與其內輸入或可能之輸出檔, 供查找偵測之用, 訊息附fdOut之絕對路徑
    }

    //執行檔回報錯誤而仍有輸出檔: 其訊息不會出現於回傳, 故輸出診斷(無輸出檔時已於上方隨reject帶出, 不重複)
    if (errTemp !== null) {
        diag('[w-data-mseed] the converter reported an error but wrote output files', { step: 'exec', ...diag.brief(errTemp) }, () => errTemp)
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

        //fsReadText
        let c = chkFsResult(fsReadText(fp), 'can not read the output file')

        //lines
        let lines = c.split('\n')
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
        //另以位元組讀取: 已解碼之字串c遇非UTF-8之位元組即無法得知原位元組數
        if (field_type === 'ASCII') {
            let { text, count } = parseText(chkFsResult(readBytes(fp), 'can not read the output file'), 9)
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
        chkEnd(lines, name)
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

        //readData, 任一輸出檔讀取失敗、數字頻道有非數字之資料列或末列未寫完, 或資料量與標頭之sample_count不符, 即整個失敗, 並保留輸出夾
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
            if (err.parse) {
                diag('[w-data-mseed] can not parse the output file', { step: 'parse', ...err.parse.safe }, () => err.parse.detail)
            }
            else {
                diag('[w-data-mseed] can not read the output file', { step: 'read', ...diag.brief(err) }, () => err)
            }
            return rejectKeep(err.message, fdOut)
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
