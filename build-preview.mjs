import { build } from 'esbuild'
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
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'info',
})
console.log('preview bundle ok')
