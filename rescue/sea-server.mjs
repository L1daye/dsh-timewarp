// 内嵌服务入口：由便携 node.exe 执行明文 sea-server.cjs，只起 HTTP 服务，不开窗口。
import page from './panel.html'
import appjs from './app.bundle.js'
import { isSea } from 'node:sea'
import { startRescueServer } from './server-core.mjs'

void (async () => {
  const args = process.argv.slice(isSea() ? 1 : 2)
  const arg = (k) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : undefined }
  const linkFile = arg('link-file')
  const r = await startRescueServer({
    store: arg('store'),
    home: arg('home'),
    port: Number(arg('port') || 0),
    open: false,
    page,
    assets: { 'app.js': () => appjs },
    log: (l) => console.log(l),
  })
  // 外壳用 ShellExecute 启动时拿不到 stdout，所以把带 token 的 URL 写进文件供其轮询读取。
  if (linkFile) {
    try { const fsp = await import('node:fs/promises'); await fsp.writeFile(linkFile, r.url, 'utf8') } catch (e) { console.error('写 link-file 失败: ' + (e && e.message || e)) }
  }
})().catch((e) => { console.error('救援服务启动失败：' + (e && e.stack || e)); process.exit(1) })
