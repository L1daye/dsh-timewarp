import { mkdir, writeFile, readFile, rm, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { TimewarpEngine } from '../lib/host/engine.js'

const root = 'E:/test/_tw_test'
await rm(root, { recursive: true, force: true })
const home = join(root, 'home')
const ws = join(root, 'ws')
await mkdir(join(home, 'sessions'), { recursive: true })
await mkdir(join(home, 'plugins-data', 'tool'), { recursive: true })
await mkdir(join(home, 'node_modules', 'junk'), { recursive: true })
await mkdir(join(ws, 'src'), { recursive: true })

await writeFile(join(home, 'settings.yaml'), 'model: v4\ntheme: dark\n')
await writeFile(join(home, 'sessions', 'session-a.jsonl.zstd'), 'A'.repeat(2000))
await writeFile(join(home, 'plugins-data', 'tool', 'bin.exe'), 'B'.repeat(5000))
await writeFile(join(home, 'node_modules', 'junk', 'x.js'), 'ignored')
await writeFile(join(ws, 'src', 'main.ts'), 'console.log(1)\n')
await writeFile(join(ws, 'README.md'), 'hello workspace\n')

const logs = []
const eng = new TimewarpEngine({ home, storeDir: join(home, 'timewarp'), log: (l) => logs.push(l) })
await eng.init()
await eng.updateSettings({ firstRunConfirmed: true, workspaces: [{ id: 'ws1', label: 'ws', path: ws }], intervalMinutes: 60 })

const s1 = await eng.snapshot({ kind: 'manual', note: 'first' })
console.log('S1 files=' + s1.totals.files + ' added=' + s1.totals.addedObjects + ' bytes=' + s1.totals.bytes)
console.log('S1 roots=' + s1.roots.map((r) => r.id + ':' + r.count).join(','))

// 第二份：只改一个文件
await writeFile(join(ws, 'src', 'main.ts'), 'console.log(2)\n')
await writeFile(join(ws, 'src', 'new.ts'), 'export const x = 1\n')
await rm(join(ws, 'README.md'))
const s2 = await eng.snapshot({ kind: 'hourly' })
console.log('S2 files=' + s2.totals.files + ' added=' + s2.totals.addedObjects + ' reused=' + s2.totals.reused)

const u = await eng.usage()
console.log('usage files=' + u.files + ' bytes=' + u.bytes)

// 回滚到第一份（删除多余文件）
const r = await eng.restore(s1.id, { deleteExtras: true })
console.log('RESTORE written=' + r.written + ' identical=' + r.identical + ' deleted=' + r.deleted + ' failed=' + r.failed.length)

const main = await readFile(join(ws, 'src', 'main.ts'), 'utf8')
const readme = await readFile(join(ws, 'README.md'), 'utf8').catch(() => null)
const added = await stat(join(ws, 'src', 'new.ts')).then(() => true).catch(() => false)
console.log('main=' + JSON.stringify(main) + ' readme=' + JSON.stringify(readme) + ' new.ts exists=' + added)

// 保留策略
const snaps = await eng.listSnapshots()
const plan = eng.retentionPlan(snaps)
console.log('SNAPS=' + snaps.map((s) => s.id + ':' + s.kind).join(', '))
console.log('KEEP=' + [...plan.keep].join(',') + '  DROP=' + plan.drop.map((d) => d.id).join(','))
await eng.collectGarbage()
const left = await eng.listSnapshots()
console.log('AFTER GC=' + left.map((s) => s.id).join(','))
console.log('LOGS:\n' + logs.join('\n'))
