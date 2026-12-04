// 时间回溯 · 救援端命令行入口（Timewarp-Rescue.cmd 用的就是它）。
// 界面是 DSH 里同一份面板（src/client/app.jsx），接口也是同一套 /timewarp/*。
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startRescueServer } from './server-core.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
const arg = (k) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : undefined }

await startRescueServer({
  store: arg('store'),
  home: arg('home'),
  port: Number(arg('port') || 0),
  open: args.includes('--no-open') ? false : 'browser',
  page: await readFile(join(here, 'panel.html'), 'utf8'),
  assetPath: (name) => join(here, name),
  log: (l) => console.log('[rescue] ' + l),
})
