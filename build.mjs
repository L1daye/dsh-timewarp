// 构建：把 React 之外的依赖全部打进 client.js，再套一层 __ModuleLoader__。
import { build } from 'esbuild'
import { writeFile, mkdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

const pkg = JSON.parse(await readFile(new URL('./package.json', import.meta.url), 'utf8'))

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
  define: { 'process.env.NODE_ENV': '"production"', __TW_VERSION__: JSON.stringify(pkg.version) },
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

// @m3e/web 已经整包打进 client.js（dsh-app:// 下不能动态 import 绝对路径，
// 所以只能静态打包）。不再额外产出 vendor/m3e.js —— 那份副本没有任何代码引用。
const kb = (Buffer.byteLength(code) / 1024).toFixed(0)
console.log('client.js', kb + ' KB')