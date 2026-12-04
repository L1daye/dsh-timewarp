import { mkdir, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'

const root = 'E:/test/_tw_host'
await rm(root, { recursive: true, force: true })
await mkdir(join(root, 'sessions'), { recursive: true })
await writeFile(join(root, 'settings.yaml'), 'x: 1\n')
await writeFile(join(root, 'sessions', 'a.jsonl.zstd'), 'AAA')
process.env.DSH_HOME = root

const mod = await import('file:///E:/test/dsh-timewarp/lib/host/index.js')

const routes = new Map()
const logs = []
const fake = {
  logger: { info: (m) => logs.push('info ' + m), warn: (m) => logs.push('warn ' + m), error: (m) => logs.push('err ' + m) },
  effect: (fn) => { const d = fn(); return d },
  interval: (fn, ms) => { fake.__tick = fn; return 1 },
  get: () => undefined,
  inject: (deps, cb) => cb({
    webServer: { register: (o) => { routes.set(o.path, o); return () => {} } },
    effect: (fn) => { const d = fn(); return d },
    get: () => undefined,
  }),
}

mod.apply(fake, { enabled: true, workspaces: [] })
await new Promise((r) => setTimeout(r, 50))
if (!routes.size) console.log('NO ROUTES · logs: ' + logs.join(' | '))

await new Promise((r) => setTimeout(r, 300))
console.log('routes: ' + [...routes.keys()].sort().join(', '))

function call(method, path, body) {
  return new Promise((resolve) => {
    const route = routes.get(path)
    if (!route) return resolve({ code: 404, json: null })
    const req = { method, url: path, [Symbol.asyncIterator]: async function* () { if (body) yield Buffer.from(JSON.stringify(body)) } }
    const res = {
      code: 0, payload: null,
      writeHead(code) { this.code = code },
      end(txt) { try { this.payload = JSON.parse(txt) } catch { this.payload = txt } resolve({ code: this.code, json: this.payload }) },
    }
    route.handler(req, res).catch((e) => resolve({ code: 500, json: String(e.message) }))
  })
}

const st = await call('GET', '/timewarp/state')
console.log('state code=' + st.code + ' ok=' + (st.json && st.json.ok) + ' store=' + (st.json && st.json.store))
console.log('snapshots=' + (st.json && st.json.snapshots.length) + ' detectedWs=' + (st.json && st.json.detectedWorkspaces.length))

const snap = await call('POST', '/timewarp/snapshot', { kind: 'manual' })
console.log('snapshot code=' + snap.code + ' id=' + (snap.json && snap.json.snapshot && snap.json.snapshot.id) + ' files=' + (snap.json && snap.json.snapshot && snap.json.snapshot.totals.files))

const st2 = await call('GET', '/timewarp/state')
console.log('after: snapshots=' + st2.json.snapshots.length + ' lastAt=' + st2.json.state.lastSnapshotAt + ' firstRun=' + st2.json.settings.firstRunConfirmed)

const restore = await call('POST', '/timewarp/restore', { id: snap.json.snapshot.id, dryRun: true })
console.log('dry restore code=' + restore.code + ' written=' + (restore.json && restore.json.result && restore.json.result.written) + ' identical=' + (restore.json && restore.json.result && restore.json.result.identical))

const bad = await call('POST', '/timewarp/restore', {})
console.log('bad restore code=' + bad.code + ' err=' + (bad.json && bad.json.error))

const exitIntent = await call('POST', '/timewarp/exit-intent', { kind: 'probe' })
console.log('exit probe code=' + exitIntent.code + ' will=' + (exitIntent.json && exitIntent.json.willSnapshot))

const gc = await call('POST', '/timewarp/gc', {})
console.log('gc code=' + gc.code + ' removed=' + (gc.json && gc.json.removed) + ' kept=' + (gc.json && gc.json.kept) + ' dropped=' + (gc.json && gc.json.dropped))

await new Promise((r) => setTimeout(r, 200))
console.log('LOGS: ' + logs.slice(0, 8).join(' | '))