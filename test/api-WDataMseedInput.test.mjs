import fs from 'fs'
import os from 'os'
import path from 'path'
import cp from 'child_process'
import assert from 'assert/strict'
import wds from '../src/WDataMseed.mjs'
import { setBinEnv } from './tools/binEnv.mjs'
import netGuard from './tools/netGuard.mjs'
import { makeRecord, f64 } from './tools/makeRecord.mjs'


function isWindows() {
    return process.platform === 'win32'
}


//規格對應(規則帳本R-RUN R4、R7~R9, R-DIAG D3): 皆以真執行檔轉自製或改壞之輸入
//  R7. 執行檔回報讀取或寫入錯誤(離開碼非0, 或訊息中有錯誤列)者一律reject, 不因仍有輸出檔而當成成功; 其他訊息只出診斷一次, 結果照常回傳
//  R8. 執行檔不作聲略過之部分由本套件走訪輸入檔得知, 只出診斷, 結果照常回傳; 補零、空白記錄、SEED控制標頭不算
//  R9. 輸出檔互相覆蓋者reject, 分只差大小寫之頻道與同一頻道同起始時刻兩種訊息, 只看實際寫入同一檔者
//  R5. 無法啟動執行檔而成因為工作路徑者, reject之字串為README與JSDoc所列者
//  R4. 執行檔沒有輸出檔也沒有訊息者, reject為固定字串
describe(`WDataMseed (damaged and unusual input files, through the real executable)`, function() {
    this.timeout(60000)

    //check
    if (!isWindows()) {
        return
    }

    let env = null
    let guard = null
    let fdt = ''
    let fdTmp = ''
    let bkTmp = { TEMP: process.env.TEMP, TMP: process.env.TMP }
    let spawnOri = cp.spawn

    //base, 樣本前200筆記錄(同一頻道, 時間連續)
    let g = fs.readFileSync(path.resolve('./test/g.mseed'))
    let base = g.subarray(0, 200 * 512)
    let nameBase = 'SE.RST01.00.HNE.D.2020-09-17T013552.000000.csv'

    let msgError = 'the converter reported an error, the output files may be incomplete'
    let msgCase = 'some channels differ only in letter case and their output files overwrote each other'
    let msgSame = 'some parts of a channel start at the same time and their output files overwrote each other'
    let labelError = '[w-data-mseed] the converter reported an error but wrote output files'
    let labelWarn = '[w-data-mseed] the converter reported a warning'
    let labelSkip = '[w-data-mseed] the converter skipped a part of the input file'
    let labelOver = '[w-data-mseed] the converter wrote fewer output files than it reported'

    let kept = () => fs.readdirSync(fdTmp).map((v) => path.join(fdTmp, v))

    //conv, 將內容寫成檔並轉檔, 回傳{ ok, v, calls }, calls為funLog所得
    let conv = async (buf, opt = {}) => {
        let fp = path.join(fdt, 'in.mseed')
        fs.writeFileSync(fp, buf)
        let calls = []
        return wds(fp, { ...opt, funLog: (...a) => calls.push(a) })
            .then((v) => ({ ok: true, v, calls }), (v) => ({ ok: false, v, calls }))
    }
    let clean = () => {
        for (let fd of kept()) {
            fs.rmSync(fd, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
        }
    }

    //rejected, 斷言以固定字串加保留夾reject, 診斷恰一次, 回傳保留夾
    let rejected = (r, msg) => {
        let [fd, ...others] = kept()
        assert.deepEqual([r.ok, r.v, others], [false, `${msg}\noutput folder kept for inspection: ${fd}`, []])
        assert.equal(r.calls.length, 1)
        return fd
    }

    before(function() {
        guard = netGuard() //攔下連往非迴路位址之連線, 各案末斷言為0次
        env = setBinEnv('WDataMseedInput')
        fdt = env.fdt
        fdTmp = path.join(fdt, 'os-tmp')
        fs.mkdirSync(fdTmp, { recursive: true })
        process.env.TEMP = fdTmp
        process.env.TMP = fdTmp
        assert.equal(path.resolve(os.tmpdir()).toLowerCase(), fdTmp.toLowerCase()) //前提: 輸出夾落在專用夾
        return wds.ensureBins()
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

    afterEach(function() {
        cp.spawn = spawnOri
        clean()
        assert.deepEqual(guard.hits.splice(0), [])
    })

    //完整輸入與檔尾、記錄間之填補: 結果同完整輸入, 不出診斷
    let zeros = (n) => Buffer.alloc(n)
    let blankRecord = Buffer.concat([Buffer.from('000009'), Buffer.alloc(506, 0x20)])
    let control = (type) => Buffer.from(`000001${type} 010`.padEnd(512, '7'))
    for (let [name, buf] of [
        ['zeros of one record at the end', Buffer.concat([base, zeros(512)])],
        ['zeros shorter than 128 bytes at the end', Buffer.concat([base, zeros(100)])],
        ['4000 zeros at the end', Buffer.concat([base, zeros(4000)])],
        ['blanks at the end', Buffer.concat([base, Buffer.alloc(700, 0x20)])],
        ['a blank record at the end', Buffer.concat([base, blankRecord])],
        ['a blank record between records', Buffer.concat([base.subarray(0, 51200), blankRecord, base.subarray(51200)])],
        ['zeros of one record between records', Buffer.concat([base.subarray(0, 51200), zeros(512), base.subarray(51200)])],
        ['SEED control headers before the records', Buffer.concat([control('V'), control('A'), control('S'), control('T'), base])],

        //控制標頭之序號欄與次一位元組: 同函式庫對資料記錄標頭所容許者(數字、空白、NUL; 空白、NUL), 及接續前一筆之*
        ...[
            '000001V\x00010', '000001V*abc', '   001V 010', '      A 050', '     1S\x00060', '     1T*~ab', '\0\0\0\0\x001T 070', '\0\0\0\0\0\x00A\x00030', '1 \x002 3V 010',
        ].map((v) => [`a SEED control header which begins with ${JSON.stringify(v)}`, Buffer.concat([Buffer.from(v.padEnd(512, '7'), 'latin1'), base])]),
    ]) {
        it(`converts without any diagnostic and with the same result: ${name}`, async function() {
            let r0 = await conv(base)
            assert.deepEqual([r0.ok, r0.calls, r0.v.length, r0.v[0].data.records.length], [true, [], 1, 11400])
            let r = await conv(buf)
            assert.deepEqual([r.ok, r.calls, kept()], [true, [], []], String(r.v))
            assert.equal(JSON.stringify(r.v) === JSON.stringify(r0.v), true)
        })
    }

    it(`returns the complete records and gives one diagnostic when the converter warns about a cut last record`, async function() {
        let r = await conv(base.subarray(0, base.length - 200))
        assert.deepEqual([r.ok, r.v.map((v) => v.name), r.v[0].data.records.length, kept()], [true, [nameBase], 11343, []])
        assert.equal(r.calls.length, 1)
        let [label, safe, detail] = r.calls[0]
        assert.deepEqual([label, safe], [labelWarn, { step: 'warn' }])
        assert.equal(/^Truncated record at byte offset 101888, filesize 102200: .+temp\.mseed$/.test(detail), true, detail)
    })

    //執行檔不作聲略過者: [名稱, 內容, 略過之起點, 略過之位元組數, 各輸出檔之列數]
    let noise = (n) => Buffer.alloc(n, 0x41)
    let insert = (u8) => Buffer.concat([base.subarray(0, 51200), u8, base.subarray(51200)])
    let hurt = Buffer.from(base)
    hurt.fill(0xff, 51200, 51200 + 48) //第101筆之標頭毀損
    let block = (s, fill) => Buffer.concat([Buffer.from(s, 'latin1'), Buffer.alloc(512 - s.length, fill)])
    let int32s = Buffer.alloc(512) //32位元整數之取樣值, 首二者之位元組恰似序號欄為NUL之控制標頭
    for (let i = 0; i < 128; i++) {
        int32s.writeInt32BE(i === 1 ? 0x4100 : i * 3, i * 4)
    }
    for (let [name, buf, offset, bytes, counts] of [
        ['100 bytes of a cut last record', base.subarray(0, base.length - 412), 101888, 100, [11343]],
        ['1 byte of a cut last record', base.subarray(0, base.length - 511), 101888, 1, [11343]],
        ['100 bytes of other data at the end', Buffer.concat([base, noise(100)]), 102400, 100, [11400]],
        ['1000 bytes of other data at the end', Buffer.concat([base, noise(1000)]), 102400, 1000, [11400]],
        ['the header of a record in the middle is damaged', hurt, 51200, 512, [5700, 5643]],
        ['512 bytes of other data between records', insert(noise(512)), 51200, 512, [11400]],
        ['128 bytes of other data between records', insert(noise(128)), 51200, 128, [11400]],
        ['100 bytes of other data between records, which hide every record after them', insert(noise(100)), 51200, 51300, [5700]],
        ['zeros with one letter where a control header has its type', insert(block('\0\0\0\0\0\x00A', 0)), 51200, 128, [11400]],
        ['blanks with one letter where a control header has its type', insert(block('      V', 0x20)), 51200, 128, [11400]],
        ['32-bit integers which look like a control header without a sequence number', insert(int32s), 51200, 512, [11400]],
        ['a letter and an asterisk after zeros, followed by zeros', insert(block('\0\0\0\0\0\x00T*', 0)), 51200, 128, [11400]],
        ['a control header of an unknown type', insert(block('000001X 010', 0x37)), 51200, 512, [11400]],
        ['a control header with a letter in its sequence number', insert(block('00000AV 010', 0x37)), 51200, 512, [11400]],
        ['a control header with another character after its type', insert(block('000001V-010', 0x37)), 51200, 512, [11400]],
    ]) {
        for (let readWithData of [true, false]) {
            it(`resolves and gives one diagnostic when the converter skipped a part of the input without a message (readWithData=${readWithData}): ${name}`, async function() {
                let r = await conv(buf, { readWithData })
                assert.equal(r.ok, true, String(r.v))
                assert.deepEqual(r.calls, [[labelSkip, { step: 'skip', expected: buf.length, actual: buf.length - bytes }, { offset, bytes, size: buf.length }]])
                if (readWithData) {
                    assert.deepEqual(r.v.map((v) => v.data.records.length), counts)
                }
                else {
                    assert.deepEqual(r.v.map((v) => fs.readFileSync(v.path, 'latin1').split('\n').length - 10), counts)
                }
            })
        }
    }

    it(`counts every skipped part, and gives the position of the first one`, async function() {
        let buf = Buffer.concat([base.subarray(0, 51200), noise(512), zeros(512), base.subarray(51200), noise(300)])
        let r = await conv(buf)
        assert.deepEqual([r.ok, r.v[0].data.records.length], [true, 11400])
        assert.deepEqual(r.calls, [[labelSkip, { step: 'skip', expected: buf.length, actual: buf.length - 812 }, { offset: 51200, bytes: 812, size: buf.length }]])
    })

    for (let has1001 of [false, true]) {
        it(`gives no diagnostic of skipped parts where the length of a record is not given in the file (no blockette 1000, ${has1001 ? 'only another one' : 'none at all'})`, async function() {
            let r = await conv(Buffer.concat([0, 1, 2].map((i) => {
                let b = makeRecord(5, 3, f64([1, 2, 3]), 'HNE', { ms: i * 15, no1000: !has1001 })
                if (has1001) {
                    b.writeUInt16BE(1001, 48)
                    b.fill(0, 50, 56)
                }
                return b
            })))
            assert.deepEqual([r.ok, r.v.length, r.calls.map((v) => v[1].step)], [true, 1, ['warn']])
        })
    }

    it(`finds records of different lengths, also longer than 65536 bytes, and records in little endian headers`, async function() {
        let le = Buffer.from(base.subarray(0, 512))
        let swap = (p, n) => le.subarray(p, p + n).reverse()
        for (let p of [20, 22, 28, 30, 32, 34, 44, 46, 48, 50]) {
            swap(p, 2)
        }
        swap(40, 4)
        let offNext = base.readUInt16BE(50)
        if (offNext !== 0) {
            swap(offNext, 2)
            swap(offNext + 2, 2)
        }
        let rs = [
            makeRecord(5, 3, f64([1, 2, 3]), 'AAA', { len: 256 }),
            makeRecord(5, 3, f64([4, 5, 6]), 'BBB', { len: 131072 }),
            makeRecord(5, 3, f64([7, 8, 9]), 'CCC', { len: 1048576 }),
        ]
        let r = await conv(Buffer.concat([...rs, le, makeRecord(5, 3, f64([1, 2, 3]), 'AAA', { len: 256, ms: 100 })]))
        assert.equal(r.ok, true, String(r.v))
        assert.deepEqual([r.calls, r.v.length], [[], 5])
    })

    //oracle, 獨立於被測函數: 由執行檔於-vvv時列出之各略過位置, 算出應有之診斷細節, 無則為null
    let oracle = (buf) => {
        let fd = path.join(fdt, 'oracle')
        fs.rmSync(fd, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
        fs.mkdirSync(fd, { recursive: true })
        fs.writeFileSync(path.join(fd, 'temp.mseed'), buf)
        let o = cp.spawnSync(path.resolve('bin/mseed2ascii/mseed2ascii.exe'), ['-G', '-vvv', 'temp.mseed'], { cwd: fd, windowsHide: true, encoding: 'latin1', maxBuffer: 2 ** 26 })
        assert.equal(o.status, 0)
        let text = o.stdout + o.stderr
        let ps = [...text.matchAll(/Skipped 128 bytes of .+ at byte offset (\d+)/g)].map((v) => Number(v[1]))
        let nRead = [...text.matchAll(/Read record length of (\d+) bytes/g)].map((v) => Number(v[1])).reduce((a, b) => a + b, 0)
        let tail = nRead + ps.length * 128
        if (buf.length - tail < 128 && buf.length > tail) {
            ps.push(tail) //不足128位元組之檔尾, 執行檔不列出
        }
        let bad = ps.filter((p) => !buf.subarray(p, p + 128).every((v) => v === 0 || v === 0x20))
        return bad.length === 0 ? null : { offset: bad[0], bytes: bad.reduce((a, p) => a + Math.min(128, buf.length - p), 0), size: buf.length }
    }

    //判定記錄之邊界: [名稱, 內容, 略過之起點, 略過之位元組數(補零之部分不計)]; 記錄之後接雜訊者, 雜訊之起點對得上即表示記錄長度判定正確
    let std = makeRecord(5, 1, f64([1]))
    let hnz = makeRecord(5, 1, f64([3]), 'HNZ')
    let hnn = (opt) => makeRecord(5, 1, f64([2]), 'HNN', opt)
    let put = (b, kp) => {
        for (let [k, v] of Object.entries(kp)) {
            b[k] = v
        }
        return b
    }
    let toLE = (year, day) => { //標頭改為小端序
        let b = hnn({ year })
        b.writeUInt16BE(day, 22)
        for (let p of [20, 22, 28, 30, 32, 34, 44, 46, 48, 50]) {
            b.subarray(p, p + 2).reverse()
        }
        b.subarray(40, 44).reverse()
        return b
    }
    let far = () => { //長度1024, blockette 1000位於600, 資料位於704
        let b = makeRecord(5, 1, f64([2]), 'FAR', { len: 1024 })
        b.copy(b, 600, 48, 56)
        b.fill(0, 48, 600)
        b.writeUInt16BE(704, 44)
        b.writeUInt16BE(600, 46)
        f64([2]).copy(b, 704)
        return b
    }
    let last = () => { //長度128而無取樣值, 其blockette 1000位於記錄之外, 恰為其後256位元組雜訊之最後8位元組
        let b = Buffer.concat([makeRecord(5, 0, f64([]), 'HNN', { len: 128 }), noise(256)])
        b.copy(b, 376, 48, 56)
        b.fill(0, 48, 56)
        b[39] = 0
        b.writeUInt16BE(0, 44)
        b.writeUInt16BE(376, 46)
        return b
    }
    for (let [name, buf, offset, bytes] of [
        ['the largest hour, minute and second', [std, put(hnn(), { 24: 23, 25: 59, 26: 60 }), noise(128)], 1024, 128],
        ['an hour of 24 is no record', [std, put(hnn(), { 24: 24 }), hnz], 512, 128],
        ['a minute of 60 is no record', [std, put(hnn(), { 25: 60 }), hnz], 512, 128],
        ['a second of 61 is no record', [std, put(hnn(), { 26: 61 }), hnz], 512, 128],
        ['a big endian header with day 1, which is a valid day in the other byte order too', [hnn({ year: 2020 }), noise(128)], 512, 128],
        ['a little endian header with the first valid year and day', [toLE(1900, 1), noise(128)], 512, 128],
        ['a little endian header with the last valid year and day', [toLE(2100, 366), noise(128)], 512, 128],
        ['a record of 128 bytes, the shortest length', [std, hnn({ len: 128 }), noise(128)], 640, 128],
        ['a record of 128 bytes at the end of the file', [std, noise(128), hnn({ len: 128 })], 512, 128],
        ['another blockette before blockette 1000', [hnn({ first: 1001 }), noise(128)], 512, 128],
        ['blockette 1000 beyond the part of the file read at a time (1 MiB)', [g.subarray(0, 2047 * 512), far(), noise(128)], 2049 * 512, 128],
        ['blockette 1000 in the last 8 bytes of the file', [std, last()], 640, 256],
        //983040為走訪時第二次讀入之起點
        ['the letters of a pack header are other data unless at the start of the file', [g.subarray(0, 983040), Buffer.from('PQI'.padEnd(128, 'A')), g.subarray(983040, 1228800)], 983040, 128],
        ['other data at the start of the file and at the end', [noise(128), std, noise(256)], 0, 384],
    ]) {
        it(`finds the records as the converter does: ${name}`, async function() {
            let u8 = Buffer.concat(buf)
            let detail = { offset, bytes, size: u8.length }
            assert.deepEqual(oracle(u8), detail)
            let r = await conv(u8)
            assert.equal(r.ok, true, String(r.v))
            assert.deepEqual(r.calls, [[labelSkip, { step: 'skip', expected: u8.length, actual: u8.length - bytes }, detail]])
        })
    }

    it(`gives no diagnostic of skipped parts for a packed file, whose pack headers are not records`, async function() {
        let pack = (b) => [Buffer.from(`D 00HNE${String(b.length).padStart(8)}`), b, Buffer.from('00000000')]
        let rs = [1, 2, 3].map((v, i) => makeRecord(5, 1, f64([v]), 'HNE', { ms: i * 5 }))
        let buf = Buffer.concat([Buffer.from('PQI-      '), ...pack(Buffer.concat(rs.slice(0, 2))), ...pack(rs[2])])
        let r = await conv(buf)
        assert.deepEqual([r.ok, r.calls, r.v.map((v) => v.data.records)], [true, [], [[1, 2, 3]]])
    })

    it(`closes the input copy after looking for skipped parts, also when reading it fails`, async function() {
        let bk = { openSync: fs.openSync, closeSync: fs.closeSync, readSync: fs.readSync }
        for (let isBad of [false, true]) {
            let nOpen = 0
            let live = new Set() //尚未關閉者; 檔案代號關閉後會被重複使用, 故不以曾關閉過之代號判定
            fs.openSync = (p, ...a) => {
                let fd = bk.openSync(p, ...a)
                if (path.basename(String(p)) === 'temp.mseed') {
                    nOpen++
                    live.add(fd)
                }
                return fd
            }
            fs.closeSync = (fd) => {
                live.delete(fd)
                return bk.closeSync(fd)
            }
            fs.readSync = (fd, ...a) => {
                if (isBad && live.has(fd)) {
                    throw new Error('can not read')
                }
                return bk.readSync(fd, ...a)
            }
            let r = null
            try {
                r = await conv(std)
            }
            finally {
                Object.assign(fs, bk)
            }
            assert.deepEqual([r.ok, r.calls.map((v) => v[1].step)], [true, isBad ? ['scan'] : []])
            assert.deepEqual([nOpen, live.size], [1, 0])
        }
    })

    //改壞檔案之差分測試: 以oracle為準
    it(`agrees with the skipped positions listed by the converter itself, for files damaged at random (fixed seed)`, async function() {
        let seed = 1782
        let rnd = (n) => {
            seed = (seed * 1103515245 + 12345) % 2147483648
            return Math.floor(seed / 2147483648 * n)
        }
        let nSkip = 0
        let nNone = 0
        for (let i = 0; i < 40; i++) {

            //以12筆記錄為底, 施以1至3次改壞: 插入、刪除、覆寫或截尾
            let buf = Buffer.from(base.subarray(0, 12 * 512))
            let n = 1 + rnd(3)
            for (let j = 0; j < n; j++) {
                let p = rnd(4) === 0 ? rnd(buf.length) : rnd(buf.length / 128) * 128
                let len = rnd(3) === 0 ? 1 + rnd(700) : (1 + rnd(6)) * 128
                let fill = [0, 0x20, 0x41, 0xff][rnd(4)]
                let kind = rnd(4)
                if (kind === 0) {
                    buf = Buffer.concat([buf.subarray(0, p), Buffer.alloc(len, fill), buf.subarray(p)])
                }
                else if (kind === 1) {
                    buf = Buffer.concat([buf.subarray(0, p), buf.subarray(p + len)])
                }
                else if (kind === 2) {
                    buf.fill(fill, p, Math.min(buf.length, p + 48))
                }
                else {
                    buf = buf.subarray(0, Math.max(1024, buf.length - rnd(600)))
                }
            }

            let detail = oracle(buf)
            let r = await conv(buf)
            let calls = r.calls.filter((v) => v[1].step === 'skip')
            if (!r.ok) {
                assert.deepEqual(calls, [], `case ${i}`)
            }
            else if (detail === null) {
                nNone++
                assert.deepEqual(calls, [], `case ${i}`)
            }
            else {
                nSkip++
                assert.deepEqual(calls.map((v) => v[2]), [detail], `case ${i}`)
            }
            clean()
        }
        assert.deepEqual([nSkip >= 15, nNone >= 3], [true, true], `${nSkip}, ${nNone}`) //前提: 兩種情形皆有足夠之案
    })

    //執行檔回報錯誤而仍有輸出檔: [名稱, 內容, 訊息中之錯誤]
    let one = f64([1.5, 2.5, 3.5])
    for (let [name, buf, re] of [
        ['a last record cut to 256 bytes', base.subarray(0, base.length - 256), /^Error: msr_unpack\(.+\): Record length in Blockette 1000 \(512\) != specified length \(256\)$/m],
        ['a last record cut to 128 bytes', base.subarray(0, base.length - 384), /^Error: msr_unpack\(.+\): Record length in Blockette 1000 \(512\) != specified length \(128\)$/m],
        ['a channel of an unsupported encoding', Buffer.concat([makeRecord(5, 3, one), makeRecord(99, 3, one, 'HNN')]), /^Error: .+: Unsupported encoding format 99 /m],
        ['integers and floats in the same channel', Buffer.concat([makeRecord(3, 3, Buffer.alloc(12, 1)), makeRecord(5, 3, one, 'HNE', { ms: 15 })]), /^Error: mst_addmsr\(\): Mismatched sample type, /m],
        ['a position of the samples outside of the record', Buffer.concat([makeRecord(5, 3, one), makeRecord(5, 3, one, 'HNN', { offData: 9999 })]), /^Error: msr_unpack_data\(.+\): data offset value is not valid: 9999$/m],
        ['a blockette of an unknown type before the one with the encoding, which gives wrong samples', makeRecord(5, 3, one, 'HNE', { first: 999 }), /^Error: msr_unpack\(.+\): Unknown blockette length for type 999$/m],
        ['an output file which can not be created', Buffer.concat([makeRecord(5, 3, one), makeRecord(5, 3, one, 'HNN', { net: 'A/' })]), /^Cannot open output file: A\/\..+ \(No such file or directory\)$/m],
    ]) {
        for (let readWithData of [true, false]) {
            it(`rejects when the converter reports an error, even with exit code 0 and output files (readWithData=${readWithData}): ${name}`, async function() {
                let r = await conv(buf, { readWithData })
                let fd = rejected(r, msgError)
                let [label, safe, detail] = r.calls[0]
                assert.deepEqual([label, safe], [labelError, { step: 'exec', errType: 'string' }])
                assert.equal(re.test(detail), true, detail)
                assert.equal(fs.readdirSync(fd).filter((v) => v.endsWith('.csv')).length >= 1, true) //已寫出之檔留在保留夾
            })
        }
    }

    it(`rejects when an output file can not be written because its name is taken`, async function() {
        cp.spawn = function(prog, args, opt, ...rest) {
            fs.mkdirSync(path.join(opt.cwd, nameBase))
            return spawnOri.call(this, prog, args, opt, ...rest)
        }
        let r = await conv(Buffer.concat([makeRecord(5, 3, one), makeRecord(5, 3, one, 'HNN')]))
        rejected(r, msgError)
        assert.equal(r.calls[0][2].startsWith(`Cannot open output file: ${nameBase} (`), true, r.calls[0][2])
    })

    for (let [name, msg, chas] of [
        ['two channels which differ only in letter case', msgCase, ['HNE', 'hne']],
        ['two of three channels', msgCase, ['HNE', 'HNN', 'HnE']],
        ['the same channel twice at the same time', msgSame, ['HNE', 'HNN', 'HNE']],
        ['the same channel twice at the same time, in lower case', msgSame, ['hne', 'HNN', 'hne']],
    ]) {
        for (let readWithData of [true, false]) {
            it(`rejects when an output file overwrote another one (readWithData=${readWithData}): ${name}`, async function() {
                let r = await conv(Buffer.concat(chas.map((v, i) => makeRecord(5, 1, f64([i]), v))), { readWithData })
                let n = chas.length
                assert.deepEqual(r.calls.map((v) => v.slice(0, 2)), [[labelOver, { step: 'overwrite', expected: n, actual: n - 1 }]])
                assert.deepEqual(r.calls[0][2].SIDs.slice().sort(), chas.map((v) => `SE_RST01_00_${v}`).sort())
                assert.deepEqual(r.calls[0][2].names.length, n - 1)
                rejected(r, msg)
            })
        }
    }

    //只差大小寫之頻道亦出現於他時刻者: 只看實際寫入同一檔之頻道. [名稱, 訊息, 各記錄之[頻道, 起始時刻往後之毫秒], 檔數]
    for (let [name, msg, rows, nFile] of [
        ['the same channel twice, and the other letter case at another time', msgSame, [['HNE', 0], ['HNE', 0], ['hne', 100]], 2],
        ['the same, with the other letter case first', msgSame, [['hne', 100], ['HNE', 0], ['HNE', 0]], 2],
        ['two letter cases at the same time, and the first one at another time too', msgCase, [['HNE', 0], ['hne', 0], ['HNE', 100]], 2],
        ['two letter cases at the same time, and the second one at another time too', msgCase, [['HNE', 0], ['hne', 0], ['hne', 100]], 2],
        ['both causes in one file', msgCase, [['HNE', 0], ['HNE', 0], ['hne', 0]], 1],
        ['both causes in different files', msgCase, [['HNE', 0], ['HNE', 0], ['HNN', 0], ['hnn', 0], ['HNN', 100]], 3],
        ['both causes in one file, where the first and the last one are the same channel', msgSame, [['HNE', 0], ['hne', 0], ['HNE', 0], ['hne', 100]], 2],
    ]) {
        for (let readWithData of [true, false]) {
            it(`names a cause which did happen when an output file overwrote another one (readWithData=${readWithData}): ${name}`, async function() {
                let r = await conv(Buffer.concat(rows.map(([cha, ms], i) => makeRecord(5, 1, f64([i]), cha, { ms }))), { readWithData })
                assert.deepEqual(r.calls.map((v) => v.slice(0, 2)), [[labelOver, { step: 'overwrite', expected: rows.length, actual: nFile }]])
                assert.deepEqual(r.calls[0][2].SIDs.slice().sort(), rows.map((v) => `SE_RST01_00_${v[0]}`).sort())
                rejected(r, msg)
            })
        }
    }

    //測站代碼含非ASCII位元組者(標頭受損之檔), 成因之判定亦同
    for (let [name, sta] of [['UTF-8', [0xc3, 0xa9, 0x41]], ['bytes which are not UTF-8', [0xe9, 0x41, 0xff]]]) {
        for (let [cause, msg, rows] of [
            ['two letter cases', msgCase, [['HNE', 0], ['hne', 0], ['HNE', 100]]],
            ['the same channel twice', msgSame, [['HNE', 0], ['HNE', 0], ['hne', 100]]],
        ]) {
            it(`names the cause also for a station code with ${name}: ${cause}`, async function() {
                let r = await conv(Buffer.concat(rows.map(([cha, ms], i) => {
                    let b = makeRecord(5, 1, f64([i]), cha, { ms })
                    Buffer.from(sta).copy(b, 8)
                    return b
                })))
                assert.deepEqual(r.calls.map((v) => v.slice(0, 2)), [[labelOver, { step: 'overwrite', expected: 3, actual: 2 }]])
                rejected(r, msg)
            })
        }
    }

    it(`closes the output files after looking for the cause of an overwritten one, also when reading them fails`, async function() {
        let bk = { openSync: fs.openSync, closeSync: fs.closeSync, readSync: fs.readSync }
        let buf = Buffer.concat([makeRecord(5, 1, f64([1])), makeRecord(5, 1, f64([2]), 'hne'), makeRecord(5, 1, f64([3]), 'HNE', { ms: 100 })])
        for (let isBad of [false, true]) {
            let nOpen = 0
            let live = new Set()
            fs.openSync = (p, ...a) => {
                let fd = bk.openSync(p, ...a)
                if (path.extname(String(p)) === '.csv') {
                    nOpen++
                    live.add(fd)
                }
                return fd
            }
            fs.closeSync = (fd) => {
                live.delete(fd)
                return bk.closeSync(fd)
            }
            fs.readSync = (fd, ...a) => {
                if (isBad && live.has(fd)) {
                    throw new Error('can not read')
                }
                return bk.readSync(fd, ...a)
            }
            let r = null
            try {
                r = await conv(buf)
            }
            finally {
                Object.assign(fs, bk)
            }
            assert.deepEqual([nOpen >= 1, live.size], [true, 0])
            rejected(r, isBad ? msgSame : msgCase) //檔首讀不到者無從得知最後寫入之頻道
            clean()
        }
    })

    it(`README and JSDoc list the rejections for an output folder that is gone or has a path that is too long, as execProcess of wsemi words them`, async function() {
        let readme = fs.readFileSync('README.md', 'utf8')
        let src = fs.readFileSync('src/WDataMseed.mjs', 'utf8')
        for (let [msg, fdOutPre, isGone] of [
            ['invalid cwd: must be an existing folder', '_', true],
            ['invalid cwd: must not be longer than 258 characters on Windows', 'x'.repeat(220), false],
        ]) {
            let fd = ''
            cp.spawn = function(prog, args, opt, ...rest) {
                fd = opt.cwd
                if (isGone) {
                    fs.rmSync(fd, { recursive: true, force: true })
                }
                return spawnOri.call(this, prog, args, opt, ...rest)
            }
            let r = await conv(base, { fdOutPre })
            assert.equal(fd.length > 258, !isGone) //前提: 只有後者逾上限
            assert.deepEqual([r.ok, r.v], [false, `spawn[ENOENT]:\n${msg}\noutput folder kept for inspection: ${fd}`])
            assert.deepEqual(r.calls.map((v) => v[1].step), isGone ? ['list'] : []) //已不存在者另出一則無法列出輸出夾之診斷
            for (let c of [readme, src]) {
                assert.equal(c.includes(`spawn[ENOENT]:\\n${msg}\``), true, msg)
            }
            clean()
        }
    })

    it(`control: channels which differ in more than letter case, or in time, give one item each and no diagnostic`, async function() {
        let r = await conv(Buffer.concat([makeRecord(5, 1, f64([1]), 'HNE'), makeRecord(5, 1, f64([2]), 'HNe', { ms: 100 }), makeRecord(5, 1, f64([3]), 'HNN')]))
        assert.deepEqual([r.ok, r.calls, r.v.map((v) => v.data.records[0]).sort()], [true, [], [1, 2, 3]])
    })

    it(`rejects with a fixed string when the converter writes neither an output file nor a message (sample rate 0, or no sample)`, async function() {
        for (let buf of [makeRecord(0, 3, Buffer.from('abc'), 'LOG', { rate0: true }), makeRecord(5, 0, Buffer.alloc(0))]) {
            let r = await conv(buf)
            assert.deepEqual([r.ok, r.v, r.calls], [false, `the converter wrote no output file\noutput folder kept for inspection: ${kept()[0]}`, []])
            clean()
        }
    })

    //README〈已知限制〉所載執行檔之行為
    it(`known limits: 32-bit and 64-bit floats have 8 and 10 significant digits, and only heads.start_time gives the time of data before 1970 with a fraction of a second`, async function() {
        let f32 = Buffer.alloc(4)
        f32.writeFloatBE(1.23456789)
        let r = await conv(Buffer.concat([
            makeRecord(4, 1, f32, 'AAA'),
            makeRecord(5, 1, f64([1.2345678901234567]), 'BBB'),
            makeRecord(5, 1, f64([1]), 'CCC', { year: 1965, frac: 2500 }),
        ]))
        assert.deepEqual([r.ok, r.calls], [true, []])
        assert.deepEqual(r.v.map((v) => [v.name, v.data.heads.start_time, v.data.records]), [
            ['SE.RST01.00.AAA.D.2020-09-17T013552.000000.csv', '2020-09-17T01:35:52.000000Z', [1.2345679]],
            ['SE.RST01.00.BBB.D.2020-09-17T013552.000000.csv', '2020-09-17T01:35:52.000000Z', [1.23456789]],
            ['SE.RST01.00.CCC.D.1965-01-01T000000.-750000.csv', '1965-01-01T00:00:00.250000Z', [1]],
        ])
    })

})
