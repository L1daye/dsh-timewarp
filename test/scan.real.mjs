import { TimewarpEngine } from '../lib/host/engine.js'
const home = 'C:/Users/ldy16/.dsh'
const eng = new TimewarpEngine({ home, storeDir: 'C:/Users/ldy16/.dsh/timewarp', log: () => {} })
await eng.init()
let t = Date.now()
const r = await eng.scan(home)
console.log('DSH_HOME scan: files=' + r.count.toLocaleString() + ' bytes=' + (r.bytes / 1024 / 1024 / 1024).toFixed(2) + ' GB' +
  ' skippedBig=' + r.skippedBig + ' skippedExcluded=' + r.skippedExcluded + ' ms=' + (Date.now() - t))
const ws = await eng.detectWorkspaces()
console.log('workspaces: ' + ws.map((w) => w.label + '=' + w.path).join(' | '))
