import fs from 'fs'
import path from 'path'


//測試用共用工具: 自製miniSEED記錄. 標頭沿用樣本(test/g.mseed)首筆: SE.RST01.00.HNE, 品質碼D, 200 Hz, 2020-09-17T01:35:52, 記錄長度512, blockette 1000位於48


let sample = fs.readFileSync(path.resolve('./test/g.mseed'))


/**
 * 自製一筆記錄
 *
 * @param {Integer} enc 輸入encoding(0為文字, 3為int32, 4為float32, 5為float64), 資料一律為big endian
 * @param {Integer} n 輸入標頭所記之取樣數
 * @param {Buffer} data 輸入資料區之位元組
 * @param {String} [cha='HNE'] 輸入頻道碼
 * @param {Object} [opt={}] 輸入設定: ms為起始時刻往後之毫秒(須使秒數不進位至分); rate0為取樣率0; len為記錄長度(預設512); net為測網碼(2字元);
 *   year為起始年(該年1月1日0時0分0秒)與frac(單位0.1毫秒); offData為標頭所記之資料起點(只改標頭); no1000為抹去全部blockette; first為置於blockette 1000之前之blockette類型
 * @returns {Buffer} 回傳記錄
 */
function makeRecord(enc, n, data, cha = 'HNE', opt = {}) {
    let len = opt.len || 512
    let b = Buffer.alloc(len)
    sample.copy(b, 0, 0, Math.min(len, 512))
    let offData = b.readUInt16BE(44)
    let offBlk = b.readUInt16BE(46)
    b[offBlk + 4] = enc
    b[offBlk + 5] = 1
    b[offBlk + 6] = Math.log2(len)
    b.writeUInt16BE(n, 30)
    b.write(cha, 15, 'latin1')
    b.fill(0, offData)
    data.copy(b, offData)
    if (opt.net) {
        b.write(opt.net, 18, 'latin1')
    }
    if (opt.ms) {
        let t = b.readUInt16BE(28) + opt.ms * 10 //單位0.1毫秒
        b[26] += Math.floor(t / 10000)
        b.writeUInt16BE(t % 10000, 28)
    }
    if (opt.rate0) {
        b.fill(0, 32, 36)
    }
    if (opt.year) {
        b.writeUInt16BE(opt.year, 20)
        b.writeUInt16BE(1, 22)
        b.fill(0, 24, 28)
        b.writeUInt16BE(opt.frac || 0, 28)
    }
    if (opt.offData) {
        b.writeUInt16BE(opt.offData, 44)
    }
    if (opt.no1000) {
        b[39] = 0
        b.writeUInt16BE(0, 46)
        b.fill(0, 48, offData)
    }
    if (opt.first) {
        //資料改自128起, 48為指定類型, 56為blockette 1000
        b.fill(0, 48)
        b[39] = 2
        b.writeUInt16BE(128, 44)
        b.writeUInt16BE(48, 46)
        b.writeUInt16BE(opt.first, 48)
        b.writeUInt16BE(56, 50)
        b.writeUInt16BE(1000, 56)
        b[60] = enc
        b[61] = 1
        b[62] = Math.log2(len)
        data.copy(b, 128)
    }
    return b
}


//f64, 浮點數陣列轉encoding 5之資料區
function f64(vs) {
    let b = Buffer.alloc(vs.length * 8)
    vs.forEach((v, i) => b.writeDoubleBE(v, i * 8))
    return b
}


export { makeRecord, f64 }
