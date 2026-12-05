import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'

const pkg = JSON.parse(await readFile(new URL('./package.json', import.meta.url), 'utf8'))
await build({
  entryPoints: ['src/client/preview.jsx'],
  bundle: true,
  outfile: 'preview/preview.bundle.js',
  format: 'iife',
  platform: 'browser',
  target: ['chrome110'],
  jsx: 'transform',
  jsxFactory: 'React.createElement',
  jsxFragment: 'React.Fragment',
  loader: { '.css': 'text' },
  minify: false,
  define: { 'process.env.NODE_ENV': '"production"', __TW_VERSION__: JSON.stringify(pkg.version) },
  logLevel: 'info',
})
console.log('preview bundle ok')
