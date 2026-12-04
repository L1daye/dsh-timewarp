import { mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
const root = 'E:/test/_tw_guard'
await rm(root, { recursive: true, force: true })
const home = join(root, 'home')
await mkdir(join(home, 'timewarp', 'logs'), { recursive: true })
await mkdir(join(home, 'sessions'), { recursive: true })
await writeFile(join(home, 'settings.yaml'), 'a: 1\n')
process.env.DSH_HOME = home
const mod = await import('file:///E:/test/dsh-timewarp/lib/host/index.js?v=' + Date.now())
const routes = new Map()
const logs = []
const fake = {
  logger: { info: (m) => logs.push(m), warn: (m) => logs.push(m), error: (m) => logs.push(m) },
  effect: (fn) => fn(), interval: () => 1, get: () => undefined,
  inject: (d, cb) => cb({ webServer: { register: (o) => { routes.set(o.path, o); return () => {} } }, effect: (fn) => fn(), get: () => undefined }),
}
const bootFile = join(home, 'timewarp/last-boot.json')

// 1) 上次没走完 → 自禁用
await writeFile(bootFile, JSON.stringify({ at: new Date(Date.now() - 60000).toISOString(), readyAt: null }))
mod.apply(fake, { enabled: true })
await new Promise((r) => setTimeout(r, 300))
const b1 = JSON.parse(await readFile(bootFile, 'utf8'))
console.log('CASE1 disabled=' + !!b1.disabled + ' routes=' + routes.size)

// 2) 自禁用 1 小时内 → 仍然跳过
delete globalThis.__timewarpApplied; routes.clear()
mod.apply(fake, { enabled: true })
await new Promise((r) => setTimeout(r, 300))
console.log('CASE2 routes=' + routes.size + ' log=' + logs.slice(-1)[0].slice(0, 60))

// 3) 自禁用超过 24 小时 → 自动再试
delete globalThis.__timewarpApplied; routes.clear()
await writeFile(bootFile, JSON.stringify({ at: new Date(Date.now() - 30 * 3600e3).toISOString(), readyAt: new Date().toISOString(), disabled: true, disabledAt: new Date(Date.now() - 30 * 3600e3).toISOString() }))
mod.apply(fake, { enabled: true })
await new Promise((r) => setTimeout(r, 600))
const b3 = JSON.parse(await readFile(bootFile, 'utf8'))
console.log('CASE3 routes=' + routes.size + ' ready=' + !!b3.readyAt + ' disabled=' + !!b3.disabled)
process.exit(0)