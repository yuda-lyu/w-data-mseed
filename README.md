# w-data-mseed
A tool for miniSEED(mseed) data.

![language](https://img.shields.io/badge/language-JavaScript-orange.svg) 
[![npm version](http://img.shields.io/npm/v/w-data-mseed.svg?style=flat)](https://npmjs.org/package/w-data-mseed) 
[![license](https://img.shields.io/npm/l/w-data-mseed.svg?style=flat)](https://npmjs.org/package/w-data-mseed) 
[![npm download](https://img.shields.io/npm/dt/w-data-mseed.svg)](https://npmjs.org/package/w-data-mseed) 
[![npm download](https://img.shields.io/npm/dm/w-data-mseed.svg)](https://npmjs.org/package/w-data-mseed) 
[![jsdelivr download](https://img.shields.io/jsdelivr/npm/hm/w-data-mseed.svg)](https://www.jsdelivr.com/package/npm/w-data-mseed)

## 定位
解析miniSEED地震波形資料之工具(僅限Windows)

## 何時用 / 不適用
- 適用:於 Windows 將 `.mseed` 檔讀為各連續資料段之表頭與取樣值陣列(同一測道有缺口時分為多段)
- 適用:只要轉出 GeoCSV 檔而自行讀取者(`opt.readWithData=false`)
- 適用:離線部署,以 `ensureBins` 預先備妥執行檔(見〈External executable〉)
- 不適用:Linux、macOS(直接 reject)
- 不適用:寫出或修改 miniSEED 檔
- 不適用:波形之頻譜分析與濾波,請用 w-fft

## API 一覽
<!-- wpt:api:start -->

| 名稱 | 參數 | 說明 |
| --- | --- | --- |
| WDataMseed | fp, [opt], [opt.fdOutPre], [opt.readWithData], [opt.logDetail], [opt.funLog], [opt.debug] | 讀取miniSEED檔案，只能用於Windows作業系統 |
| ensureBins | [opt] | 以WDataMseed.ensureBins取用(無具名匯出): 取得本套件之外部執行檔組mseed2ascii(mseed2ascii.exe與其相鄰之cygwin1.dll、cygz.dll): 首次使用時下載(或自鏡像取得)並以bin/manifest.json之SHA-256與大小逐檔校驗, 整組原子放入快取, 之後自快取取得(亦校驗) |

<!-- wpt:api:end -->

## Core
> `w-data-mseed` is basing on `mseed2ascii` of IRIS.

## Installation

### Using npm(ES6 module):
```alias
npm i w-data-mseed
```

#### Example:
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-data-mseed/blob/master/g.mjs)]
```alias
import WDataMseed from 'w-data-mseed'

async function test() {

    //fp, the sample file which comes with the package
    let fp = './node_modules/w-data-mseed/test/g.mseed'

    //WDataMseed
    let r = await WDataMseed(fp)
    console.log(r)
    // [
    //   {
    //     name: 'SE.RST01.00.HNE.D.2020-09-17T013552.000000.csv',
    //     path: null,
    //     data: { heads: [Object], records: [Array], text: '' }
    //   },
    //   {
    //     name: 'SE.RST01.00.HNN.D.2020-09-17T013552.000000.csv',
    //     path: null,
    //     data: { heads: [Object], records: [Array], text: '' }
    //   },
    //   {
    //     name: 'SE.RST01.00.HNZ.D.2020-09-17T013552.000000.csv',
    //     path: null,
    //     data: { heads: [Object], records: [Array], text: '' }
    //   }
    // ]

}
test()
    .catch((err) => {
        console.log('catch', err)
    })

```

### External executable

The package converts through `mseed2ascii.exe` (Windows only), which must sit next to two Cygwin runtime libraries. **None of them is part of the npm package**: the package contains only the manifest `bin/manifest.json`, which records the source, SHA-256 and size of each file.

| File | Purpose | Source |
|---|---|---|
| `mseed2ascii.exe` | miniSEED to ASCII / GeoCSV converter (version 2.6) | `bin/mseed2ascii/` of the GitHub repository `yuda-lyu/w-data-mseed`, pinned to the commit recorded in `bin/manifest.json` |
| `cygwin1.dll`, `cygz.dll` | Cygwin runtime libraries that `mseed2ascii.exe` loads from its own folder | same folder |

The three files form one **bundle** (`mseed2ascii`): they are fetched, checked and placed together, and a copy of the `.exe` alone does not start (Windows error `0xC0000135`, missing dll).

- **First use**: the first call that needs the converter downloads the three files from `https://raw.githubusercontent.com/yuda-lyu/w-data-mseed/<commit>/bin/mseed2ascii/<file>`, checks each one against the SHA-256 and size in `bin/manifest.json`, and publishes the whole folder at once as `<package root>/bin-cache/<bundle id>/`. Nothing is downloaded when the package is installed. Later calls take the folder from the cache and check every file again before use (once per process, again if a file changes). If any file does not match, the whole bundle is fetched again and nothing from the bad download is left behind.
- **`WDataMseed.ensureBins()`** does the same ahead of time (for example on a build machine) and resolves to `{ mseed2ascii: '<absolute path of the folder>' }`; the files are in `bins.bundles.mseed2ascii.files` (`'mseed2ascii.exe'`, `'cygwin1.dll'`, `'cygz.dll'`). It reads the environment variables below.
- **Options of `ensureBins(opt)`** are `names`, `cacheDir`, `mirror`, `offline` and `onProgress`. They are the options of the same names of `fsEnsureBins` of `wsemi`, and take precedence over the environment variables, but only for that one call: `WDataMseed()` has no such options and reads the environment variables only, so files put elsewhere by `cacheDir` are not found by it.
  - The folder given in `cacheDir` holds the bundle directly, `<cacheDir>/<bundle id>/`; the folder given in `W_BIN_CACHE` has the package name in between, `<W_BIN_CACHE>/w-data-mseed/<bundle id>/`. To prepare with `cacheDir` what a later `W_BIN_CACHE=<folder>` or `W_BIN_MIRROR=<folder>` will read, give `cacheDir: '<folder>/w-data-mseed'`.
- **Environment variables** (read by `ensureBins()` and by every call that converts):
  - `W_BIN_CACHE=<folder>`: keep the cache in `<folder>/w-data-mseed/<bundle id>/` instead of the package folder (use it when `node_modules` is read-only; several packages can share one folder).
  - `W_BIN_MIRROR=<folder or http(s) base URL>`: look in the mirror before GitHub. The layout is `<mirror>/w-data-mseed/<bundle id>/<file>`. A file from the mirror is checked against the manifest like any other, so a mirror cannot supply a different file; a file that does not match is refused and the next source is tried.
  - `W_BIN_OFFLINE=1`: never connect to GitHub; use only the cache and the mirror. When a file of the bundle is missing the call rejects with `code: 'E_OFFLINE_MISSING'`. The message only says that the bundle is missing and how to prepare it (it carries no SHA-256 and no path); the whole bundle (every file with its SHA-256 and size) and the exact cache and mirror folders where it must be put are in `err.missing[]` of the error (see the next item).
- **Where to put the files when they are missing offline**: read them from `err.missing[]` of the `Error` that `ensureBins()` rejects with. The item `err.missing[0]` is the bundle: `cachePath` is the bundle folder in the cache, `mirrorPath` is the bundle folder in the mirror (`null` when no mirror is set), and `bundle.files[]` lists every file of the bundle with `path`, `sha256`, `size`, `cachePath`, `mirrorPath` and `url`. Put the whole bundle in `cachePath` or `mirrorPath`:

  ```alias
  try {
      await WDataMseed.ensureBins()
  }
  catch (err) {
      if (err.code === 'E_OFFLINE_MISSING') {
          console.log(err.missing) //[ { name: 'mseed2ascii', cachePath, mirrorPath, bundle: { id, files: [ { path, sha256, size, cachePath, mirrorPath, url, ... } ] }, ... } ]
      }
  }
  ```

- **Offline deployment** (a machine that cannot reach GitHub):
  1. On a machine with network access set `W_BIN_CACHE` to an empty folder and run a script that calls `ensureBins()` once:

     ```alias
     // prepare.mjs
     import WDataMseed from 'w-data-mseed'
     console.log(await WDataMseed.ensureBins())
     ```

     (PowerShell: `$env:W_BIN_CACHE='D:\mirror'; node prepare.mjs`.) The folder now holds `w-data-mseed/<bundle id>/` with the three files.
  2. Copy the whole folder to the offline machine and set `W_BIN_MIRROR=<that folder>` (and `W_BIN_OFFLINE=1` to forbid any network access). The first use copies the verified bundle into the local cache.
- **A failure to obtain the executable** makes `WDataMseed()` reject with a string that starts with the error code. For a missing bundle offline it is `[E_OFFLINE_MISSING] mseed2ascii: missing from the cache and the mirror while offline; for offline preparation call ensureBins() and read err.missing[] (cachePath, mirrorPath) to get where to put it` (no SHA-256, path or URL in it); `ensureBins()` itself rejects with an `Error` that has a `code` (`E_OFFLINE_MISSING`, `E_HASH_MISMATCH`, `E_SIZE_MISMATCH`, `E_HTTP`, `E_NETWORK`, …) and, for `E_OFFLINE_MISSING`, a `missing` array.

#### Included tool and license

`mseed2ascii` (IRIS Data Management Center, <https://github.com/iris-edu/mseed2ascii>) is licensed under the **GNU General Public License v3**. The license text (`mseed2ascii-2.6/LICENSE`), the complete source of the version in use (`mseed2ascii-2.6/src/`, `mseed2ascii-2.6/libmseed/`), the documentation (`mseed2ascii-2.6/doc/`) and the Cygwin build steps (`mseed2ascii-2.6/說明.md`) are kept in the GitHub repository `yuda-lyu/w-data-mseed`, not in the npm package. `cygwin1.dll` (Cygwin 3.3.4-2, LGPL v3 or later with the Cygwin linking exception, plus BSD-like newlib parts) and `cygz.dll` (zlib 1.2.12, zlib license) are the Cygwin runtime libraries the executable was built against; their full license texts, the exact versions and where the texts come from are in the `licenses/` folder of the repository and of the npm package (start with `licenses/README.md`).

### Breaking changes: external executable

- `mseed2ascii.exe`, `cygwin1.dll`, `cygz.dll` and the folder `mseed2ascii-2.6/` are no longer inside the npm package. The first conversion needs network access to GitHub or a mirror (see above); machines that cannot do either must be prepared as described under *Offline deployment*.
- The executable is no longer looked up under the working directory (`./mseed2ascii-2.6/` or `./node_modules/w-data-mseed/mseed2ascii-2.6/`): it is found through the cache, so the process may run from any working directory.
- A conversion no longer changes `process.cwd()`. It used to call `process.chdir()` into the temporary output folder and back, so two conversions running at the same time could restore each other's folder (one of them failed, or the process was left in a folder that had been deleted). The output folder is now passed to the converter as the working directory of its child process.
- A failure to obtain the executable rejects `WDataMseed()` with the string described above. Before, a missing executable rejected with `can not find folder for mseed2ascii`.
- A file without miniSEED data now rejects with the message of `mseed2ascii` (for example `Error reading <output folder>\temp.mseed: No SEED data detected`); before, the rejection value was `null`.
- The temporary output folder (`opt.fdOutPre` + time + random suffix, default prefix `_`) is now created in the operating system's temporary folder (`os.tmpdir()`, read at each call) instead of the working directory the module was loaded from, so nothing appears in the caller's working directory. On success with `readWithData: true` it is deleted as before; with `readWithData: false` it is kept and `path` of each result points into it (the caller deletes it). `fdOutPre` is still the prefix of the folder name; a relative value is resolved against `os.tmpdir()`, an absolute value is used as given.
- When a conversion fails after the output folder was created (the copy of the input fails, or the converter produces no output file), the folder is kept for inspection, as before, and the last line of the rejection string now gives its absolute path: `output folder kept for inspection: <absolute path>`. Code that matched the whole rejection string must match its beginning instead.
- The converter is now started through `execProcess` of `wsemi` (>= 1.9.33, option `cwd`) instead of a spawn helper of this package; conversions and results are unchanged. When the converter exits with a code other than 0 and writes no file, the rejection still begins with `code[<exit code>]:\n<output>`. When it can not be started, the rejection now begins with `spawn[<error code>]:\noperation failed (code <error code>)`, or, if the temporary output folder no longer exists at that moment (for example it was removed by another process), with `spawn[ENOENT]:\ninvalid cwd: must be an existing folder`; before, it carried the message of Node.js, which names the executable (`spawn <path of mseed2ascii.exe> ENOENT`). All forms of the rejection are listed under 〈失敗時之訊息〉.

## 用法
僅限 Windows;首次轉檔會下載執行檔(離線部署見〈External executable〉).下例讀取套件所附之樣本檔,安裝後可直接執行:

```alias
import WDataMseed from 'w-data-mseed'

let r = await WDataMseed('./node_modules/w-data-mseed/test/g.mseed')

console.log(r.map((v) => v.name))
// => [
//   'SE.RST01.00.HNE.D.2020-09-17T013552.000000.csv',
//   'SE.RST01.00.HNN.D.2020-09-17T013552.000000.csv',
//   'SE.RST01.00.HNZ.D.2020-09-17T013552.000000.csv'
// ]

console.log(r[0].data.heads)
// => {
//   dataset: 'GeoCSV 2.0',
//   SID: 'SE_RST01_00_HNE',
//   sample_count: '84001',
//   sample_rate_hz: '200',
//   start_time: '2020-09-17T01:35:52.000000Z',
//   field_unit: 'Counts',
//   field_type: 'FLOAT'
// }

console.log(r[0].data.records.slice(0, 5))
// => [
//   -0.1404322083,
//   0.1456636897,
//   -0.1435062945,
//   0.1074873699,
//   -0.05125207652
// ]

console.log(JSON.stringify(r[0].data.text))
// => ""
```

每項 `data` 皆為 `{ heads, records, text }`:

| 頻道 | `heads.field_type` | `records` | `text` | `heads.sample_count` |
| --- | --- | --- | --- | --- |
| 數字 | `FLOAT`、`INTEGER` | 數字陣列 | 空字串 | 取樣值個數 |
| 文字(encoding 0,如紀錄頻道) | `ASCII` | 空陣列 | 記錄之原文 | 位元組數(不是字元數) |

文字頻道之限制:

- `text` 以 UTF-8 解碼,非 UTF-8 之位元組成為 U+FFFD 而無法還原;需原位元組者以 `readWithData: false` 取輸出檔自行讀取(標頭 9 列之後為原位元組,末尾多一個執行檔所加之換行).
- 執行檔不輸出取樣率為 0 之記錄,故這類文字頻道不會出現在結果中.

### 選項

| 選項 | 預設 | 說明 |
| --- | --- | --- |
| `fdOutPre` | `'_'` | 暫存輸出夾之夾名前綴,相對名稱建於 `os.tmpdir()` 下,絕對路徑則於該處建立;給了而無效即 reject |
| `readWithData` | `true` | `false` 時不讀取輸出檔:`data` 為 `null`,`path` 為輸出檔位置,輸出夾由呼叫端自行刪除 |
| `logDetail` | `false` | `true` 時診斷改輸出細節,可能含路徑與執行檔之訊息 |
| `funLog` | `null` | 輸出函數,給予時診斷與 `debug` 之警告只交給它而不寫主控台.兩者之引數不同:診斷為 `(label, safe, detail) => {}`(見〈診斷〉);`debug` 之警告為 `(msg, { fn, reason, key }) => {}`,只有兩個引數 |
| `debug` | `false` | `true` 時於 `readWithData` 給了而無效時警告,有 `funLog` 者交給它,否則以 `console.warn` 輸出.同一警告於每個行程只出現一次,其後之呼叫即使換了 `funLog` 亦不再出現(`wsemi` 選項讀取之共同行為) |

`fp` 與 `fdOutPre` 為相對路徑者,以呼叫當下之工作路徑與暫存夾為準,其後呼叫端改變工作路徑不影響.

### 失敗時之訊息

`WDataMseed()` 失敗時一律以字串 reject.輸出夾建立後才失敗者,該夾保留供查找,字串最後一行為 `output folder kept for inspection: <輸出夾之絕對路徑>`;比對訊息時請比對開頭.

輸出夾建立之前(無最後一行):

| 情形 | reject 之字串 |
| --- | --- |
| 作業系統不是 Windows | `operating system is not windows` |
| `opt` 給了而非一般物件 | `invalid opt: must be a readable object` |
| `opt.fdOutPre` 不是非空字串 | `invalid opt.fdOutPre: must be a non-empty string` |
| `opt.fdOutPre` 含 NUL | `invalid opt.fdOutPre: must not contain a NUL character` |
| `fp` 不存在、為資料夾或懸空連結 | `fp is not a file` |
| 取不到執行檔 | `[<錯誤碼>] <訊息>`,如 `[E_OFFLINE_MISSING] …`(見〈External executable〉) |
| 取得之檔案組內沒有執行檔 | `can not find mseed2ascii.exe in the bundle mseed2ascii` |
| 輸出夾建立失敗 | `can not create the output folder (code <錯誤碼>)`,沒有系統錯誤碼者無括號部分 |

輸出夾建立之後(另有最後一行):

| 情形 | reject 之字串開頭 |
| --- | --- |
| 複製輸入檔失敗 | `fsCopyFile error` |
| 複製後找不到輸入檔之副本 | `fpIn is not file` |
| 執行檔無法啟動 | `spawn[<錯誤碼>]:\noperation failed (code <錯誤碼>)`;輸出夾已被他處刪除者為 `spawn[ENOENT]:\ninvalid cwd: must be an existing folder`;輸出夾之絕對路徑逾 258 字元者為 `spawn[ENOENT]:\ninvalid cwd: must not be longer than 258 characters on Windows`,請縮短 `fdOutPre` 或暫存夾之路徑 |
| 執行檔之離開碼不為 0 且沒有輸出檔 | `code[<離開碼>]:\n<執行檔之輸出>` |
| 執行檔之離開碼為 0 而沒有輸出檔 | 執行檔之輸出原文,可能多行且含路徑,如輸入不是 miniSEED 時之 `Error reading <輸出夾>\temp.mseed: No SEED data detected`;輸出夾無法列舉時亦為執行檔之輸出原文 |
| 執行檔沒有輸出檔也沒有訊息(記錄皆無取樣值或取樣率皆為 0) | `the converter wrote no output file` |
| 執行檔回報讀取或寫入錯誤,或離開碼不為 0,而仍寫出部分輸出檔 | `the converter reported an error, the output files may be incomplete` |
| 只差大小寫之頻道,其輸出檔互相覆蓋 | `some channels differ only in letter case and their output files overwrote each other` |
| 同一頻道有起始時刻相同之數段,其輸出檔互相覆蓋 | `some parts of a channel start at the same time and their output files overwrote each other` |
| 讀取輸出檔失敗 | `can not read the output file` |
| 輸出檔逾 536870888 位元組(Node.js 單一字串之長度上限) | `the output file is too large to read, set opt.readWithData to false` |
| 輸出檔之內容無法判讀,或資料量與標頭不符 | `can not parse the output file` |

### 診斷

診斷不改變回傳,預設於主控台印出固定標籤與摘要(`step`、`errType`、`errCode`、`line`、`expected`、`actual`),不含路徑與執行檔之訊息;細節以 `logDetail` 或 `funLog` 取得.標籤前皆有 `[w-data-mseed] `.

| `step` | 標籤 | 結果 |
| --- | --- | --- |
| `copy` | `can not copy the input file` | reject |
| `input` | `can not find the copied input file` | reject |
| `list` | `can not list the output folder` | reject |
| `exec` | `the converter reported an error but wrote output files` | reject |
| `warn` | `the converter reported a warning`:執行檔之其他訊息,如檔尾之記錄不完整、取樣率與時刻不符 | 照常回傳 |
| `overwrite` | `the converter wrote fewer output files than it reported`:有輸出檔被同名者覆蓋,`expected`、`actual` 為應有與實有之檔數 | reject |
| `skip` | `the converter skipped a part of the input file`:輸入檔有一部分不是記錄而被略過,`expected`、`actual` 為檔案大小與其中未被略過之位元組數 | 照常回傳 |
| `scan` | `can not check the input file`:無法檢查有無被略過之部分 | 照常回傳 |
| `read` | `can not read the output file`、`the output file is too large to read` | reject |
| `parse` | `can not parse the output file` | reject |
| `clean` | `can not delete the output folder` | 照常回傳 |

### 已知限制

- **檔案中段毀損者,可能只得到一部分資料而仍成功.** 執行檔每次前進 128 位元組尋找下一筆記錄,標頭毀損之記錄被略過;記錄之間多出或缺少之位元組數不是 128 之倍數者,其後完好之記錄亦全部被略過.這兩種都有 `skip` 診斷,需要完整資料者請以 `funLog` 接收並自行處置.以下情形沒有診斷:只有取樣值毀損而標頭完好者;整筆被零或空白取代者;標頭未載記錄長度(無 blockette 1000)之記錄以後;舊式封裝檔.檔尾之補零、空白記錄與 SEED 控制標頭不算略過.
- **檔尾之記錄不完整者**:其餘記錄照常回傳並有 `warn` 或 `skip` 診斷;剩餘長度恰為 2 之次方(128 位元組以上)者,執行檔視為錯誤,整個 reject.
- **同一頻道有起始時刻相同之數段者**(如重複之記錄),輸出檔同名而互相覆蓋,一律 reject.請先去除重複之記錄或分成數個檔再轉檔.
- **取樣率為 0 或沒有取樣值之記錄**沒有輸出檔,不會出現在結果中;全部記錄皆如此者 reject.
- **浮點取樣值之有效位數**由執行檔決定:32 位元浮點保留 8 位有效數字,64 位元浮點保留 10 位.
- **輸出檔逾 536870888 位元組(約 512 MiB)者**無法讀入,請給 `readWithData: false`,再以串流自行讀取 `path` 之檔.
- **`name`(輸出檔名)只供辨識**,時刻以 `heads.start_time` 為準:1970 年以前且含小數秒者,檔名之小數秒為負值(如 `…T000000.-750000.csv`).

## Breaking changes

Since the version after 1.0.108:

- **The rejection for output files that overwrote each other names a cause that did happen.** `some channels differ only in letter case and their output files overwrote each other` is given when such channels wrote the same file. When a file has channels that differ only in letter case but start at different times, and one of them has parts that start at the same time, the string is `some parts of a channel start at the same time and their output files overwrote each other`. When both happened, either string may be given.
- **SEED control headers with blanks or NUL characters in the sequence number, or a NUL character after the type, give no `skip` diagnostic.** These are the forms that the converter also takes in the header of a data record.
- **The `parse` diagnostic of a text channel whose output file lacks the line break of the converter gives the line** (`line`, and `lineBreak: false` in the detail), also when the text itself ends with a line break or is cut. The rejection is the same: `can not parse the output file`.

Since the version after 1.0.107:

- **An error reported by the converter now rejects the call, even when it wrote output files.** The converter ends with exit code 0 after errors such as a record it can not decode, a channel it can not write, or a last record cut to 128, 256, … bytes. Before, the call resolved with the files that were written (missing channels, missing records or wrong samples), without notice, and with a diagnostic only when the exit code was not 0. It now rejects with a string that starts with `the converter reported an error, the output files may be incomplete`, also with `readWithData: false`. To use what was written anyway, take the output folder from the last line of the string and read its `.csv` files; to know what was wrong, give `funLog` or `logDetail: true`.
- **Channels whose codes differ only in letter case now reject** with a string that starts with `some channels differ only in letter case and their output files overwrote each other`. Before, one of them was missing and the other one could be returned under the name of the missing one. Split such a file by channel before the conversion.
- **Parts of one channel that start at the same time (for example repeated records) now reject** with a string that starts with `some parts of a channel start at the same time and their output files overwrote each other`. Before, only one of the parts was returned, not always the longest one. Remove the repeated records or split the file before the conversion.
- **An output file of more than 536870888 bytes now rejects** with a string that starts with `the output file is too large to read, set opt.readWithData to false`. Before, it rejected with `can not read the output file`, which did not tell what to do. Give `readWithData: false` and read the file as a stream.
- **An output file of a text channel that does not end with the line break of the converter now rejects** with `can not parse the output file`. Before, its last byte was dropped without a check.
- **The rejection string is never empty.** When the converter wrote neither a file nor a message (every record has a sample rate of 0 or no sample), the string now starts with `the converter wrote no output file`; before, it started with an empty line. Code that looked for the empty line must look for this text.
- **New diagnostics on successful calls:** `warn`, `skip` and `scan` (see 〈診斷〉). They do not change the result, but they appear on the console when `funLog` is not given. Before, these cases gave no notice.
- **The detail of the `read` diagnostic is now the original error of Node.js** (with the path, only with `logDetail` or `funLog`). Before, it was an error with the fixed text only.
- **A relative `fp` is resolved at the call.** Before, it was resolved again after the executable had been obtained, so a `process.chdir()` in between made the call fail or read another file of the same name. The same holds for a relative temporary folder.

Since the version after 1.0.104:

- **`opt.fdOutPre` that is given but invalid is now rejected.** A value that is not a string and an empty string used to fall back to the default `_` without notice; they now reject with `invalid opt.fdOutPre: must be a non-empty string`, and a string with a NUL character rejects with `invalid opt.fdOutPre: must not contain a NUL character`. It decides where a folder is created and later deleted. `undefined` and `null` still mean "not given". The check comes before the executable is obtained and before any folder is created.
- **`opt` that is given but is not a plain object is now rejected** with `invalid opt: must be a readable object` (a string, an array, an instance of a class, …). Only the own properties of `opt` are read; inherited ones are ignored.
- **A failure to create the output folder** (for example `fdOutPre` points below an existing file) now rejects with `can not create the output folder (code <error code>)`. Before, it rejected with `fsCopyFile error` and named a folder that did not exist.
- **A failure to read an output file** now rejects with a string that starts with `can not read the output file` and ends with the `output folder kept for inspection: <absolute path>` line. Before, it rejected with the `Error` object of Node.js, without the folder.
- **Samples that are not finite numbers are returned as they are.** `NaN`, `Infinity` and `-Infinity` in floating-point data used to become `0` in `data.records` without notice; they are now returned as `NaN`, `Infinity` and `-Infinity`. Note that `JSON.stringify` turns all three into `null`.
- **Every `data` now has a third key, `text`:** `{ heads, records, text }`. It is an empty string for a numeric channel.
- **Text channels are returned as text.** For text records (encoding 0, for example log channels; `heads.field_type` is `ASCII`), `data.text` is the text of the records and `data.records` is an empty array. Before, every line of the text became an item of `records`: `0`, or a number when the line looked like one (the text `12345` became the number 12345). Other channels of the same file are not affected. `text` is decoded as UTF-8; bytes that are not valid UTF-8 become U+FFFD.
- **An output file with unexpected content now rejects the whole call** with a string that starts with `can not parse the output file` and ends with the `output folder kept for inspection: <absolute path>` line. This happens when a numeric channel has a row that is not a number (it used to become `0`, and a blank line between rows was skipped), when the output file of a numeric channel does not end with a line break, that is, its last row is cut (its remaining digits used to be taken as the value), and when the amount of data differs from `sample_count` in the header of the output file (it used to go unnoticed): the number of rows for a numeric channel, the number of bytes for a text channel.
- **The console no longer shows paths or the output of the converter.** By default only a fixed label and a short summary (`step`, `errType`, `errCode`, `line`, `expected`, `actual`) are printed. Set `opt.logDetail: true` to print the details, or give `opt.funLog: (label, safe, detail) => {}` to receive them instead of the console.
- **The rejection string for a bundle that is missing offline** changed to the one shown under *External executable*: it names the bundle instead of its files. Other failures to obtain the executable keep the `[<error code>] <message>` form, now always on one line. The `Error` of `ensureBins()` is unchanged.
- **`opt.ver` is removed from the documentation.** It never had any effect and is still ignored when given.

`fp` may now also be a link to a miniSEED file (it used to reject with `fp is not a file`); a folder and a dangling link are still rejected.

## Documentation
To view documentation or get support, visit [docs](https://yuda-lyu.github.io/w-data-mseed/global.html).
