// 时间回溯 · 救援服务核心：不依赖 DSH，只要一个 store。
// 面板就是 DSH 里那一页（同一份 src/client/app.jsx 编出来的 app.bundle.js），
// 所以这里暴露的接口和宿主完全一致：/timewarp/*，只是多一层一次性 token 校验。
import http from 'node:http'
import { readFile, writeFile, rm } from 'node:fs/promises'
import { join, dirname, basename, extname } from 'node:path'
import { randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { TimewarpEngine } from '../lib/host/engine.js'

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' }

/**
 * @param {object} opts
 * @param {string} [opts.store]
 * @param {string} [opts.home]
 * @param {number} [opts.port]
 * @param {boolean} [opts.open]
 * @param {string} opts.page      面板 HTML
 * @param {Record<string, () => string | Buffer | Promise<string | Buffer>>} [opts.assets] 内联资源（exe 用）
 * @param {(p: string) => string | null} [opts.assetPath] 磁盘资源（命令行版用）
 * @param {(line: string) => void} [opts.log]
 */
export async function startRescueServer(opts) {
  // 与宿主一致：先看 home 下的 timewarp-store.json（迁移存档位置后写下的覆盖路径），
  // 否则默认 <DSH_HOME>/timewarp。这样宿主迁了存档，救援端自动跟随，不会还去旧目录。
  const dshHome = opts.home || join(homedir(), '.dsh')
  let storeOverride = null
  if (!opts.store) {
    try {
      const marker = JSON.parse(await readFile(join(dshHome, 'timewarp-store.json'), 'utf8'))
      if (marker && typeof marker.store === 'string' && marker.store) storeOverride = marker.store
    } catch {}
  }
  const store = opts.store || storeOverride || join(dshHome, 'timewarp')
  // store 一般就是 <DSH_HOME>/timewarp，所以 home 直接从它推 ——
  // 推错的话「恢复前快照」会去扫别的盘（救援端第一次就是这么扫了 5 GB 真主目录）。
  const home = opts.home || (basename(store) === 'timewarp' ? dirname(store) : dshHome)
  // 固定端口：localStorage 按 origin(http://127.0.0.1:端口) 隔离。端口每次随机会让
  // 用户改的主题配色/字号在重启后「消失」（换了 origin 就看不到旧的 localStorage）。
  // 用固定默认端口，占用时再顺延几个，保证绝大多数情况下 origin 稳定。
  const basePort = Number(opts.port || 0)
  const token = randomBytes(12).toString('hex')
  const log = opts.log || ((l) => console.log('[rescue] ' + l))

  const stateFile = join(store, 'state.json')
  let stateBackup = null
  try { stateBackup = await readFile(stateFile, 'utf8') } catch {}

  const engine = new TimewarpEngine({ home, storeDir: store, log })
  await engine.init()

  // 首帧配色和语言：把 settings.json 里的 palette / locale 直接注入 HTML。
  // 不然 React 首帧只能画默认色/中文，等 /timewarp/state 回来才翻 —— 看起来就是「先默认再跳变」。
  const pageHtml = (() => {
    const p = Number(engine.settings && engine.settings.palette)
    const locale = engine.settings && engine.settings.locale === 'en' ? 'en' : 'zh'
    const boot = []
    if (Number.isInteger(p) && p >= 0) boot.push('window.__TW_PALETTE__=' + p)
    boot.push('window.__TW_LOCALE__=' + JSON.stringify(locale))
    return String(opts.page).replace('</head>', '<script>' + boot.join(';') + '</script></head>')
  })()

  const restoreState = async () => {
    if (stateBackup !== null) { try { await writeFile(stateFile, stateBackup) } catch {} }
  }

  const json = (res, code, body) => {
    try { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)) } catch {}
  }
  const send = (res, code, body, type) => {
    try { res.writeHead(code, { 'content-type': type || 'application/octet-stream', 'cache-control': 'no-store' }); res.end(body) } catch {}
  }
  const readBody = async (req) => {
    let raw = ''
    try { for await (const c of req) raw += c } catch {}
    try { return JSON.parse(raw || '{}') } catch { return {} }
  }

  // 面板与它要的接口：路径、返回体、语义都和宿主的 /timewarp/* 一致，
  // 所以 app.bundle.js 里那句 call('state') 不用改。
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    const path = url.pathname
    const t = url.searchParams.get('t')
    const needToken = path.startsWith('/timewarp/') || path.startsWith('/api/')
    if (needToken && t !== token) { json(res, 401, { ok: false, error: 'auth_required' }); return }

    try {
      // --- 静态资源 ---
      if (path === '/' || path === '/index.html' || path === '/panel.html') {
        send(res, 200, pageHtml, TYPES['.html']); return
      }
      if (path === '/app.js' || path === '/app.bundle.js') {
        const b = opts.assets && opts.assets['app.js']
        if (b) { send(res, 200, await b(), TYPES['.js']); return }
        const p = opts.assetPath && opts.assetPath('app.bundle.js')
        if (p) { send(res, 200, await readFile(p), TYPES['.js']); return }
        res.writeHead(404); res.end('app missing'); return
      }

      // --- 面板接口（与宿主同名同形）---
      if (path === '/timewarp/state') { json(res, 200, await engine.stateSnapshot()); return }
      if (path === '/timewarp/snapshot' && req.method === 'POST') {
        const b = await readBody(req)
        const kind = ['hourly', 'manual', 'exit', 'daily'].includes(b.kind) ? b.kind : 'manual'
        await engine.updateSettings({ firstRunConfirmed: true })
        json(res, 200, { ok: true, snapshot: await engine.snapshot({ kind, note: b.note || '' }) })
        return
      }
      if (path === '/timewarp/cancel') { engine.cancel(); json(res, 200, { ok: true }); return }
      if (path === '/timewarp/restore' && req.method === 'POST') {
        const b = await readBody(req)
        if (!b.id) throw new Error('缺少快照 id')
        // 救援场景不拍 pre-restore：多等一轮全量扫描没有意义。
        const result = await engine.restore(String(b.id), {
          dryRun: !!b.dryRun,
          deleteExtras: typeof b.deleteExtras === 'boolean' ? b.deleteExtras : null,
          roots: Array.isArray(b.roots) ? b.roots : null,
          preSnapshot: false,
        })
        await restoreState()
        json(res, 200, { ok: true, result })
        return
      }
      if (path === '/timewarp/detail') {
        json(res, 200, { ok: true, detail: await engine.snapshotDetail(url.searchParams.get('id') || '') })
        return
      }
      if (path === '/timewarp/delete' && req.method === 'POST') {
        const b = await readBody(req)
        json(res, 200, { ok: true, ...(await engine.deleteSnapshot(String(b.id))) })
        return
      }
      if (path === '/timewarp/gc' && req.method === 'POST') {
        const r = await engine.collectGarbage()
        json(res, 200, { ok: true, ...r })
        return
      }
      if (path === '/timewarp/settings' && req.method === 'POST') {
        const b = await readBody(req)
        json(res, 200, { ok: true, settings: await engine.updateSettings(b.patch || {}) })
        return
      }
      if (path === '/timewarp/scan' && req.method === 'POST') {
        const b = await readBody(req)
        json(res, 200, { ok: true, ...(await engine.scan(String(b.path || ''))) })
        return
      }
      if (path === '/timewarp/workspaces' && req.method === 'POST') {
        const b = await readBody(req)
        if (b.action === 'detect') { json(res, 200, { ok: true, workspaces: await engine.detectWorkspaces() }); return }
        if (b.action === 'set' && Array.isArray(b.workspaces)) {
          await engine.updateSettings({ workspaces: b.workspaces })
          json(res, 200, { ok: true, workspaces: engine.settings.workspaces }); return
        }
        json(res, 200, { ok: true, workspaces: engine.settings.workspaces || [] }); return
      }
      if (path === '/timewarp/exit-intent' && req.method === 'POST') {
        json(res, 200, { ok: true, skipped: 'rescue-mode' }); return
      }
      if (path === '/timewarp/log-client' && req.method === 'POST') { json(res, 200, { ok: true }); return }
      if (path === '/timewarp/log') {
        try {
          const text = await readFile(join(store, 'logs', 'timewarp.log'), 'utf8')
          json(res, 200, { ok: true, lines: text.split('\n').slice(-300) })
        } catch { json(res, 200, { ok: true, lines: [] }) }
        return
      }

      if (path === '/timewarp/pick-folder' && req.method === 'POST') {
        const { execFileSync } = await import('node:child_process')
        const ps = "Add-Type -AssemblyName System.Windows.Forms;" +
          "$d = New-Object System.Windows.Forms.FolderBrowserDialog;" +
          "$d.Description = '选择存档存放目录';" +
          "if ($d.ShowDialog() -eq 'OK') { Write-Output $d.SelectedPath }"
        let picked = null
        try { picked = execFileSync('powershell', ['-NoProfile', '-STA', '-Command', ps], { timeout: 120000 }).toString().trim() || null } catch {}
        json(res, 200, { ok: true, path: picked })
        return
      }

      if (path === '/timewarp/relocate' && req.method === 'POST') {
        const b = await readBody(req)
        const r = await engine.relocateStore(b.store)
        json(res, 200, { ok: true, ...r })
        return
      }

      // --- 救援专属：清掉自禁用标记 ---
      if (path === '/api/rearm' && req.method === 'POST') {
        try { await rm(join(store, 'last-boot.json'), { force: true }) } catch {}
        json(res, 200, { ok: true })
        return
      }

      res.writeHead(404); res.end('not found')
    } catch (e) {
      json(res, 500, { ok: false, error: String(e && e.message || e) })
    }
  })

  // 固定 origin：优先 17321，占用则顺延到 17330。都被占才退回随机端口。
  const FIXED = 17321
  const candidates = basePort > 0 ? [basePort] : []
  for (let p = FIXED; p <= FIXED + 9; p++) candidates.push(p)
  candidates.push(0)
  let listenErr = null
  for (const p of candidates) {
    try {
      await new Promise((resolve, reject) => {
        const onErr = (e) => { server.removeListener('listening', onOk); reject(e) }
        const onOk = () => { server.removeListener('error', onErr); resolve() }
        server.once('error', onErr)
        server.once('listening', onOk)
        server.listen(p, '127.0.0.1')
      })
      listenErr = null
      break
    } catch (e) {
      listenErr = e
      // EADDRINUSE 时换下一个端口；其它错误继续尝试下一个
    }
  }
  if (listenErr) throw listenErr
  const realPort = server.address().port
  const link = 'http://127.0.0.1:' + realPort + '/?t=' + token

  log('救援已启动')
  log('store: ' + store)
  log(link)

  if (opts.open === 'browser') {
    try { spawn('cmd', ['/c', 'start', '""', link], { detached: true, stdio: 'ignore', windowsHide: true }).unref() } catch {}
  }

  const shutdown = async () => { await restoreState(); process.exit(0) }
  process.on('SIGINT', shutdown)

  return { server, engine, url: link, store, home, token, close: () => new Promise((r) => server.close(r)) }
}