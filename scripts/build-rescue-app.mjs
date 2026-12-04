// 构建救援端用的面板包：和 DSH 里的面板同一份源码，独立成 IIFE，不依赖宿主的 module loader。
import { build } from 'esbuild'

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
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'warning',
})
console.log('rescue/app.bundle.js ok')
