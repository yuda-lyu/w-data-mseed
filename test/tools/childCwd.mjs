import { pathToFileURL } from 'url'


//測試用子行程腳本: 於他處工作目錄載入套件之ensureBins並離線呼叫(無鏡像), 把所用之快取位置以JSON輸出到stdout
//預設快取尚未建立者取E_OFFLINE_MISSING所附之位置, 已建立者(曾於本套件根轉檔)取回傳之組資料夾, 二者須為同一位置
//用法: node test/tools/childCwd.mjs <src/ensureBins.mjs之絕對路徑>
//套件根須由模組位置推得而與工作目錄無關, 故快取位置應在套件根之bin-cache/下
let fp = process.argv[2]
let { default: ensureBins } = await import(pathToFileURL(fp).href)
delete process.env.W_BIN_CACHE
delete process.env.W_BIN_MIRROR
process.env.W_BIN_OFFLINE = '1'
let out = { cwd: process.cwd(), code: null, cachePath: null, message: null }
await ensureBins()
    .then((r) => {
        out.cachePath = r.mseed2ascii
    })
    .catch((err) => {
        out.code = err.code
        out.cachePath = err.missing && err.missing[0] ? err.missing[0].cachePath : null
        out.message = err.message
    })
process.stdout.write(JSON.stringify(out))
