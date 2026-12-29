import path from 'path'
import cp from 'child_process'


//測試用子行程腳本: 以相對路徑呼叫主函數, 於其等待期間(呼叫已返回Promise而尚未完成)改變工作路徑, 把結果以JSON輸出到stdout
//用法: node test/tools/childChdir.mjs <src/WDataMseed.mjs之file URL> <輸入檔之相對路徑> <改往之工作路徑>
//dirs為轉換期間輸出夾之上層; 執行檔取得方式與暫存夾由環境變數繼承自父行程
let [, , href, fp, fdNext] = process.argv
let dirs = []
let spawnOri = cp.spawn
cp.spawn = function(prog, args, opt, ...rest) {
    dirs.push(path.dirname(opt.cwd))
    return spawnOri.call(this, prog, args, opt, ...rest)
}
let { default: wds } = await import(href)
let out = { err: null, records: [] }
let pm = wds(fp)
process.chdir(fdNext)
await pm
    .then((rs) => {
        out.records = rs.map((v) => v.data.records)
    })
    .catch((err) => {
        out.err = String(err)
    })
out.cwd = process.cwd()
out.dirs = dirs
process.stdout.write(`\n#RESULT#${JSON.stringify(out)}`)
