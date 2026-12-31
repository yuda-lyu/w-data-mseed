import fs from 'fs'
import path from 'path'
import cp from 'child_process'
import assert from 'assert/strict'
import { pathToFileURL } from 'url'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import wds from '../src/WDataMseed.mjs'
import { setBinEnv } from './tools/binEnv.mjs'


function isWindows() {
    return process.platform === 'win32'
}


//規格對應: README與JSDoc之範例於安裝套件後之專案內原樣存檔即可執行, 註解所列之輸出與實際相符; README〈失敗時之訊息〉與〈選項〉涵蓋程式內之全部固定訊息
//安裝後之專案以本地之node_modules/w-data-mseed/代表(轉呼叫本庫src, 並放套件所附之樣本檔), 執行檔取自本機鏡像, 不連網
describe(`README and JSDoc examples`, function() {
    this.timeout(60000)

    let env = null
    let fdProj = ''
    let readme = fs.readFileSync('README.md', 'utf8').replaceAll('\r\n', '\n')
    let src = fs.readFileSync('src/WDataMseed.mjs', 'utf8').replaceAll('\r\n', '\n')

    //blocks, README內之程式區塊(縮排者去除縮排)
    let blocks = [...readme.matchAll(/^( *)```alias\n([\s\S]*?)\n *```$/gm)].map((m) => m[2].split('\n').map((v) => v.slice(m[1].length)).join('\n'))
    let examples = blocks.filter((v) => v.includes('import WDataMseed from'))

    before(function() {
        env = setBinEnv('readmeExamples')
        fdProj = path.join(env.fdt, 'project')
        let fdPkg = path.join(fdProj, 'node_modules', 'w-data-mseed')
        fs.mkdirSync(path.join(fdPkg, 'test'), { recursive: true })
        fs.writeFileSync(path.join(fdPkg, 'package.json'), JSON.stringify({ name: 'w-data-mseed', version: '0.0.0', main: 'index.mjs' }))
        fs.writeFileSync(path.join(fdPkg, 'index.mjs'), `export { default } from ${JSON.stringify(pathToFileURL(path.resolve('src/WDataMseed.mjs')).href)}\n`)
        fs.copyFileSync('test/g.mseed', path.join(fdPkg, 'test', 'g.mseed'))
    })

    after(function() {
        env.restore()
    })

    //runCode, 將程式存為專案內之檔並執行, 回傳標準輸出
    let runCode = (name, code) => {
        fs.writeFileSync(path.join(fdProj, name), code)
        let r = cp.spawnSync(process.execPath, [name], { cwd: fdProj, windowsHide: true, encoding: 'utf8' })
        assert.deepEqual([r.status, r.stderr], [0, ''])
        return r.stdout
    }

    //expected, 程式內以註解列出之輸出(console.log之後各註解列, 首列可帶`=> `)
    let expected = (code) => code.split('\n').map((v) => v.trim()).filter((v) => v.startsWith('// ')).map((v) => v.slice(3).replace(/^=> /, '')).join('\n')

    it(`has the examples to run`, function() {
        assert.equal(examples.length, 3) //安裝後之範例、離線準備、用法
    })

    if (isWindows()) {

        for (let [i, code] of examples.entries()) {
            it(`README example ${i + 1} runs as it is in a project with the package installed`, function() {
                let out = runCode(`readme${i + 1}.mjs`, code)
                if (code.includes('ensureBins')) {
                    assert.equal(out.trim(), `{\n  mseed2ascii: ${JSON.stringify(env.groupDir).replaceAll('"', `'`)}\n}`)
                    return
                }
                assert.equal(expected(code).length > 100, true) //前提: 有列出輸出
                assert.equal(out.trim(), expected(code))
            })
        }

        it(`opt.funLog receives the warnings of opt.debug with the arguments given in README`, async function() {
            getOptReader.resetWarned()
            let calls = []
            await wds('./no-such-file', { debug: true, readWithData: 'x', funLog: (...a) => calls.push(a) }).catch(() => {})
            assert.equal(calls.length, 1)
            assert.deepEqual([calls[0].length, typeof calls[0][0], calls[0][1]], [2, 'string', { fn: 'w-data-mseed WDataMseed', reason: 'invalid', key: 'readWithData' }])
        })

        it(`the JSDoc example of the main function runs as it is and gives the listed output`, function() {
            let m = /\* @example\n([\s\S]*?)\n \*\//.exec(src)
            let code = m[1].split('\n').map((v) => v.replace(/^ \* ?/, '')).join('\n')
            assert.equal(runCode('jsdoc.mjs', code).trim(), expected(code.replace(/^ *\/\/\w+$/gm, '')))
        })

    }

    it(`README gives the arguments of both kinds of calls of opt.funLog, and only the options of ensureBins which it takes`, function() {
        let row = (key) => readme.split('\n').find((v) => v.startsWith(`| \`${key}\` |`))
        assert.equal(row('funLog').includes('`(label, safe, detail) => {}`') && row('funLog').includes('`(msg, { fn, reason, key }) => {}`'), true, row('funLog'))
        assert.equal(row('debug').includes('`funLog`'), true, row('debug'))
        let line = readme.split('\n').find((v) => v.startsWith('- **Options of `ensureBins(opt)`**'))
        assert.deepEqual([...line.slice(0, line.indexOf('.')).matchAll(/`(\w+)`/g)].map((m) => m[1]), ['names', 'cacheDir', 'mirror', 'offline', 'onProgress'])
    })

    it(`README lists every fixed rejection and every diagnostic label of the main function`, function() {
        let msgs = [...src.matchAll(/(?:rejectKeep|Promise\.reject|new Error|errData)\((?:'([^']+)'|`([^`]+)`)/g)].map((m) => m[1] || m[2])
        msgs = msgs.filter((v) => !/\$\{msg\}/.test(v)).map((v) => v.replace(/\$\{fnExe\}/g, 'mseed2ascii.exe'))

        //由相依套件或運算式組成者
        msgs.push('the converter wrote no output file', 'can not create the output folder', 'can not read the output file', 'invalid opt: must be a readable object', 'invalid opt.fdOutPre: must be a non-empty string', 'invalid opt.fdOutPre: must not contain a NUL character', '[E_OFFLINE_MISSING]', 'code[<', 'spawn[<', 'spawn[ENOENT]:\\ninvalid cwd: must be an existing folder', 'spawn[ENOENT]:\\ninvalid cwd: must not be longer than 258 characters on Windows', 'No SEED data detected')
        let labels = [...src.matchAll(/'\[w-data-mseed\] ([^']+)'/g)].map((m) => m[1])
        assert.equal(msgs.length >= 10 && labels.length >= 10, true, `${msgs.length}, ${labels.length}`)
        let sec = readme.slice(readme.indexOf('### 失敗時之訊息'), readme.indexOf('### 已知限制'))
        for (let v of [...msgs, ...labels]) {
            assert.equal(sec.includes(v), true, `README lacks: ${v}`)
        }
    })

})
