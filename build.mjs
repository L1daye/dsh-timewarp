// 构建：把 React 之外的依赖全部打进 client.js，再套一层 __ModuleLoader__。
import { build } from 'esbuild'
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

const out = await build({
  entryPoints: ['src/client/index.jsx'],
  bundle: true,
  write: false,
  format: 'cjs',
  platform: 'browser',
  target: ['chrome110'],
  external: ['react'],
  jsx: 'transform',
  jsxFactory: 'React.createElement',
  jsxFragment: 'React.Fragment',
  loader: { '.css': 'text' },
  minify: true,
  legalComments: 'none',
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'info',
})

const bundled = out.outputFiles[0].text
const code =
  '/* dsh-timewarp client bundle · built ' + new Date().toISOString() + ' */\n' +
  'window.__ModuleLoader__.load({\n' +
  '  id: "dsh-timewarp",\n' +
  '  factory(require) {\n' +
  '    const module = { exports: {} };\n' +
  '    const exports = module.exports;\n' +
  '    (function (module, exports, require) {\n' + bundled + '\n    })(module, exports, require);\n' +
  '    return module.exports;\n' +
  '  },\n' +
  '});\n'

await mkdir('lib', { recursive: true })
await writeFile('client.js', code)

// m3e 组件库单独发：1.5 MB 不该塞进每次启动都要解析的 client.js
await mkdir('vendor', { recursive: true })
await copyFile('node_modules/@m3e/web/dist/all.min.js', 'vendor/m3e.js')
const kb = (Buffer.byteLength(code) / 1024).toFixed(0)
console.log('client.js', kb + ' KB')