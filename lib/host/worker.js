// 退出快照的独立进程：宿主一关就没了，所以这一份必须在外面跑完。
// 用法： node worker.js --home <DSH_HOME> --store <store> --kind exit
import { appendFileSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { TimewarpEngine } from './engine.js'

const args = process.argv.slice(2)
const arg = (k) => {
  const i = args.indexOf('--' + k)
  return i >= 0 ? args[i + 1] : undefined
}
const home = arg('home') || process.env.DSH_HOME
const store = arg('store') || join(home, 'timewarp')
const kind = arg('kind') || 'exit'

mkdirSync(join(store, 'logs'), { recursive: true })
const logFile = join(store, 'logs', 'timewarp.log')
const log = (line) => {
  try { appendFileSync(logFile, new Date().toISOString() + '  [worker] ' + line + '\n') } catch {}
}

const stateFile = join(store, 'state.json')
let stateBackup = null
try { stateBackup = readFileSync(stateFile, 'utf8') } catch {}

const engine = new TimewarpEngine({ home, storeDir: store, log })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// 宿主刚退出时，它那轮快照可能还在收尾（锁还没释放）。等它，最多 3 分钟。
let lastErr = null
for (let attempt = 0; attempt < 90; attempt++) {
  try {
    await engine.init()
    const meta = await engine.snapshot({ kind, note: '退出自动留档' })
    log('完成 ' + meta.id + ' · ' + meta.totals.files + ' 文件 · ' + meta.totals.bytes + ' bytes')
    if (stateBackup !== null) { try { writeFileSync(stateFile, stateBackup) } catch {} }
    process.exit(0)
  } catch (e) {
    lastErr = e
    const msg = String(e && e.message || e)
    if (!msg.includes('另一个进程')) break
    await sleep(2000)
  }
}
log('失败：' + (lastErr && lastErr.stack || lastErr))
if (stateBackup !== null) { try { writeFileSync(stateFile, stateBackup) } catch {} }
process.exit(1)
// worker 不该改宿主的 cleanExit 标记，跑完把状态原样写回
if (stateBackup !== null) { try { writeFileSync(stateFile, stateBackup) } catch {} }
process.exit(0)