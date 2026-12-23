import net from 'net'


//測試用共用工具: 執行期斷網守門, 攔下本行程內一切連往非迴路位址之連線(fetch、http、https、tls最終皆經net.Socket.prototype.connect), 記錄其目標並使該連線失敗, 不送出任何封包
//用意: 被測碼有預設之下載來源(GitHub), 測試雖以環境變數指定離線與本機鏡像, 被改壞時仍可能走到真實網址
//回傳{ hits, restore }: hits為被攔下之目標陣列, 各案末須斷言為空; restore還原


//targetOf, 自connect之引數取目標主機; 無主機者(具名管道, 或僅給埠)為null, 視為本機
function targetOf(args) {
    let a = Array.isArray(args[0]) ? args[0][0] : args[0] //net.connect以正規化後之陣列[opt, cb]轉呼叫
    if (a !== null && typeof a === 'object') {
        return a.path ? null : (a.host || null)
    }
    return typeof args[1] === 'string' ? args[1] : null
}


function isLoopback(host) {
    return host === null || host === 'localhost' || host === '::1' || /^127\./.test(host)
}


function netGuard() {
    let ori = net.Socket.prototype.connect
    let hits = []
    net.Socket.prototype.connect = function(...args) {
        let host = targetOf(args)
        if (isLoopback(host)) {
            return ori.apply(this, args)
        }
        hits.push(host)
        process.nextTick(() => this.destroy(Object.assign(new Error('blocked by the test net guard'), { code: 'ECONNREFUSED' })))
        return this
    }
    return {
        hits,
        restore: () => {
            net.Socket.prototype.connect = ori
        },
    }
}


export default netGuard
