import fs from 'fs'
import os from 'os'
import path from 'path'
import util from 'util'
import cp from 'child_process'
import assert from 'assert/strict'
import { EventEmitter } from 'events'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import wds from '../src/WDataMseed.mjs'
import { setBinEnv } from './tools/binEnv.mjs'
import netGuard from './tools/netGuard.mjs'
import { makeRecord as record } from './tools/makeRecord.mjs'


function isWindows() {
    return process.platform === 'win32'
}


//規格對應(規則帳本R-OPT選項讀取、R-DIAG診斷輸出、R-RUN、R-ROWS):
//  O1. fdOutPre給了而無效即拒(字串reject), 先於取得執行檔與建立任何夾; undefined、null為未給
//  O2. 其餘鍵無效取預設; opt給了而非一般物件即拒; 只讀自有屬性, 每鍵只讀一次, 業務鍵先於debug與診斷鍵
//  D1. 預設只輸出固定標籤與安全摘要, 不含路徑、原錯誤與執行檔原文; logDetail恰為true輸出細節; funLog取代主控台
//  D2. 執行檔之診斷只在仍有輸出檔時輸出(無輸出檔時reject字串已帶同一訊息); 回報錯誤而仍有輸出檔者以固定字串reject, 執行檔之訊息只在細節
//  F1. 輸出夾建立失敗、讀輸出檔失敗皆以字串reject; 前者不附保留夾, 後者附且夾存在; 清理失敗仍resolve
//  L1. fp可為指向檔案之連結
//  T1. 文字頻道(field_type恰為ASCII): records為空陣列, text為記錄之原文(只去除執行檔所加之末位換行), 內容全是數字者亦同; 數字頻道與不明之field_type之text為空字串
//  T2. 文字以UTF-8解碼, 非UTF-8之位元組成為U+FFFD; 文字頻道不影響同檔之數字頻道
//  C1. 資料量須等於標頭之sample_count(須為非負整數; 數字頻道為列數, 文字頻道為位元組數), 不符即整檔失敗: 固定字串加保留夾, 診斷摘要只有應有與實際之數量, sample_count之原文(截斷)只在細節
//  P1. 資料列還原(R-ROWS; 只適用於數字頻道): 有效數字照舊轉為Number; 執行檔對浮點資料寫出之nan、-nan、inf、-inf還原為NaN、NaN、Infinity、-Infinity, 進位後超出範圍之最大值還原為正負Number.MAX_VALUE
//  P2. 其餘非數字列(含資料中間之空行)整檔失敗: 固定字串加保留夾, 診斷摘要只有列號, 原文(截斷)只在細節; 檔尾空行不算資料列
//  P3. 數字頻道之輸出檔須以換行結尾, 否則末列未寫完(可能少了末幾位數字而仍是數字): 整檔失敗, 診斷摘要只有列號; 非數字列與列數不符先報
//  P4. 文字頻道之輸出檔末位元組須為執行檔所加之換行, 否則檔尾被截或標頭不完整: 整檔失敗, 形式同P3; 標頭之後有位元組者先於位元組數不符, 末位元組為換行而位元組數(含該換行)恰為sample_count者, 該換行屬文字自身, 亦為缺漏
//  G1. 每個輸出檔只讀一次; 位元組數逾Node單一字串之長度上限者於讀取之前即以固定字串reject
describe(`WDataMseed (options and diagnostics)`, function() {
    this.timeout(60000)

    //check
    if (!isWindows()) {
        return
    }

    let env = null
    let guard = null
    let fdt = ''
    let fdTmp = ''
    let fpIn = ''
    let bkTmp = { TEMP: process.env.TEMP, TMP: process.env.TMP }
    let spawnOri = cp.spawn
    let nSpawn = 0

    //wrote, 執行檔每寫完一個輸出檔所印之一列
    let wrote = (n = 1) => 'Wrote 2 samples for A\n'.repeat(n)

    //MARK, 注入之原生錯誤與執行檔輸出所帶之字樣, 預設輸出不得出現
    let MARK = 'raw-text-of-the-origin'

    //csvOf, 依執行檔之格式組輸出檔內容: 標頭8列、欄名1列、資料列, 末列後有換行(tail)
    let csvOf = (rows, tail = '\n') => ['# dataset: GeoCSV 2.0', '# delimiter: ,', '# SID: A', `# sample_count: ${rows.length}`, '# sample_rate_hz: 200', '# start_time: t', '# field_unit: Counts', '# field_type: FLOAT', 'Sample', ...rows].join('\n') + tail
    let csv = csvOf(['1.5', '-2'])
    let resOk = [{
        name: 'o.csv',
        path: null,
        data: {
            heads: { dataset: 'GeoCSV 2.0', SID: 'A', sample_count: '2', sample_rate_hz: '200', start_time: 't', field_unit: 'Counts', field_type: 'FLOAT' },
            records: [1.5, -2],
            text: '',
        },
    }]

    //setHead, 改輸出檔內容中標頭一欄之值
    let setHead = (c, key, v) => c.replace(new RegExp(`# ${key}: .*`), () => `# ${key}: ${v}`)

    //textOf, 依執行檔之格式組文字頻道之輸出檔內容(Buffer): 標頭之sample_count為位元組數, 資料區為原位元組加一個換行
    let textOf = (data, count = Buffer.from(data).length) => Buffer.concat([Buffer.from(setHead(setHead(csvOf([]), 'field_type', 'ASCII'), 'sample_count', count)), Buffer.from(data), Buffer.from('\n')])

    //fake, 假子行程: fn(cwd)佈置輸出夾並回傳{ code, text }
    let fake = (fn) => {
        cp.spawn = (prog, args, opt) => {
            nSpawn++
            let ee = new EventEmitter()
            ee.stdout = new EventEmitter()
            ee.stderr = new EventEmitter()
            setImmediate(() => {
                let r = fn(opt.cwd)
                ee.stderr.emit('data', Buffer.from(r.text))
                ee.emit('close', r.code)
            })
            return ee
        }
    }
    let writeOk = (cwd) => {
        fs.writeFileSync(path.join(cwd, 'o.csv'), csv)
        return { code: 0, text: wrote() }
    }

    //fakeFiles, 假子行程寫出指定之輸出檔{ 檔名: 內容 }
    let fakeFiles = (files) => fake((cwd) => {
        for (let [name, c] of Object.entries(files)) {
            fs.writeFileSync(path.join(cwd, name), c)
        }
        return { code: 0, text: wrote(Object.keys(files).length) }
    })

    //native, 模擬帶路徑之Node原生錯誤
    let native = (code, p) => Object.assign(new Error(`${code}: ${MARK}, op '${p}'`), { errno: -1, syscall: 'op', code, path: p })

    //run, 呼叫被測函數並攔截console之全部方法, 回傳{ ok, v, logs }
    let run = async (fp, opt) => {
        let ks = Object.keys(console).filter((k) => typeof console[k] === 'function')
        let bk = {}
        let logs = []
        for (let k of ks) {
            bk[k] = console[k]
            console[k] = (...a) => {
                logs.push([k, ...a])
            }
        }
        try {
            return await wds(fp, opt)
                .then((v) => ({ ok: true, v, logs }), (v) => ({ ok: false, v, logs }))
        }
        finally {
            for (let k of ks) {
                console[k] = bk[k]
            }
        }
    }
    let kept = () => fs.readdirSync(fdTmp).map((v) => path.join(fdTmp, v))

    before(function() {
        guard = netGuard() //攔下連往非迴路位址之連線, 各案末斷言為0次
        env = setBinEnv('WDataMseedDiag')
        fdt = env.fdt
        fdTmp = path.join(fdt, 'os-tmp')
        fs.mkdirSync(fdTmp, { recursive: true })
        fpIn = path.join(fdt, 'in.mseed')
        fs.writeFileSync(fpIn, fs.readFileSync(path.resolve('./test/g.mseed')).subarray(0, 200 * 512))
        process.env.TEMP = fdTmp
        process.env.TMP = fdTmp
        assert.equal(path.resolve(os.tmpdir()).toLowerCase(), fdTmp.toLowerCase()) //前提: 輸出夾落在專用夾
        return wds.ensureBins() //先取得執行檔, 其後對fs之暫改不影響快取
    })

    after(function() {
        for (let k of Object.keys(bkTmp)) {
            if (bkTmp[k] === undefined) {
                delete process.env[k]
            }
            else {
                process.env[k] = bkTmp[k]
            }
        }
        env.restore()
        guard.restore()
    })

    beforeEach(function() {
        nSpawn = 0
        fake(writeOk)
    })

    afterEach(function() {
        cp.spawn = spawnOri
        for (let fd of kept()) {
            fs.rmSync(fd, { recursive: true, force: true })
        }
        assert.deepEqual(guard.hits.splice(0), [])
    })

    //patchFs, 暫改fs之一個方法, 只對hit(p)為true之路徑執行fn, 回傳{ n, restore }, n為命中次數
    let patchFs = (name, hit, fn) => {
        let ori = fs[name]
        let c = { n: 0 }
        fs[name] = function(...a) {
            if (hit(String(a[0]), String(a[1]))) {
                c.n++
                return fn(...a)
            }
            return ori.apply(this, a)
        }
        c.restore = () => {
            fs[name] = ori
        }
        return c
    }
    //patchSize, 使輸出檔o.csv之大小(statSync)看似為n, 其餘屬性與內容不變
    let patchSize = (n) => {
        let ori = fs.statSync
        return patchFs('statSync', (p) => path.basename(p) === 'o.csv', (...a) => Object.assign(ori.apply(fs, a), { size: n }))
    }
    let inTmp = (p) => path.dirname(path.resolve(p)).toLowerCase() === fdTmp.toLowerCase()

    //各失敗階段: setup佈置並回傳patchFs之結果(無則null), res為預期結果, label與safe為預期之診斷(null為不輸出), detail檢查細節
    let isNative = (code) => (d) => {
        assert.equal(d.code, code)
        assert.equal(d.message.includes(MARK), true, d.message) //細節為原錯誤, 非固定詞彙
    }
    let stages = [
        {
            name: 'copy',
            setup: () => patchFs('copyFileSync', (a, b) => path.basename(b) === 'temp.mseed', (a) => {
                throw native('EACCES', a)
            }),
            rejectHead: 'fsCopyFile error',
            label: '[w-data-mseed] can not copy the input file',
            safe: { step: 'copy', errType: 'Error', errCode: 'EACCES' },
            detail: isNative('EACCES'),
        },
        {
            name: 'input',
            setup: () => patchFs('copyFileSync', (a, b) => path.basename(b) === 'temp.mseed', () => {}),
            rejectHead: 'fpIn is not file',
            label: '[w-data-mseed] can not find the copied input file',
            safe: { step: 'input' },
            detail: (d) => assert.deepEqual(d, { fpIn: path.join(kept()[0], 'temp.mseed') }),
        },
        {
            name: 'exec with output',
            setup: () => fake((cwd) => {
                writeOk(cwd)
                return { code: 1, text: `Error reading ${cwd}\\temp.mseed ${MARK}` }
            }),
            rejectHead: 'the converter reported an error, the output files may be incomplete\n',
            label: '[w-data-mseed] the converter reported an error but wrote output files',
            safe: { step: 'exec', errType: 'string' },
            detail: (d) => assert.equal(/^code\[1\]:\nError reading .+\\temp\.mseed raw-text-of-the-origin$/.test(d), true, d),
        },
        {
            name: 'exec without output',
            setup: () => fake((cwd) => ({ code: 1, text: `Error reading ${cwd}\\temp.mseed ${MARK}` })),
            rejectHead: 'code[1]:\nError reading ',
            label: null,
        },
        {
            name: 'exec with output, an error with exit code 0',
            setup: () => fake((cwd) => {
                writeOk(cwd)
                return { code: 0, text: `Error adding entry data for ${MARK} to output file\n` }
            }),
            rejectHead: 'the converter reported an error, the output files may be incomplete\n',
            label: '[w-data-mseed] the converter reported an error but wrote output files',
            safe: { step: 'exec', errType: 'string' },
            detail: (d) => assert.equal(d.trimEnd(), `Error adding entry data for ${MARK} to output file`),
        },
        {
            name: 'warn',
            setup: () => fake((cwd) => ({ ...writeOk(cwd), text: `${MARK}: Warning: a\r\n${wrote()}\n   b ${cwd}\n` })),
            label: '[w-data-mseed] the converter reported a warning',
            safe: { step: 'warn' },
            detail: (d) => assert.equal(/^raw-text-of-the-origin: Warning: a\n {3}b .+$/.test(d), true, d),
        },
        {
            name: 'overwrite',
            setup: () => fake((cwd) => ({ ...writeOk(cwd), text: wrote(2) })),
            rejectHead: 'some parts of a channel start at the same time and their output files overwrote each other\n',
            label: '[w-data-mseed] the converter wrote fewer output files than it reported',
            safe: { step: 'overwrite', expected: 2, actual: 1 },
            detail: (d) => assert.deepEqual(d, { SIDs: ['A', 'A'], names: ['o.csv'] }),
        },
        {
            name: 'overwrite, letter case',
            setup: () => fake((cwd) => ({ ...writeOk(cwd), text: 'Wrote 2 samples for A\nWrote 2 samples for a\n' })),
            rejectHead: 'some channels differ only in letter case and their output files overwrote each other\n',
            label: '[w-data-mseed] the converter wrote fewer output files than it reported',
            safe: { step: 'overwrite', expected: 2, actual: 1 },
            detail: (d) => assert.deepEqual(d, { SIDs: ['A', 'a'], names: ['o.csv'] }),
        },
        {
            name: 'scan',
            setup: () => patchFs('openSync', (p) => path.basename(p) === 'temp.mseed', (p) => {
                throw native('EACCES', p)
            }),
            label: '[w-data-mseed] can not check the input file',
            safe: { step: 'scan', errType: 'Error', errCode: 'EACCES' },
            detail: isNative('EACCES'),
        },
        {
            name: 'list',
            setup: () => patchFs('readdirSync', inTmp, (p) => {
                throw native('EACCES', p)
            }),
            rejectHead: 'Wrote 2 samples for A',
            label: '[w-data-mseed] can not list the output folder',
            safe: { step: 'list', errType: 'Error', errCode: 'EACCES' },
            detail: (d) => assert.equal(d.code, 'EACCES'),
        },
        {
            name: 'read a folder',
            setup: () => fake((cwd) => {
                fs.mkdirSync(path.join(cwd, 'o.csv'))
                return { code: 0, text: wrote() }
            }),
            rejectHead: 'can not read the output file\n',
            label: '[w-data-mseed] can not read the output file',
            safe: { step: 'read', errType: 'Error', errCode: 'EISDIR' },
            detail: (d) => assert.deepEqual([d.code, /^EISDIR: /.test(d.message)], ['EISDIR', true], d.message),
        },
        {
            name: 'read without permission',
            setup: () => patchFs('readFileSync', (p) => path.basename(p) === 'o.csv', (p) => {
                throw native('EACCES', p)
            }),
            rejectHead: 'can not read the output file\n',
            label: '[w-data-mseed] can not read the output file',
            safe: { step: 'read', errType: 'Error', errCode: 'EACCES' },
            detail: isNative('EACCES'),
        },
        {
            name: 'read, too large',
            setup: () => patchSize(2 ** 29 - 23),
            rejectHead: 'the output file is too large to read, set opt.readWithData to false\n',
            label: '[w-data-mseed] the output file is too large to read',
            safe: { step: 'read', expected: 2 ** 29 - 24, actual: 2 ** 29 - 23 },
            detail: (d) => assert.deepEqual(d, { name: 'o.csv', size: 2 ** 29 - 23 }),
        },
        {
            name: 'parse',
            setup: () => fakeFiles({ 'o.csv': csvOf(['1.5', `${MARK} 12`, '-2']) }),
            rejectHead: 'can not parse the output file\n',
            label: '[w-data-mseed] can not parse the output file',
            safe: { step: 'parse', line: 11 },
            detail: (d) => assert.deepEqual(d, { name: 'o.csv', line: 11, text: `${MARK} 12` }),
        },
        {
            name: 'parse, number of rows',
            setup: () => fakeFiles({ 'o.csv': setHead(csv, 'sample_count', MARK) }),
            rejectHead: 'can not parse the output file\n',
            label: '[w-data-mseed] can not parse the output file',
            safe: { step: 'parse', expected: null, actual: 2 },
            detail: (d) => assert.deepEqual(d, { name: 'o.csv', sample_count: MARK, rows: 2 }),
        },
        {
            name: 'parse, number of bytes of a text channel',
            setup: () => fakeFiles({ 'o.csv': textOf(MARK, 5) }),
            rejectHead: 'can not parse the output file\n',
            label: '[w-data-mseed] can not parse the output file',
            safe: { step: 'parse', expected: 5, actual: MARK.length },
            detail: (d) => assert.deepEqual(d, { name: 'o.csv', sample_count: '5', bytes: MARK.length }),
        },
        {
            name: 'read the bytes of a text channel',
            setup: () => {
                fakeFiles({ 'o.csv': textOf(MARK) })
                return patchFs('readFileSync', (p) => path.basename(p) === 'o.csv', (p) => {
                    throw native('EACCES', p)
                })
            },
            rejectHead: 'can not read the output file\n',
            label: '[w-data-mseed] can not read the output file',
            safe: { step: 'read', errType: 'Error', errCode: 'EACCES' },
            detail: isNative('EACCES'),
        },
        {
            name: 'clean',
            setup: () => patchFs('rmSync', inTmp, (p) => {
                throw native('EBUSY', p)
            }),
            label: '[w-data-mseed] can not delete the output folder',
            safe: { step: 'clean', errType: 'Error', errCode: 'EBUSY' },
            detail: (d) => {
                assert.deepEqual(Object.keys(d), ['fdOut', 'err'])
                assert.equal(d.fdOut, kept()[0]) //可據以找到未刪之夾
                isNative('EBUSY')(d.err)
            },
        },
    ]

    //stage, 於該階段失敗之情境下執行, 檢查結果與輸出夾後回傳logs
    let stage = async (st, opt) => {
        let c = st.setup()
        let r = null
        try {
            r = await run(fpIn, opt)
        }
        finally {
            if (c) {
                c.restore()
            }
        }
        if (c) {
            assert.equal(c.n >= 1, true, 'injection must be hit')
        }
        if (st.rejectHead === undefined) {
            assert.equal(r.ok, true, String(r.v))
            assert.deepEqual(r.v, resOk)
            assert.equal(kept().length, st.name === 'clean' ? 1 : 0)
        }
        else {
            assert.equal(r.ok, false)
            assert.equal(typeof r.v, 'string') //reject一律為字串
            assert.equal(r.v.startsWith(st.rejectHead), true, r.v)
            assert.equal(kept().length, 1)
            assert.equal(r.v.split('\n').pop(), `output folder kept for inspection: ${kept()[0]}`) //末行之夾確實存在
        }
        return r
    }

    for (let st of stages) {

        for (let [nameOpt, opt] of [
            ['no diagnostic option', {}],
            ['invalid diagnostic options', { logDetail: 'true', funLog: 1 }],
        ]) {
            it(`stage[${st.name}]: ${nameOpt} prints ${st.label === null ? 'nothing' : 'only the fixed label and the safe summary'}`, async function() {
                let r = await stage(st, opt)
                assert.deepEqual(r.logs, st.label === null ? [] : [['log', st.label, st.safe]])
                let text = r.logs.map((v) => util.inspect(v, { depth: 9 })).join('\n')
                for (let s of [fdTmp, path.basename(fdt), 'temp.mseed', 'o.csv', MARK]) {
                    assert.equal(text.includes(s), false, text)
                }
            })
        }

        it(`stage[${st.name}]: logDetail=true prints ${st.label === null ? 'nothing' : 'the label and the detail'}`, async function() {
            let r = await stage(st, { logDetail: true })
            if (st.label === null) {
                assert.deepEqual(r.logs, [])
                return
            }
            assert.equal(r.logs.length, 1)
            let [m, label, detail, ...rest] = r.logs[0]
            assert.deepEqual([m, label, rest], ['log', st.label, []])
            st.detail(detail)
        })

        it(`stage[${st.name}]: funLog ${st.label === null ? 'is not called' : 'receives the label, the summary and the detail'} and nothing is printed`, async function() {
            let calls = []
            let r = await stage(st, {
                funLog: (...a) => {
                    calls.push(a)
                },
            })
            assert.deepEqual(r.logs, [])
            if (st.label === null) {
                assert.deepEqual(calls, [])
                return
            }
            assert.equal(calls.length, 1)
            assert.deepEqual(calls[0].slice(0, 2), [st.label, st.safe])
            assert.equal(calls[0].length, 3)
            st.detail(calls[0][2])
        })

    }

    it(`prints nothing and calls no funLog when the conversion succeeds`, async function() {
        let calls = []
        for (let opt of [undefined, null, {}, { logDetail: true }, { funLog: (...a) => calls.push(a) }]) {
            let r = await run(fpIn, opt)
            assert.equal(r.ok, true, String(r.v))
            assert.deepEqual(r.v, resOk)
            assert.deepEqual(r.logs, [])
        }
        assert.deepEqual(calls, [])
        assert.deepEqual(kept(), [])
    })

    //records, 以假子行程寫出含指定資料列之輸出檔, 斷言成功且無診斷、輸出夾已刪, 回傳records
    let records = async (rows, tail) => {
        fakeFiles({ 'o.csv': csvOf(rows, tail) })
        let r = await run(fpIn, {})
        assert.deepEqual([r.ok, r.logs], [true, []], String(r.v))
        assert.deepEqual(kept(), [])
        assert.deepEqual([Object.keys(r.v[0].data), r.v[0].data.text], [['heads', 'records', 'text'], ''])
        return r.v[0].data.records
    }

    for (let [row, v] of [
        ['nan', NaN],
        ['-nan', NaN],
        ['inf', Infinity],
        ['-inf', -Infinity],
        ['1.797693135e+308', Number.MAX_VALUE],
        ['-1.797693135e+308', -Number.MAX_VALUE],
    ]) {
        it(`restores a row written as '${row}' to ${v}`, async function() {
            assert.deepEqual(await records(['1.5', row, '-2']), [1.5, v, -2])
            assert.deepEqual(await records([row]), [v])
        })
    }

    it(`converts numeric rows to the same numbers as before, including -0, the smallest and the largest values`, async function() {
        let rows = ['0', '-0', '1.4012985e-45', '4.940656458e-324', '-4.940656458e-324', '1.797693134e+308', '3.4028235e+38', '123456789.1', '-1e+22', '2147483647', '-2147483648', '-0.1404322083', ' 7 ']
        assert.deepEqual(await records(rows), [0, -0, 1.4012985e-45, 5e-324, -5e-324, 1.797693134e+308, 3.4028235e+38, 123456789.1, -1e+22, 2147483647, -2147483648, -0.1404322083, 7])
    })

    it(`does not count blank lines at the end of the file as rows`, async function() {
        for (let tail of ['\n', '\n\n', '\n \n\t\n', '\r\n', '\r\n\r\n']) {
            assert.deepEqual(await records(['1.5', '-2'], tail), [1.5, -2], JSON.stringify(tail))
        }
        for (let tail of ['\n', '\n\n\n']) {
            assert.deepEqual(await records([], tail), [], JSON.stringify(tail))
        }
    })

    for (let [name, row] of [
        ['a text', 'abc'],
        ['a blank line between rows', ''],
        ['a line of blanks between rows', '  '],
        ['0x10', '0x10'],
        ['1e400', '1e400'],
        ['1e-400', '1e-400'],
        ['1,2', '1,2'],
        ['1.5 2', '1.5 2'],
        ['NaN', 'NaN'],
        ['Infinity', 'Infinity'],
        ['INF', 'INF'],
        ['+inf', '+inf'],
        ['1.#QNAN', '1.#QNAN'],
    ]) {
        it(`rejects the whole file when a row is not a number: ${name}`, async function() {
            for (let [rows, line] of [[['1.5', row, '-2'], 11], [[row, '1.5'], 10]]) {
                fakeFiles({ 'o.csv': csvOf(rows) })
                let calls = []
                let r = await run(fpIn, { funLog: (...a) => calls.push(a) })
                let [fd, ...others] = kept()
                assert.deepEqual([r.ok, r.v, r.logs, others], [false, `can not parse the output file\noutput folder kept for inspection: ${fd}`, [], []])
                assert.equal(fs.readFileSync(path.join(fd, 'o.csv'), 'utf8'), csvOf(rows)) //保留之夾內為原輸出檔, 列號可對照

                //摘要只有列號, 該列原文只在細節
                assert.deepEqual(calls, [['[w-data-mseed] can not parse the output file', { step: 'parse', line }, { name: 'o.csv', line, text: row }]])
                assert.equal(csvOf(rows).split('\n')[line - 1], row)
                fs.rmSync(fd, { recursive: true, force: true })
            }
        })
    }

    it(`reports the first row which is not a number, with the name of its output file and the text cut to 100 characters`, async function() {
        let long = MARK.padEnd(300, 'x')
        fakeFiles({ 'a.csv': csvOf(['1', 'nan']), 'b.csv': csvOf(['1', '2', long, 'abc']), 'c.csv': csvOf(['abc']) })
        let calls = []
        let r = await run(fpIn, { funLog: (...a) => calls.push(a) })
        assert.deepEqual([r.ok, r.v], [false, `can not parse the output file\noutput folder kept for inspection: ${kept()[0]}`])
        assert.deepEqual(calls.map((v) => v.slice(1)), [[{ step: 'parse', line: 12 }, { name: 'b.csv', line: 12, text: `${long.slice(0, 100)}...` }]])
        assert.deepEqual(fs.readdirSync(kept()[0]).sort(), ['a.csv', 'b.csv', 'c.csv'])
    })

    it(`gives the same heads and rows for an output file with CRLF line ends or blanks around its lines`, async function() {
        for (let c of [csv.replaceAll('\n', '\r\n'), csv.replaceAll('\n', ' \n '), ` ${csv}`]) {
            fakeFiles({ 'o.csv': c })
            let r = await run(fpIn, {})
            assert.deepEqual([r.ok, r.v, r.logs], [true, resOk, []], JSON.stringify(c))
        }
    })

    //rejectCount, 以假子行程寫出內容c之輸出檔, 斷言因資料量與sample_count不符而整檔失敗: 訊息全文、保留夾之內容、主控台0行、摘要與細節
    let rejectCount = async (c, safe, detail) => {
        fakeFiles({ 'o.csv': c })
        let calls = []
        let r = await run(fpIn, { funLog: (...a) => calls.push(a) })
        let [fd, ...others] = kept()
        assert.deepEqual([r.ok, r.v, r.logs, others], [false, `can not parse the output file\noutput folder kept for inspection: ${fd}`, [], []])
        assert.deepEqual(fs.readFileSync(path.join(fd, 'o.csv')), Buffer.from(c))
        assert.deepEqual(calls, [['[w-data-mseed] can not parse the output file', { step: 'parse', ...safe }, { name: 'o.csv', ...detail }]])
        fs.rmSync(fd, { recursive: true, force: true })
    }

    for (let [name, rows, count, expected] of [
        ['one row more', ['1', '2', 'nan'], '2', 2],
        ['one row less', ['1'], '2', 2],
        ['no row', [], '2', 2],
        ['rows although sample_count is 0', ['1'], '0', 0],
        ['sample_count is a text', ['1', '2'], MARK, null],
        ['sample_count is empty', ['1', '2'], '', null],
        ['sample_count is empty and there is no row', [], '', null],
        ['sample_count is negative', ['1', '2'], '-2', null],
        ['sample_count is a decimal', ['1', '2'], '2.5', null],
        ['sample_count is written with decimals', ['1', '2'], '2.0', null],
        ['sample_count has a number and a text', ['1', '2'], '2 x', null],
        ['sample_count has a text and a number', ['1', '2'], 'x 2', null],
    ]) {
        it(`rejects the whole file when the number of rows of a numeric channel differs from sample_count: ${name}`, async function() {
            let sample_count = count === '' ? '# sample_count:' : count //標頭該欄無值時, heads所得為整段欄名(既有行為)
            await rejectCount(setHead(csvOf(rows), 'sample_count', count), { expected, actual: rows.length }, { sample_count, rows: rows.length })
        })
    }

    it(`cuts a long sample_count to 100 characters in the detail`, async function() {
        let long = MARK.padEnd(300, 'x')
        await rejectCount(setHead(csv, 'sample_count', long), { expected: null, actual: 2 }, { sample_count: `${long.slice(0, 100)}...`, rows: 2 })
    })

    it(`rejects an output file cut within its header, at any line`, async function() {
        let ls = csv.split('\n')
        for (let n = 0; n <= 9; n++) {
            let c = ls.slice(0, n).join('\n')
            let sample_count = n >= 4 ? '2' : ''
            await rejectCount(c, { expected: n >= 4 ? 2 : null, actual: 0 }, { sample_count, rows: 0 })
        }

        //文字頻道: 標頭8列俱在而無資料區
        for (let n of [8, 9]) {
            await rejectCount(textOf('abc').toString().split('\n').slice(0, n).join('\n'), { expected: 3, actual: 0 }, { sample_count: '3', bytes: 0 })
        }
    })

    //末列未寫完: 列數與sample_count相符且末列仍是數字, 只有檔尾沒有換行可以看出
    for (let [name, rows, tail, line, text] of [
        ['the last row lost its last digits', ['123.456', '789.1'], '', 11, '789.1'],
        ['the only row', ['12'], '', 10, '12'],
        ['a carriage return without a line feed', ['1', '2'], '\r', 11, '2\r'],
        ['no row and no line break after the column name', [], '', 9, 'Sample'],
        ['a long last row', ['1', '2'.padEnd(150, '0')], '', 11, `${'2'.padEnd(100, '0')}...`],
    ]) {
        it(`rejects the whole file when the output file of a numeric channel does not end with a line break: ${name}`, async function() {
            await rejectCount(csvOf(rows, tail), { line }, { line, text, lineBreak: false })
        })
    }

    it(`reports a row which is not a number, then the number of rows, before the missing line break`, async function() {
        await rejectCount(csvOf(['1', '-'], ''), { line: 11 }, { line: 11, text: '-' })
        await rejectCount(setHead(csvOf(['1', '2'], ''), 'sample_count', '3'), { expected: 3, actual: 2 }, { sample_count: '3', rows: 2 })
    })

    it(`reports the row which is not a number when the number of rows differs too`, async function() {
        await rejectCount(csvOf(['1', 'abc']).replace('sample_count: 2', 'sample_count: 7'), { line: 11 }, { line: 11, text: 'abc' })
    })

    it(`treats an unknown field_type as a numeric channel`, async function() {
        for (let v of ['INTEGER', 'DOUBLE', 'ascii', 'Ascii', 'ASCII2', 'datetime, ASCII']) {
            fakeFiles({ 'o.csv': setHead(csv, 'field_type', v) })
            let r = await run(fpIn, {})
            assert.deepEqual([r.ok, r.v, r.logs], [true, [{ ...resOk[0], data: { ...resOk[0].data, heads: { ...resOk[0].data.heads, field_type: v } } }], []], v)
            await rejectCount(setHead(csvOf(['1', 'abc']), 'field_type', v), { line: 11 }, { line: 11, text: 'abc' })
            await rejectCount(setHead(setHead(csv, 'field_type', v), 'sample_count', 3), { expected: 3, actual: 2 }, { sample_count: '3', rows: 2 })
        }
    })

    //texts, 文字頻道之內容: 換行(含開頭、連續、末尾者)、空白、控制字元、NUL、多位元組字元、看似數字或標頭者
    let texts = ['Log line 1', '12345', '1\n2\n3', 'nan', 'a\nb', 'a\nb\n', 'a\n\n\n', '\n', '\n\na', 'a\r\nb\r\n', 'a\rb\r', '  a \t ', 'a\0b\0\0', 'a\x1ab\x07', '溫度 23°C é 😀\n第2列', '\ufeffabc', '\ufffd', '# sample_count: 9\n# field_type: FLOAT\nSample\n1\n2']

    it(`gives the text of a text channel as it is, without records`, async function() {
        for (let t of texts) {
            fakeFiles({ 'o.csv': textOf(t) })
            let r = await run(fpIn, {})
            let heads = { ...resOk[0].data.heads, sample_count: String(Buffer.byteLength(t)), field_type: 'ASCII' }
            assert.deepEqual([r.ok, r.v, r.logs, kept()], [true, [{ name: 'o.csv', path: null, data: { heads, records: [], text: t } }], [], []], JSON.stringify(t))
            assert.deepEqual(Object.keys(r.v[0].data), ['heads', 'records', 'text'])
        }
    })

    for (let [name, c, expected, actual] of [
        ['two bytes less', textOf('abc', 5), 5, 3],
        ['one byte more', textOf('abc', 2), 2, 3],
        ['two bytes less, and the text ends with a line break', textOf('a\nb\n', 6), 6, 4],
        ['no byte', textOf('abc').subarray(0, -4), 3, 0],
        ['sample_count is the number of characters but not of bytes', textOf('溫度', 2), 2, 6],
        ['sample_count is negative', textOf('abc', -3), null, 3],
        ['sample_count is a text', textOf('abc', MARK), null, 3],
    ]) {
        it(`rejects the whole file when the number of bytes of a text channel differs from sample_count: ${name}`, async function() {
            await rejectCount(c, { expected, actual }, { sample_count: /# sample_count: (.*)/.exec(c.toString())[1], bytes: actual })
        })
    }

    //文字頻道: 末位元組不是執行檔所加之換行, 不論位元組數是否相符
    for (let [name, c, line, text] of [
        ['the line break of the converter is replaced', Buffer.concat([textOf('abc').subarray(0, -1), Buffer.from(' ')]), 10, 'abc '],
        ['a text of several lines', Buffer.concat([textOf('a\nb').subarray(0, -1), Buffer.from('x')]), 11, 'bx'],
        ['the file ends after the column name', textOf('', 0).subarray(0, -1), 10, ''],
        ['the file ends within the column name', textOf('', 0).subarray(0, -3), 9, 'Sampl'],
        ['the text ends with a line break of its own', textOf('a\nb\n').subarray(0, -1), 12, ''],
        ['the text is a line break', textOf('\n').subarray(0, -1), 11, ''],
        ['as many bytes as sample_count, the last one a line break', textOf('abc', 4), 11, ''],
        ['the text is cut', textOf('abcdef').subarray(0, -4), 10, 'abc'],
        ['the text is cut and sample_count is a text', textOf('abcdef', MARK).subarray(0, -4), 10, 'abc'],
    ]) {
        it(`rejects the whole file when the output file of a text channel does not end with the line break of the converter: ${name}`, async function() {
            await rejectCount(c, { line }, { line, text, lineBreak: false })
        })
    }

    it(`rejects a text channel cut at any byte of its text`, async function() {
        let t = '\na\n\nb\n\n'
        let c = textOf(t)
        let nHead = c.length - t.length - 1
        for (let n = nHead; n < c.length; n++) {
            fakeFiles({ 'o.csv': c.subarray(0, n) })
            let calls = []
            let r = await run(fpIn, { funLog: (...a) => calls.push(a) })
            assert.deepEqual([r.ok, calls.length], [false, 1], String(n))

            //截於文字中之換行之後者, 由位元組看不出與較短之文字有何不同, 回報位元組數不符
            let isCount = n === nHead || (n < c.length - 1 && t[n - nHead - 1] === '\n')
            assert.deepEqual([calls[0][2].lineBreak, calls[0][1].expected], isCount ? [undefined, t.length] : [false, undefined], String(n))
            fs.rmSync(kept()[0], { recursive: true, force: true })
        }
    })

    it(`does not parse the output files when readWithData=false`, async function() {
        fakeFiles({ 'o.csv': csvOf(['abc']) })
        let r = await run(fpIn, { readWithData: false })
        assert.deepEqual([r.ok, r.v, r.logs], [true, [{ name: 'o.csv', path: path.join(kept()[0], 'o.csv'), data: null }], []])
    })

    //recordText, 自製一筆文字記錄(encoding 0, 頻道LOG)
    let recordText = (data, opt) => record(0, Buffer.from(data).length, Buffer.from(data), 'LOG', opt)
    let nameLog = 'SE.RST01.00.LOG.D.2020-09-17T013552.000000.csv'
    let headsLog = (count) => ({ dataset: 'GeoCSV 2.0', SID: 'SE_RST01_00_LOG', sample_count: String(count), sample_rate_hz: '200', start_time: '2020-09-17T01:35:52.000000Z', field_unit: 'Counts', field_type: 'ASCII' })
    //realRun, 以真exe對自製檔走完整流程
    let realRun = async (buf, opt) => {
        let fp = path.join(fdt, 'made.mseed')
        fs.writeFileSync(fp, buf)
        cp.spawn = spawnOri
        return run(fp, opt)
    }

    //bits為十六進位之位元樣式, 含符號位元、signaling、帶payload之NaN
    for (let [name, enc, items] of [
        ['encoding 4 (FLOAT32)', 4, [
            ['3fc00000', 1.5], ['7fc00000', NaN], ['ffc00000', NaN], ['7f800001', NaN], ['ff800001', NaN], ['7fd23456', NaN], ['7f800000', Infinity], ['ff800000', -Infinity],
            ['7f7fffff', 3.4028235e+38], ['ff7fffff', -3.4028235e+38], ['00000001', 1.4012985e-45], ['80000000', -0], ['c0100000', -2.25],
        ]],
        ['encoding 5 (FLOAT64)', 5, [
            ['3ff8000000000000', 1.5], ['7ff8000000000000', NaN], ['fff8000000000000', NaN], ['7ff0000000000001', NaN], ['fff0000000000001', NaN], ['7ff8000012345678', NaN], ['7ff0000000000000', Infinity], ['fff0000000000000', -Infinity],
            ['7fefffffffffffff', Number.MAX_VALUE], ['ffefffffffffffff', -Number.MAX_VALUE], ['0000000000000001', 5e-324], ['8000000000000000', -0], ['c002000000000000', -2.25],
        ]],
    ]) {
        it(`returns NaN, Infinity and -Infinity of ${name} samples through the real executable`, async function() {
            let r = await realRun(record(enc, items.length, Buffer.from(items.map((v) => v[0]).join(''), 'hex')), {})
            assert.deepEqual([r.ok, r.logs], [true, []], String(r.v))
            assert.equal(r.v.length, 1)
            assert.equal(r.v[0].data.heads.sample_count, String(items.length))
            assert.deepEqual(r.v[0].data.records, items.map((v) => v[1]))
            assert.deepEqual(kept(), [])
        })
    }

    for (let t of texts) {
        it(`returns the text of a file with only a text record (encoding 0) through the real executable: ${JSON.stringify(t)}`, async function() {
            let r = await realRun(recordText(t), {})
            assert.deepEqual([r.ok, r.v, r.logs, kept()], [true, [{ name: nameLog, path: null, data: { heads: headsLog(Buffer.byteLength(t)), records: [], text: t } }], [], []])
        })
    }

    it(`replaces the bytes of a text record which are not UTF-8 by U+FFFD through the real executable, and readWithData=false still gives the original bytes`, async function() {
        for (let [hex, t] of [
            ['3233b04320e9', '23\ufffdC \ufffd'], //Latin-1
            ['b7c5abd70a31', '\ufffd\u016b\ufffd\n1'], //Big5, 其中二位元組恰為有效之UTF-8
            [Buffer.from(Array.from({ length: 256 }, (_, i) => i)).toString('hex'), Buffer.from(Array.from({ length: 256 }, (_, i) => i)).toString('utf8')],
        ]) {
            let data = Buffer.from(hex, 'hex')
            let r = await realRun(recordText(data), {})
            assert.deepEqual([r.ok, r.v, r.logs, kept()], [true, [{ name: nameLog, path: null, data: { heads: headsLog(data.length), records: [], text: t } }], [], []])
            let r2 = await realRun(recordText(data), { readWithData: false })
            let c = fs.readFileSync(r2.v[0].path)
            assert.deepEqual(c.subarray(c.indexOf('\nSample\n') + 8), Buffer.concat([data, Buffer.from('\n')]))
            fs.rmSync(path.dirname(r2.v[0].path), { recursive: true, force: true })
        }
    })

    it(`returns numeric and text channels of the same file through the real executable, the numeric ones as without the text channel`, async function() {
        let t = 'Log line 1\n12345\né\n'
        let u8 = fs.readFileSync(fpIn)
        let r0 = await realRun(u8, {})
        let r = await realRun(Buffer.concat([u8, recordText(t)]), {})
        assert.deepEqual([r0.ok, r.ok, r0.logs, r.logs, kept()], [true, true, [], [], []])
        assert.equal(r0.v.length >= 1 && r0.v[0].data.records.length > 1000, true)
        let isLog = (v) => v.name === nameLog
        assert.deepEqual(r.v.filter((v) => !isLog(v)), r0.v)
        assert.deepEqual(r.v.filter(isLog), [{ name: nameLog, path: null, data: { heads: headsLog(Buffer.byteLength(t)), records: [], text: t } }])

        //文字在前、數字在後, 數字含NaN與無限大
        let r2 = await realRun(Buffer.concat([recordText(t), record(5, 3, Buffer.from('3ff80000000000007ff8000000000000fff0000000000000', 'hex'))]), {})
        assert.deepEqual(r2.v.map((v) => [v.data.heads.SID, v.data.heads.field_type, v.data.records, v.data.text]), [['SE_RST01_00_HNE', 'FLOAT', [1.5, NaN, -Infinity], ''], ['SE_RST01_00_LOG', 'ASCII', [], t]])
    })

    it(`joins text records which follow each other in time through the real executable, also when a character is split between them`, async function() {
        let data = Buffer.from('ab溫cd')
        let r = await realRun(Buffer.concat([recordText(data.subarray(0, 4)), recordText(data.subarray(4), { ms: 20 })]), {}) //200 Hz之4個位元組為20毫秒
        assert.deepEqual([r.ok, r.v], [true, [{ name: nameLog, path: null, data: { heads: headsLog(data.length), records: [], text: 'ab溫cd' } }]])
    })

    it(`does not return a text record with a sample rate of 0, for which the real executable writes no output file`, async function() {
        let num = record(5, 1, Buffer.from('3ff8000000000000', 'hex'))
        let r = await realRun(Buffer.concat([num, recordText('abc', { rate0: true })]), {})
        assert.deepEqual([r.ok, r.v.map((v) => [v.data.heads.SID, v.data.records, v.data.text])], [true, [['SE_RST01_00_HNE', [1.5], '']]])
        let r2 = await realRun(recordText('abc', { rate0: true }), {})
        assert.deepEqual([r2.ok, r2.v], [false, `the converter wrote no output file\noutput folder kept for inspection: ${kept()[0]}`])
    })

    it(`names the same start time when the output files do not show channels which differ in letter case`, async function() {
        let text = 'Wrote 2 samples for HNE\nWrote 2 samples for HNE\nWrote 2 samples for hne\n'
        for (let write of [
            (cwd) => fs.writeFileSync(path.join(cwd, 'HNE.D.csv'), ''),
            (cwd) => fs.writeFileSync(path.join(cwd, 'HNE.D.csv'), csv),
            (cwd) => fs.writeFileSync(path.join(cwd, 'HNE.D.csv'), setHead(csv, 'SID', 'HNE')),
            (cwd) => fs.writeFileSync(path.join(cwd, 'HNE.D.csv'), setHead(csv, 'SID', 'hn')),
            (cwd) => fs.writeFileSync(path.join(cwd, 'HNE.D.csv'), setHead(csv, 'SID', 'HnE')),
            (cwd) => fs.mkdirSync(path.join(cwd, 'HNE.D.csv')),
        ]) {
            fake((cwd) => {
                write(cwd)
                fs.writeFileSync(path.join(cwd, 'hne.E.csv'), setHead(csv, 'SID', 'hne'))
                return { code: 0, text }
            })
            let r = await run(fpIn, { funLog: () => {} })
            assert.deepEqual([r.ok, r.v], [false, `some parts of a channel start at the same time and their output files overwrote each other\noutput folder kept for inspection: ${kept()[0]}`], String(write))
            fs.rmSync(kept()[0], { recursive: true, force: true })
        }
    })

    it(`rejects with a fixed string when the converter writes no output file and only blanks`, async function() {
        for (let text of ['', '\n', ' \r\n']) {
            fake(() => ({ code: 0, text }))
            let r = await run(fpIn, {})
            assert.deepEqual([r.ok, r.v, r.logs], [false, `the converter wrote no output file\noutput folder kept for inspection: ${kept()[0]}`, []])
            fs.rmSync(kept()[0], { recursive: true, force: true })
        }
    })

    //執行檔之訊息中代表錯誤之全部形式(離開碼0): 逐一斷言reject; 其餘文字只出警告診斷
    for (let line of [
        'Error: msr_unpack_data(A): only decoded 1 samples of 2 expected',
        'Error reading x: No SEED data detected',
        `Error, unrecognized sample type: 'x'`,
        'Unrecognized sample type: x',
        'Cannot open output file: a.csv (No such file or directory)',
        'Error adding entry data for a.csv to output file',
    ]) {
        it(`treats this line of the converter as an error, wherever it stands: ${line}`, async function() {
            for (let text of [`${line}\n${wrote()}`, `${wrote()}${line}`, `${wrote()}${line}\r\n`]) {
                fake((cwd) => ({ ...writeOk(cwd), text }))
                let r = await run(fpIn, {})
                assert.deepEqual([r.ok, r.v], [false, `the converter reported an error, the output files may be incomplete\noutput folder kept for inspection: ${kept()[0]}`])
                fs.rmSync(kept()[0], { recursive: true, force: true })
            }
        })
    }

    for (let line of [
        'Truncated record at byte offset 1024, filesize 1200: x',
        'A: Warning: Data integrity check for Steim1 failed, Last sample=1, Xn=2',
        '[A.B.C.D] Reported sample rate different than derived rate (1 versus 2)',
        '   Consider using the -dr option to use the sample rate derived from the series',
        'some error: Error: this one is not at the start of the line',
        'xWrote 2 samples for A',
        'Wrote x samples for A',
    ]) {
        it(`treats this line of the converter as a warning: ${line}`, async function() {
            let calls = []
            fake((cwd) => ({ ...writeOk(cwd), text: `${line}\n${wrote()}` }))
            let r = await run(fpIn, { funLog: (...a) => calls.push(a) })
            assert.deepEqual([r.ok, r.v, calls], [true, resOk, [['[w-data-mseed] the converter reported a warning', { step: 'warn' }, line]]])
        })
    }

    it(`gives the warnings before the diagnostic of an overwritten output file, one diagnostic each`, async function() {
        let calls = []
        fake((cwd) => ({ ...writeOk(cwd), text: `w1\n${wrote(3)}w2\n` }))
        let r = await run(fpIn, { funLog: (...a) => calls.push(a) })
        assert.deepEqual([r.ok, calls.map((v) => [v[1].step, v[2]])], [false, [['warn', 'w1\nw2'], ['overwrite', { SIDs: ['A', 'A', 'A'], names: ['o.csv'] }]]])
    })

    it(`reads an output file whose size is exactly the limit`, async function() {
        let c = patchSize(2 ** 29 - 24)
        let r = null
        try {
            r = await run(fpIn, {})
        }
        finally {
            c.restore()
        }
        assert.deepEqual([r.ok, r.v, r.logs, c.n >= 1], [true, resOk, [], true])
    })

    it(`does not check the size of the output files when readWithData=false`, async function() {
        let c = patchSize(2 ** 40)
        let r = null
        try {
            r = await run(fpIn, { readWithData: false })
        }
        finally {
            c.restore()
        }
        assert.deepEqual([r.ok, r.logs, r.v.map((v) => v.name)], [true, [], ['o.csv']])
    })

    it(`reads each output file once, for numeric and text channels`, async function() {
        fakeFiles({ 'a.csv': csv, 'b.csv': textOf('abc') })
        let ori = fs.readFileSync
        let ns = []
        let c = patchFs('readFileSync', (p) => path.extname(p) === '.csv', (...a) => {
            ns.push(path.basename(a[0]))
            return ori.apply(fs, a)
        })
        let r = null
        try {
            r = await run(fpIn, {})
        }
        finally {
            c.restore()
        }
        assert.deepEqual([r.ok, r.v.map((v) => [v.data.records, v.data.text]), ns.sort()], [true, [[[1.5, -2], ''], [[], 'abc']], ['a.csv', 'b.csv']])
    })

    //offline, 於無快取之離線環境執行: 選項檢查若晚於取得執行檔, 所得即為E_OFFLINE_MISSING
    let offline = async (fn) => {
        let bk = { W_BIN_CACHE: process.env.W_BIN_CACHE, W_BIN_MIRROR: process.env.W_BIN_MIRROR }
        process.env.W_BIN_CACHE = path.join(fdt, 'cache-none')
        process.env.W_BIN_MIRROR = path.join(fdt, 'mirror-none')
        try {
            return await fn()
        }
        finally {
            Object.assign(process.env, bk)
        }
    }
    let thrower = (key) => Object.defineProperty({}, key, {
        enumerable: true,
        get: () => {
            throw new Error(MARK)
        },
    })
    class Opt {}

    let msgStr = 'invalid opt.fdOutPre: must be a non-empty string'
    let msgOpt = 'invalid opt: must be a readable object'
    for (let [name, opt, msg] of [
        ['fdOutPre=123', { fdOutPre: 123 }, msgStr],
        [`fdOutPre=''`, { fdOutPre: '' }, msgStr],
        ['fdOutPre=true', { fdOutPre: true }, msgStr],
        ['fdOutPre={}', { fdOutPre: {} }, msgStr],
        [`fdOutPre=['a']`, { fdOutPre: ['a'] }, msgStr],
        ['fdOutPre with a throwing getter', thrower('fdOutPre'), msgStr],
        ['fdOutPre with NUL', { fdOutPre: 'a\0b' }, 'invalid opt.fdOutPre: must not contain a NUL character'],
        [`opt='x'`, 'x', msgOpt],
        ['opt=[]', [], msgOpt],
        ['opt=class instance', new Opt(), msgOpt],
    ]) {
        it(`rejects ${name} with a fixed string before getting the executable and before creating any folder`, async function() {
            let r = await offline(() => run(fpIn, opt))
            assert.deepEqual([r.ok, r.v, r.logs], [false, msg, []])
            assert.equal(nSpawn, 0)
            assert.deepEqual(kept(), [])

            //選項檢查亦先於fp檢查
            let r2 = await run(path.join(fdt, 'none.mseed'), opt)
            assert.deepEqual([r2.ok, r2.v], [false, msg])
        })
    }

    it(`control: a valid option in the same offline environment reaches the executable step, and a missing fp is reported before it`, async function() {
        let r = await offline(() => run(fpIn, { fdOutPre: 'pre-' }))
        assert.equal(r.ok, false)
        assert.equal(r.v.startsWith('[E_OFFLINE_MISSING] '), true, r.v)
        let r2 = await offline(() => run(path.join(fdt, 'none.mseed'), {}))
        assert.deepEqual([r2.ok, r2.v], [false, 'fp is not a file'])
    })

    it(`control: without the offline switch the default source is tried, and the net guard of this test file blocks it`, async function() {
        let bk = process.env.W_BIN_OFFLINE
        delete process.env.W_BIN_OFFLINE
        let r = null
        try {
            r = await offline(() => run(fpIn, {}))
        }
        finally {
            process.env.W_BIN_OFFLINE = bk
        }
        let hits = guard.hits.splice(0)
        assert.equal(hits.length >= 1, true)
        assert.deepEqual([...new Set(hits)], ['raw.githubusercontent.com'])
        assert.equal(r.ok, false)
        assert.equal(/^\[E_[A-Z_]+\] /.test(r.v), true, r.v)
        assert.deepEqual(kept(), [])
    })

    //prefixOf, 以假子行程取得輸出夾之夾名與上層
    let prefixOf = async (opt) => {
        let cwd = ''
        fake((fd) => {
            cwd = fd
            return writeOk(fd)
        })
        let r = await run(fpIn, opt)
        assert.equal(r.ok, true, String(r.v))
        return { r, cwd }
    }

    for (let [name, opt] of [
        ['{}', {}],
        ['undefined', { fdOutPre: undefined }],
        ['null', { fdOutPre: null }],
    ]) {
        it(`fdOutPre not given (${name}) uses the prefix '_'`, async function() {
            let { cwd } = await prefixOf(opt)
            assert.equal(path.dirname(cwd), fdTmp)
            assert.equal(/^_\d/.test(path.basename(cwd)), true, cwd)
        })
    }

    it(`valid fdOutPre values are used as given: plain prefix, blanks, sub folder, '../' and absolute path`, async function() {
        fs.mkdirSync(path.join(fdt, 'abs'), { recursive: true })
        for (let [v, dir, head] of [
            ['pre-', fdTmp, 'pre-'],
            ['  ', fdTmp, '  '],
            ['sub/', path.join(fdTmp, 'sub'), ''],
            ['../esc-', fdt, 'esc-'],
            [path.join(fdt, 'abs', 'p-'), path.join(fdt, 'abs'), 'p-'],
        ]) {
            let { cwd } = await prefixOf({ fdOutPre: v })
            assert.equal(path.dirname(cwd), dir, v)
            assert.equal(path.basename(cwd).startsWith(head), true, cwd)
            assert.equal(fs.existsSync(cwd), false) //成功後只刪本次自建之夾
            assert.equal(fs.existsSync(dir), true)
        }
    })

    it(`readWithData: only false keeps the folder; not given and invalid values read the data`, async function() {
        for (let v of [undefined, null, true, 'false', 0, '', 'a\0b']) {
            let r = await run(fpIn, { readWithData: v })
            assert.deepEqual([r.ok, r.v, r.logs], [true, resOk, []])
        }
        let r1 = await run(fpIn, thrower('readWithData'))
        assert.deepEqual([r1.ok, r1.v, r1.logs], [true, resOk, []])
        let r2 = await run(fpIn, { readWithData: false })
        assert.equal(kept().length, 1)
        assert.deepEqual([r2.ok, r2.v], [true, [{ name: 'o.csv', path: path.join(kept()[0], 'o.csv'), data: null }]])
    })

    it(`logDetail and funLog: every value other than true and a function is treated as not given`, async function() {
        let st = stages.find((v) => v.name === 'input')
        let opts = [thrower('logDetail'), thrower('funLog')]
        for (let v of [undefined, null, 'true', 1, '', 'a\0b', {}]) {
            opts.push({ logDetail: v }, { funLog: v })
        }
        opts.push({ logDetail: false }, { funLog: true })
        for (let opt of opts) {
            let r = await stage(st, opt)
            assert.deepEqual(r.logs, [['log', st.label, st.safe]])
            for (let fd of kept()) {
                fs.rmSync(fd, { recursive: true, force: true })
            }
        }
    })

    it(`reads own properties only: inherited keys are ignored`, async function() {
        let st = stages.find((v) => v.name === 'input')
        let calls = []
        for (let [k, v] of [['fdOutPre', 'inherited-'], ['readWithData', false], ['logDetail', true], ['funLog', (...a) => calls.push(a)]]) {
            Object.defineProperty(Object.prototype, k, { value: v, configurable: true, writable: true, enumerable: false }) // eslint-disable-line no-extend-native
            try {
                let { r, cwd } = await prefixOf({})
                assert.deepEqual(r.v, resOk, k)
                assert.equal(path.basename(cwd).startsWith('_'), true, cwd)
                let r2 = await stage(st, {})
                assert.deepEqual(r2.logs, [['log', st.label, st.safe]], k)
            }
            finally {
                delete Object.prototype[k]
                for (let fd of kept()) {
                    fs.rmSync(fd, { recursive: true, force: true })
                }
            }
        }
        assert.deepEqual(calls, [])
    })

    it(`reads each key once, fdOutPre and readWithData before debug and the diagnostic keys`, async function() {
        let seq = []
        let vals = { funLog: () => {}, logDetail: true, debug: true, readWithData: true, fdOutPre: 'k-' }
        let opt = {}
        for (let k of Object.keys(vals)) {
            Object.defineProperty(opt, k, {
                enumerable: true,
                get: () => {
                    seq.push(k)
                    return vals[k]
                },
            })
        }
        let { cwd } = await prefixOf(opt)
        assert.equal(path.basename(cwd).startsWith('k-'), true, cwd)
        assert.deepEqual(seq.slice(0, 3), ['fdOutPre', 'readWithData', 'debug'])
        assert.deepEqual(seq.slice().sort(), ['debug', 'fdOutPre', 'funLog', 'logDetail', 'readWithData'])
    })

    it(`debug=true warns once about an invalid readWithData with a fixed text`, async function() {
        getOptReader.resetWarned()
        let msg = '[w-data-mseed WDataMseed] invalid opt.readWithData: must be a boolean, using default true'
        let calls = []
        let r = await run(fpIn, { debug: true, readWithData: 'x', funLog: (...a) => calls.push(a) })
        assert.deepEqual([r.ok, r.v, r.logs], [true, resOk, []])
        assert.deepEqual(calls, [[msg, { fn: 'w-data-mseed WDataMseed', reason: 'invalid', key: 'readWithData' }]])
        getOptReader.resetWarned()
        let r2 = await run(fpIn, { debug: true, readWithData: 'x' })
        assert.deepEqual(r2.logs, [['warn', msg]])
    })

    it(`rejects with a fixed string and no kept folder when the output folder can not be created`, async function() {
        let fpFile = path.join(fdt, 'afile')
        fs.writeFileSync(fpFile, 'x')
        let r = await run(fpIn, { fdOutPre: path.join(fpFile, 'p-') }) //前綴之上層為既有檔案
        assert.deepEqual([r.ok, r.v, r.logs], [false, 'can not create the output folder (code ENOTDIR)', []])
        assert.equal(fs.readFileSync(fpFile, 'utf8'), 'x')

        //無系統錯誤碼者不附碼
        let c = patchFs('mkdirSync', inTmp, () => {
            throw new Error(MARK)
        })
        let r2 = null
        try {
            r2 = await run(fpIn, {})
        }
        finally {
            c.restore()
        }
        assert.equal(c.n, 1)
        assert.deepEqual([r2.ok, r2.v, r2.logs], [false, 'can not create the output folder', []])
        assert.equal(nSpawn, 0)
        assert.deepEqual(kept(), [])
    })

    it(`rejects with a string and reports the copy step when fp disappears after it was checked`, async function() {
        let fpGone = path.join(fdt, 'gone.mseed')
        fs.copyFileSync(fpIn, fpGone)
        let mkdirOri = fs.mkdirSync
        let c = patchFs('mkdirSync', inTmp, (...a) => {
            fs.unlinkSync(fpGone) //建輸出夾時(fp檢查之後、複製之前)移除來源
            return mkdirOri.apply(fs, a)
        })
        let r = null
        try {
            r = await run(fpGone, {})
        }
        finally {
            c.restore()
        }
        assert.equal(c.n, 1)
        assert.deepEqual([r.ok, r.v], [false, `fsCopyFile error\noutput folder kept for inspection: ${kept()[0]}`])
        assert.deepEqual(r.logs, [['log', '[w-data-mseed] can not copy the input file', { step: 'copy', errType: 'Error', errCode: 'ENOENT' }]])
    })

    //以真exe轉檔之結果為準(連結所指之檔與直接給檔相同)
    let real = async (fp) => {
        cp.spawn = spawnOri
        let r = await run(fp, {})
        assert.equal(r.ok, true, String(r.v))
        assert.equal(r.v[0].data.records.length > 0, true)
        return r.v
    }

    it(`reads the target when fp is a link to a miniSEED file, and rejects a dangling link (real links)`, async function() {
        let fpLink = path.join(fdt, 'link.mseed')
        let fpDangling = path.join(fdt, 'dangling.mseed')
        try {
            fs.symlinkSync(fpIn, fpLink, 'file')
            fs.symlinkSync(path.join(fdt, 'none.mseed'), fpDangling, 'file')
        }
        catch (err) {
            if (err.code !== 'EPERM') {
                throw err
            }
            this.test.title += ' [skipped: this account has no privilege to create file symbolic links (EPERM)]'
            this.skip()
        }
        assert.deepEqual(await real(fpLink), await real(fpIn))
        assert.equal(fs.lstatSync(fpLink).isSymbolicLink(), true) //連結本身不變
        let r = await run(fpDangling, {})
        assert.deepEqual([r.ok, r.v], [false, 'fp is not a file'])
    })

    it(`reads the target when fp is a link to a miniSEED file (link simulated through fs, needs no privilege)`, async function() {
        //fpFake本身之內容不是miniSEED, 以lstat、stat、realpath之替身使其表現為指向fpIn之連結
        let fpFake = path.join(fdt, 'fake-link.mseed')
        fs.writeFileSync(fpFake, 'not mseed')
        let same = (p) => path.resolve(p) === fpFake
        let cs = [
            patchFs('lstatSync', same, () => ({ isFile: () => false, isDirectory: () => false, isSymbolicLink: () => true, size: 0 })),
            patchFs('statSync', same, () => fs.statSync(fpIn)),
            patchFs('realpathSync', same, () => fpIn),
        ]
        let v = null
        try {
            v = await real(fpFake)
        }
        finally {
            for (let c of cs) {
                c.restore()
            }
        }
        assert.deepEqual(v, await real(fpIn))
    })

    it(`copies a plain file by the path given, even when its real path can not be resolved`, async function() {
        //只有連結才取實際路徑: 一般檔案所在之磁碟機或上層資料夾可能無法解析實際路徑, 不得因此失敗
        let c = patchFs('realpathSync', (p) => path.resolve(p) === fpIn, (p) => {
            throw native('EPERM', p)
        })
        let r = null
        try {
            r = await run(fpIn, {})
        }
        finally {
            c.restore()
        }
        assert.deepEqual([r.ok, r.v, r.logs, c.n], [true, resOk, [], 0])
    })

    it(`rejects a folder, a junction, a missing path and a path with NUL as fp`, async function() {
        let fdJun = path.join(fdt, 'jun')
        fs.symlinkSync(fdTmp, fdJun, 'junction')
        try {
            for (let v of [fdTmp, fdJun, path.join(fdt, 'none.mseed'), 'a\0b', '', undefined]) {
                let r = await run(v, {})
                assert.deepEqual([r.ok, r.v, r.logs], [false, 'fp is not a file', []])
            }
        }
        finally {
            fs.rmdirSync(fdJun)
        }
    })

})
