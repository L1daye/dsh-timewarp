import { mkdir, writeFile, readFile, rm, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'

const root = 'E:/test/_tw_worker'
await rm(root, { recursive: true, force: true })
const home = join(root, 'home')
await mkdir(join(home, 'sessions'), { recursive: true })
await writeFile(join(home, 'settings.yaml'), 'x: 1\n')
await writeFile(join(home, 'sessions', 's.jsonl.zstd'), 'DATA')
await writeFile(join(home, 'timewarp', 'settings.json'), JSON.stringify({ firstRunConfirmed: true }), { flag: 'w' }).catch(async () => {
  await mkdir(join(home, 'timewarp'), { recursive: true })
  await writeFile(join(home, 'timewarp', 'settings.json'), JSON.stringify({ firstRunConfirmed: true }))
})
const stateBefore = JSON.stringify({ cleanExit: true, bootId: 'host' })
await writeFile(join(home, 'timewarp', 'state.json'), stateBefore)

const node = 'D:/DeepSeek Harness/resources/runtime/primary-runtime/dependencies/node/bin/node.exe'
const out = execFileSync(node, ['E:/test/dsh-timewarp/lib/host/worker.js', '--home', home, '--kind', 'exit'], { encoding: 'utf8' })
console.log('worker exit ok')
const snaps = await readdir(join(home, 'timewarp', 'snapshots'))
console.log('snapshots: ' + snaps.join(','))
const stateAfter = await readFile(join(home, 'timewarp', 'state.json'), 'utf8')
console.log('state preserved: ' + (stateAfter.trim() === stateBefore))
const lockExists = await readFile(join(home, 'timewarp', 'snapshot.lock'), 'utf8').then(() => true).catch(() => false)
console.log('lock released: ' + (!lockExists))
