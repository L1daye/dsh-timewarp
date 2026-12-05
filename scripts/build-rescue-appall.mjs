// 一键打救援程序（自包含目录版，目标机无需 .NET / Node / 浏览器）：
//   1) 编面板  2) 打内嵌服务（node.exe + 明文 sea-server.cjs）  3) dotnet publish 目录版  4) 组装 dist/
import { execFileSync } from 'node:child_process'
import { mkdir, rm, cp, copyFile } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const run = (cmd, args, cwd) => execFileSync(cmd, args, { stdio: 'inherit', cwd })

run(process.execPath, [join(root, 'scripts', 'build-rescue-app.mjs')], root)
run(process.execPath, [join(root, 'scripts', 'build-rescue-server.mjs')], root)
run('dotnet', ['publish', '-c', 'Release', '-r', 'win-x64', '--self-contained', 'true',
  '-p:PublishSingleFile=false', '-o', 'publish-folder'], join(root, 'host-net'))

const out = join(root, 'dist', 'Timewarp-Rescue')
await rm(out, { recursive: true, force: true })
await mkdir(out, { recursive: true })
await cp(join(root, 'host-net', 'publish-folder'), out, { recursive: true })
await mkdir(join(out, 'server'), { recursive: true })
await copyFile(join(root, 'host-net', 'server', 'timewarp-rescue-server.exe'), join(out, 'server', 'timewarp-rescue-server.exe'))
await copyFile(join(root, 'host-net', 'server', 'sea-server.cjs'), join(out, 'server', 'sea-server.cjs'))
await cp(join(root, 'host-net', 'server', 'native'), join(out, 'server', 'native'), { recursive: true })
console.log('dist/Timewarp-Rescue ready')
