// dsh-timewarp · 宿主半边：定时、HTTP 接口、退出守卫、生命周期
import { join, dirname } from 'node:path'
import { appendFileSync, mkdirSync, writeFileSync, readFileSync, existsSync, createReadStream, statSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'
import { TimewarpEngine } from './engine.js'

const readFileSyncSafe = (p) => readFileSync(p, 'utf8')
const here = dirname(fileURLToPath(import.meta.url))
const workerPath = join(here, 'worker.js')
const vendorPath = join(here, '..', '..', 'vendor', 'm3e.js')

export const name = 'timewarp'
export const inject = ['timer']

export function apply(ctx, config) {
  try {
    return applyInner(ctx, config)
  } catch (e) {
    try { ctx.logger?.error?.('timewarp 加载失败：' + (e && e.stack || e)) } catch {}
  }
}

function applyInner(ctx, config) {
  const cfg = config || {}
  // 同一进程里 loader 重载（HMR）会再 apply 一次；重复注册路由会把宿主惹毛，直接复用前一个实例。
  if (globalThis.__timewarpApplied) return
  globalThis.__timewarpApplied = true
  // 逃生阀：宿主起不来时设 DSH_DISABLE_TIMEWARP=1 就能带着这个包启动，不用删 node_modules。
  if (process.env.DSH_DISABLE_TIMEWARP === '1') { ctx.logger?.warn?.('timewarp: 被 DSH_DISABLE_TIMEWARP 禁用'); return }
  if (cfg.enabled === false) { ctx.logger?.info?.('timewarp: disabled'); return }

  const home = cfg.home || process.env.DSH_HOME || join(homedir(), '.dsh')
  // 覆盖路径：迁移存档位置后会在 home 下写 timewarp-store.json，下次启动读它
  let overridden = null
  try { overridden = JSON.parse(readFileSyncSafe(join(home, 'timewarp-store.json'))) } catch {}
  const store = cfg.store || (overridden && overridden.store) || join(home, 'timewarp')
  const logFile = join(store, 'logs', 'timewarp.log')
  mkdirSync(join(store, 'logs'), { recursive: true })

  const log = (line) => {
    const text = new Date().toISOString() + '  ' + line + '\n'
    try { appendFileSync(logFile, text) } catch {}
    try { ctx.logger?.info?.('timewarp: ' + line) } catch {}
  }

  const bootFile = join(store, 'last-boot.json')
  const readBoot = () => { try { return JSON.parse(readFileSyncSafe(bootFile)) } catch { return null } }
  const writeBoot = (obj) => { try { writeFileSync(bootFile, JSON.stringify(obj, null, 2)) } catch {} }

  const prevBoot = readBoot()
  if (prevBoot && prevBoot.disabled) {
    // 自禁用后 24 小时内不再尝试；过了就自动再试一次，不用人管。
    const since = Date.parse(prevBoot.disabledAt || prevBoot.at || 0) || 0
    if (Date.now() - since < 24 * 3600 * 1000) {
      log('上次启动未完成，已自禁用（' + (prevBoot.disabledAt || prevBoot.at) + '），24 小时内不再尝试')
      return
    }
    log('自禁用已超过 24 小时，再试一次')
  }
  const lastStart = prevBoot && prevBoot.at ? Date.parse(prevBoot.at) : 0
  const recentFail = prevBoot && !prevBoot.readyAt && lastStart && (Date.now() - lastStart) < 10 * 60_000
  if (recentFail) {
    // 上一次带着这个插件启动，10 分钟内没走到 ready 就又启动了一次 —— 大概率是它把宿主卡住了。
    // 这次直接自禁用，保证宿主能开；日志里留证据。
    log('检测到上一次启动未完成（' + prevBoot.at + '），本次自禁用，保证宿主可用')
    writeBoot({ at: new Date().toISOString(), readyAt: new Date().toISOString(), disabled: true, disabledAt: new Date().toISOString(), reason: 'previous-boot-incomplete' })
    return
  }
  writeBoot({ at: new Date().toISOString(), readyAt: null, pid: process.pid })

  const engine = new TimewarpEngine({ home, storeDir: store, log })
  let ready = false

  const boot = engine.init().then(() => {
    ready = true
    writeBoot({ at: new Date().toISOString(), readyAt: new Date().toISOString(), pid: process.pid })
    if (cfg.firstRunConfirmed) void engine.updateSettings({ firstRunConfirmed: true }).catch(() => {})
    if (Array.isArray(cfg.workspaces) && cfg.workspaces.length) void engine.updateSettings({ workspaces: cfg.workspaces }).catch(() => {})
  }).catch((e) => log('init 失败：' + (e && e.stack || e)))

  // 关宿主时：先把退出快照丢给独立进程（宿主一关就没机会了），再落 cleanExit 标记。
  // 独立进程用运行时自带的 node，detached + unref，宿主退出后它继续跑完。
  const spawnExitWorker = (kind, note) => {
    try {
      const runtime = process.env.DSH_PRIMARY_RUNTIME
      const node = runtime ? join(runtime, 'dependencies', 'node', 'bin', 'node.exe') : process.execPath
      if (!existsSync(node)) { log('找不到 node 运行时，退出快照跳过：' + node); return false }
      if (!existsSync(workerPath)) { log('worker.js 不存在：' + workerPath); return false }
      const child = spawn(node, [workerPath, '--home', home, '--store', store, '--kind', kind || 'exit'], {
        detached: true, stdio: 'ignore', windowsHide: true,
      })
      child.unref()
      log('已把退出快照交给独立进程（' + (note || kind) + '，pid=' + child.pid + '）')
      return true
    } catch (e) {
      log('退出快照进程起不来：' + (e && e.message || e))
      return false
    }
  }

  ctx.effect(() => () => {
    globalThis.__timewarpApplied = false
    // 关宿主：先看要不要补一份，再打断在跑的那轮。
    // 补快照交给独立进程（宿主一关就没机会了），只有「距上次超过 15 分钟」才做，
    // 避免每次开关窗口都写一遍。正在跑的不补 —— 让它自己收尾。
    try {
      const s = engine.settings
      const last = engine.state.lastSnapshotAt ? Date.parse(engine.state.lastSnapshotAt) : 0
      const stale = !last || (Date.now() - last) > 15 * 60_000
      if (s.snapshotOnExit !== false && s.firstRunConfirmed && stale && !engine.progress.running) {
        spawnExitWorker('exit', '关闭时自动补一份')
      }
    } catch {}
    try { engine.cancel() } catch {}
    try {
      const st = { ...engine.state, cleanExit: true, exitAt: new Date().toISOString() }
      writeFileSync(join(store, 'state.json'), JSON.stringify(st, null, 2))
    } catch {}
  })

  // 每小时（可配）一轮；60 秒看一次墙钟，睡醒/改时间都能补上
  const tickMs = 60_000
  if (typeof ctx.interval === 'function') {
    ctx.effect(() => ctx.interval(async () => {
      if (!ready) return
      const s = engine.settings
      if (!s.enabled || !s.firstRunConfirmed) return
      if (engine.progress.running) return
      const last = engine.state.lastSnapshotAt ? Date.parse(engine.state.lastSnapshotAt) : 0
      if (!last) return
      const due = last + Math.max(5, Number(s.intervalMinutes) || 60) * 60_000
      if (Date.now() < due) return
      try { await engine.snapshot({ kind: 'hourly' }) } catch (e) { log('定时快照失败：' + (e && e.message || e)) }
    }, tickMs))
  }

  // ---------------------------------------------------------------- HTTP

  const json = (res, code, body) => {
    try {
      res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      res.end(JSON.stringify(body))
    } catch {}
  }

  const readBody = async (req) => {
    let raw = ''
    try { for await (const c of req) raw += c } catch {}
    if (!raw) return {}
    try { return JSON.parse(raw) } catch { return {} }
  }

  ctx.inject(['webServer'], (web_c) => {
    const web = web_c.webServer
    const foreign = (req) => {
      try {
        const conn = ctx.get('connection')
        if (conn && typeof conn.requestRejection === 'function') {
          const code = conn.requestRejection(req)
          if (code === 401 || code === 403) return code
        }
      } catch {}
      return 0
    }
    const guard = (req, res, needPost = true) => {
      if (needPost && req.method !== 'POST') { json(res, 405, { ok: false, error: 'POST only' }); return true }
      const code = foreign(req)
      if (code) { json(res, code, { ok: false, error: code === 401 ? 'auth_required' : 'forbidden' }); return true }
      return false
    }
    const route = (path, handler, needPost = true) => {
      web_c.effect(() => web.register({
        kind: 'exact',
        path,
        handler: async (req, res) => {
          if (guard(req, res, needPost)) return
          try {
            await boot
            const out = await handler(req, res)
            if (out !== undefined) json(res, 200, out)
          } catch (e) {
            log('接口 ' + path + ' 失败：' + (e && e.stack || e))
            json(res, 500, { ok: false, error: String(e && e.message || e) })
          }
        },
      }))
    }

    log('HTTP 接口已挂上 /timewarp/*')

    web_c.effect(() => web.register({
      kind: 'exact',
      path: '/timewarp/vendor/m3e.js',
      handler: async (req, res) => {
        try {
          const st = statSync(vendorPath)
          res.writeHead(200, {
            'content-type': 'text/javascript; charset=utf-8',
            'content-length': st.size,
            'cache-control': 'public, max-age=86400',
          })
          createReadStream(vendorPath).pipe(res)
        } catch (e) {
          try { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('vendor missing') } catch {}
        }
      },
    }))

    route('/timewarp/state', async () => await engine.stateSnapshot(), false)

    route('/timewarp/snapshot', async (req) => {
      const body = await readBody(req)
      const kind = ['hourly', 'manual', 'exit', 'daily'].includes(body.kind) ? body.kind : 'manual'
      if (kind === 'hourly' || kind === 'manual') await engine.updateSettings({ firstRunConfirmed: true })
      const meta = await engine.snapshot({ kind, note: body.note || '' })
      return { ok: true, snapshot: meta }
    })

    route('/timewarp/cancel', async () => { engine.cancel(); return { ok: true } })

    route('/timewarp/restore', async (req) => {
      const b = await readBody(req)
      if (!b.id) throw new Error('缺少快照 id')
      const r = await engine.restore(String(b.id), {
        dryRun: !!b.dryRun,
        deleteExtras: typeof b.deleteExtras === 'boolean' ? b.deleteExtras : null,
        roots: Array.isArray(b.roots) ? b.roots : null,
      })
      return { ok: true, result: r }
    })

    route('/timewarp/delete', async (req) => {
      const b = await readBody(req)
      return { ok: true, ...(await engine.deleteSnapshot(String(b.id))) }
    })

    route('/timewarp/settings', async (req) => {
      const b = await readBody(req)
      const s = await engine.updateSettings(b.patch || {})
      if (b.patch && Array.isArray(b.patch.pinned) && b.patch.pinned.length === 0) await engine.collectGarbage().catch(() => {})
      return { ok: true, settings: s }
    })

    route('/timewarp/scan', async (req) => {
      const b = await readBody(req)
      return { ok: true, ...(await engine.scan(String(b.path || ''))) }
    })

    route('/timewarp/detail', async (req) => {
      const url = new URL(String(req.url || ''), 'http://x')
      return { ok: true, detail: await engine.snapshotDetail(url.searchParams.get('id') || '') }
    }, false)

    route('/timewarp/workspaces', async (req) => {
      const b = await readBody(req)
      if (b.action === 'detect') return { ok: true, workspaces: await engine.detectWorkspaces() }
      if (b.action === 'set' && Array.isArray(b.workspaces)) {
        await engine.updateSettings({ workspaces: b.workspaces })
        return { ok: true, workspaces: engine.settings.workspaces }
      }
      return { ok: true, workspaces: engine.settings.workspaces || [] }
    })

    // 退出意图：网页端在关闭前尽力打一发；宿主收到就开始拍，拍不完也没关系 ——
    // 下次启动会看到 cleanExit=false，概览页直接提示「上次未正常退出」。
    route('/timewarp/exit-intent', async (req) => {
      const b = await readBody(req)
      if (!engine.settings.snapshotOnExit) return { ok: true, skipped: 'disabled' }
      if (b.kind === 'probe') return { ok: true, willSnapshot: true, age: ageMs(engine) }
      if (engine.progress.running) return { ok: true, skipped: 'busy' }
      const started = spawnExitWorker('exit', '网页端退出意图')
      return { ok: true, started: started }
    })

    route('/timewarp/pick-folder', async () => {
      try {
        const { execFileSync } = await import('node:child_process')
        const ps = "Add-Type -AssemblyName System.Windows.Forms;" +
          "$d = New-Object System.Windows.Forms.FolderBrowserDialog;" +
          "$d.Description = '选择存档存放目录';" +
          "if ($d.ShowDialog() -eq 'OK') { Write-Output $d.SelectedPath }"
        const out = execFileSync('powershell', ['-NoProfile', '-STA', '-Command', ps], { timeout: 120000 }).toString().trim()
        return { ok: true, path: out || null }
      } catch (e) { return { ok: false, path: null } }
    })

    route('/timewarp/relocate', async (req) => {
      const b = await readBody(req)
      const r = await engine.relocateStore(b.store)
      return { ok: true, ...r }
    })

    route('/timewarp/log-client', async (req) => {
      const b = await readBody(req)
      log('client: ' + String(b.message || '') + (b.detail ? ' · ' + String(b.detail).slice(0, 800) : ''))
      return { ok: true }
    })

    route('/timewarp/log', async () => {
      try {
        const { readFileSync } = await import('node:fs')
        const text = readFileSync(logFile, 'utf8')
        return { ok: true, lines: text.split('\n').slice(-300) }
      } catch { return { ok: true, lines: [] } }
    }, false)
  })

  log('timewarp 已加载 · home=' + home + ' · store=' + store)
}

function ageMs(engine) {
  const last = engine.state.lastSnapshotAt ? Date.parse(engine.state.lastSnapshotAt) : 0
  return last ? Date.now() - last : -1
}