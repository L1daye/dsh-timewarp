// 构建救援端用的面板包：和 DSH 里的面板同一份源码，独立成 IIFE，不依赖宿主的 module loader。
import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'

const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
await build({
  entryPoints: ['src/client/rescue.jsx'],
  bundle: true,
  outfile: 'rescue/app.bundle.js',
  format: 'iife',
  platform: 'browser',
  target: ['chrome110'],
  jsx: 'transform',
  jsxFactory: 'React.createElement',
  jsxFragment: 'React.Fragment',
  loader: { '.css': 'text' },
  minify: true,
  legalComments: 'none',
  define: { 'process.env.NODE_ENV': '"production"', __TW_VERSION__: JSON.stringify(pkg.version) },
  logLevel: 'warning',
})
console.log('rescue/app.bundle.js ok')
