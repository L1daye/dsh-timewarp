// 独立服务 exe 回归：建快照 → 改文件 → 用 dist/Timewarp-Rescue/server 里的 node.exe + sea-server.cjs 起救援服务 → 调 /api/restore → 校验文件内容
import { mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'

const root = 'E:/test/_tw_exe'
const exe = 'E:/test/dsh-timewarp/dist/Timewarp-Rescue/server/timewarp-rescue-server.exe'
const script = 'E:/test/dsh-timewarp/dist/Timewarp-Rescue/server/sea-server.cjs'
if (!existsSync(exe) || !existsSync(script)) { console.log('EXE MISSING · run node scripts/build-rescue-appall.mjs'); process.exit(1) }

await rm(root, { recursive: true, force: true })
const home = join(root, 'home')
const store = join(home, 'timewarp')
await mkdir(join(home, 'sessions'), { recursive: true })
await writeFile(join(home, 'settings.yaml'), 'v: 1\n')
await writeFile(join(home, 'sessions/a.jsonl.zstd'), 'ORIGINAL')
await mkdir(store, { recursive: true })
await writeFile(join(store, 'settings.json'), JSON.stringify({ firstRunConfirmed: true }))
await writeFile(join(store, 'state.json'), JSON.stringify({ cleanExit: true, bootId: 'x' }))

const node = 'D:/DeepSeek Harness/resources/runtime/primary-runtime/dependencies/node/bin/node.exe'
execFileSync(node, ['E:/test/dsh-timewarp/lib/host/worker.js', '--home', home, '--kind', 'manual'], { encoding: 'utf8' })
await writeFile(join(home, 'sessions/a.jsonl.zstd'), 'CHANGED')

const child = spawn(exe, [script, '--store', store, '--port', '0', '--no-open'], { windowsHide: true })
let out = ''
child.stdout.on('data', (d) => { out += d.toString() })
child.stderr.on('data', (d) => { out += d.toString() })

let url = null
for (let i = 0; i < 60; i++) {
  await new Promise((r) => setTimeout(r, 250))
  const m = out.match(/http:\/\/127\.0\.0\.1:\d+\/\?t=[a-f0-9]+/)
  if (m) { url = m[0]; break }
}
console.log('BOOT ' + (url ? 'ok' : 'FAIL'))
if (!url) { console.log(out.slice(0, 800)); child.kill(); process.exit(1) }

const api = async (path, body) => {
  const u = url.split('/?')[0] + '/timewarp/' + path + '?t=' + url.split('t=')[1]
  const r = await fetch(u, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return { code: r.status, json: await r.json().catch(() => null) }
}

const page = await fetch(url)
const html = await page.text()
console.log('PAGE ' + page.status + ' · ' + (html.includes('时间回溯') ? 'title ok' : 'title MISSING') + ' · panel=' + html.includes('id="root"'))

const st = await api('state')
console.log('STATE code=' + st.code + ' snapshots=' + (st.json && st.json.snapshots.length))

const rs = await api('restore', { id: st.json.snapshots[0].id })
console.log('RESTORE code=' + rs.code + ' written=' + (rs.json && rs.json.result.written) + ' failed=' + (rs.json && rs.json.result.failed.length))

const after = await readFile(join(home, 'sessions/a.jsonl.zstd'), 'utf8')
console.log('FILE ' + JSON.stringify(after))
console.log('RESULT ' + (after === 'ORIGINAL' ? 'PASS' : 'FAIL'))

child.kill()
setTimeout(() => process.exit(after === 'ORIGINAL' ? 0 : 1), 300)
