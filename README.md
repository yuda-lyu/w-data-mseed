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
| ensureBins | [opt] | 取得本套件之外部執行檔組mseed2ascii(mseed2ascii.exe與其相鄰之cygwin1.dll、cygz.dll): 首次使用時下載(或自鏡像取得)並以bin/manifest.json之SHA-256與大小逐檔校驗, 整組原子放入快取, 之後自快取取得(亦校驗) |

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
import WDataMseed from './src/WDataMseed.mjs'

async function test() {

    //fp
    let fp = './g.mseed'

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
- A file without miniSEED data now rejects with the message of `mseed2ascii` (for example `Error reading …: No SEED data detected`); before, the rejection value was `null`.
- The temporary output folder (`opt.fdOutPre` + time + random suffix, default prefix `_`) is now created in the operating system's temporary folder (`os.tmpdir()`, read at each call) instead of the working directory the module was loaded from, so nothing appears in the caller's working directory. On success with `readWithData: true` it is deleted as before; with `readWithData: false` it is kept and `path` of each result points into it (the caller deletes it). `fdOutPre` is still the prefix of the folder name; a relative value is resolved against `os.tmpdir()`, an absolute value is used as given.
- When a conversion fails after the output folder was created (the copy of the input fails, or the converter produces no output file), the folder is kept for inspection, as before, and the last line of the rejection string now gives its absolute path: `output folder kept for inspection: <absolute path>`. Code that matched the whole rejection string must match its beginning instead.
- The converter is now started through `execProcess` of `wsemi` (>= 1.9.33, option `cwd`) instead of a spawn helper of this package; conversions, results and the rejection strings `code[<exit code>]:\n<output>` / `spawn[<error code>]:\n<message>` are unchanged. One message differs: if the temporary output folder no longer exists when the converter is started (for example it was removed by another process), the rejection now begins with `spawn[ENOENT]:\ninvalid cwd: must be an existing folder` (fixed wording; since wsemi 1.9.70 it does not name the folder, the last line of the rejection still gives the output folder, see above); before, it carried the message of Node.js, which names the executable (`spawn <path of mseed2ascii.exe> ENOENT`) and so pointed at the wrong cause.

## 用法
僅限 Windows;首次轉檔會下載執行檔(離線部署見〈External executable〉).輸入檔可用本庫之 `test/g.mseed`,下例假設已複製為 `./g.mseed`:

```alias
import WDataMseed from 'w-data-mseed'

let r = await WDataMseed('./g.mseed')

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
// => [ -0.1404322083, 0.1456636897, -0.1435062945, 0.1074873699, -0.05125207652 ]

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

## Breaking changes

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
