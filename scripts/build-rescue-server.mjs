// 把救援服务打成「便携 node.exe + 明文脚本」。不用 SEA：SEA 产出的未签名 exe 在本机
// 被当作不受信任进程，无权写存档目录（C:\Users\<user>\.dsh），救援端无法持久化。
import { build } from 'esbuild'
import { copyFile, mkdir, readFile, stat, cp } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const outDir = join(root, 'host-net', 'server')
const exe = join(outDir, 'timewarp-rescue-server.exe')
const scriptOut = join(outDir, 'sea-server.cjs')

await mkdir(outDir, { recursive: true })

await build({
  entryPoints: [join(root, 'rescue', 'sea-server.mjs')],
  bundle: true, platform: 'node', format: 'cjs', target: ['node24'],
  outfile: scriptOut, legalComments: 'none', logLevel: 'warning',
  plugins: [{
    name: 'inline-assets',
    setup(b) {
      b.onLoad({ filter: /panel\.html$/ }, async (a) => ({ contents: JSON.stringify(await readFile(a.path, 'utf8')), loader: 'json' }))
      b.onLoad({ filter: /app\.bundle\.js$/ }, async (a) => ({ contents: JSON.stringify(await readFile(a.path, 'utf8')), loader: 'json' }))
    },
  }],
})

// 原生加速模块随服务一起分发；util.js 在 CJS 里用 nodeRequire 加载。
await cp(join(root, 'lib', 'host', 'native'), join(outDir, 'native'), { recursive: true, force: true })

// 当前 node.exe 拷成 server exe；外壳用 "server.exe sea-server.cjs --no-open" 拉起
await copyFile(process.execPath, exe)
console.log('server exe (node) ' + ((await stat(exe)).size / 1024 / 1024).toFixed(1) + ' MB, script ' + ((await stat(scriptOut)).size / 1024).toFixed(0) + ' KB')
