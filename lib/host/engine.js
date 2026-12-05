// dsh-timewarp · 快照引擎
//
// 1) 内容寻址：内容只存一份 —— objects/<前2位>/<sha256>。两份快照之间没变的文件
//    在磁盘上只占一份体积，"每小时一份全量"才不会把硬盘吃穿。
// 2) 快路径：大小 + mtime 与上一份快照一致且对象还在 → 直接复用哈希，不读盘。
// 3) 清单按根分开（dsh 主目录 / 每个工作区一个 .jsonl.gz），恢复时按根重放。
// 4) 保留：最新两份 + 前一天最后一份（极端兜底） + 手动钉住（≤3）。
// 5) 恢复前先拍 pre-restore —— 恢复本身也要能回退。

import { readdir, lstat, stat, mkdir, copyFile, rename, rm, readlink, symlink, utimes, statfs, writeFile, readFile, open } from 'node:fs/promises'
import { createWriteStream, createReadStream, existsSync } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { createGunzip, createGzip } from 'node:zlib'
import { join, dirname } from 'node:path'
import { randomUUID } from 'node:crypto'
import { hashFile, hashFiles, atomicWrite, readJson, stamp, dayKey, makeMatcher, humanBytes } from './util.js'

const DEFAULTS = {
  enabled: true,
  intervalMinutes: 60,
  keepRecent: 2,
  dailyFallback: true,
  snapshotOnExit: true,
  includeWorkspaces: true,
  firstRunConfirmed: false,
  excludeGlobs: [
    'node_modules', '.git', '.svn', '.hg', '.venv', 'venv', '__pycache__',
    'target', 'dist', 'build', '.next', '.turbo', '.cache', '.pnpm-store',
    '$Recycle.Bin', 'System Volume Information', 'timewarp',
  ],
  maxFileMB: 1024,
  quotaGB: 80,
  minFreeGB: 5,
  deleteExtrasOnRestore: false,
  locale: 'zh',
  pinned: [],
  workspaces: [],
}

const DBG = process.env.TW_DBG === '1'
const dbg = (m) => { if (DBG) console.log('[dbg] ' + m) }

export class TimewarpEngine {
  constructor({ home, storeDir, log }) {
    this.home = home
    this.store = storeDir || join(home, 'timewarp')
    this.log = log || (() => {})
    this.settings = { ...DEFAULTS }
    this.state = { cleanExit: true, bootId: null, lastSnapshotAt: null }
    this.progress = { running: false }
    this._cancel = false
    // 恢复期间要保护目标快照：否则 pre-restore 一进来就会把它挤出保留窗口，GC 顺手把它的对象删了
    this._protect = new Set()
    this.packIndex = new Map()
  }

  get lockFile() { return join(this.store, 'snapshot.lock') }
  get objectsDir() { return join(this.store, 'objects') }
  get packsDir() { return join(this.store, 'packs') }
  get snapshotsDir() { return join(this.store, 'snapshots') }

  async init() {
    await mkdir(this.objectsDir, { recursive: true })
    await mkdir(this.packsDir, { recursive: true })
    await mkdir(this.snapshotsDir, { recursive: true })
    await mkdir(join(this.store, 'logs'), { recursive: true })
    const saved = await readJson(join(this.store, 'settings.json'), null)
    if (saved && typeof saved === 'object') this.settings = { ...this.settings, ...saved }
    const st = await readJson(join(this.store, 'state.json'), null)
    if (st && typeof st === 'object') this.state = { ...this.state, ...st }
    await this._loadPacks()
    // 第一次启动：把宿主里登记的工作区默认纳入（对应「全部工作区」的诉求）。
    // 之后尊重用户在设置页的勾选，不再自动加回来。
    if (!this.state.wsInitialized) {
      if (!(this.settings.workspaces || []).length) {
        try { this.settings.workspaces = await this.detectWorkspaces() } catch {}
      }
      this.state.wsInitialized = true
      await this._saveSettings()
    }
    const crashSuspected = this.state.cleanExit === false && !!this.state.bootId
    this.crashSuspected = crashSuspected
    this.state.cleanExit = false
    this.state.bootId = randomUUID()
    this.state.bootAt = new Date().toISOString()
    // 状态写不下去也不能让插件整个不可用（多开宿主时文件会被抢）。
    try { await this._saveState() } catch (err) { this.log('state 写入失败（继续跑）：' + (err && err.message)) }
    this.log('engine init · store=' + this.store + (crashSuspected ? ' · 上次未正常退出' : ''))
  }

  async shutdown() {
    this.state.cleanExit = true
    this.state.exitAt = new Date().toISOString()
    await this._saveState()
  }

  async _saveState() { await atomicWrite(join(this.store, 'state.json'), JSON.stringify(this.state, null, 2)) }
  async _saveSettings() {
    // 存档目录可能因权限/杀软/完整性级别写不进去（EPERM）。设置写失败时降级为「仅内存生效」，
    // 记一条日志，绝不抛出把调用方（删除快照、pin 等）整条搞挂。
    try {
      await atomicWrite(join(this.store, 'settings.json'), JSON.stringify(this.settings, null, 2))
      this._settingsPersisted = true
    } catch (e) {
      this._settingsPersisted = false
      this.log('设置写入失败（仅本次运行内生效）：' + (e && e.message || e))
    }
  }

  async updateSettings(patch) {
    const next = { ...this.settings, ...(patch || {}) }
    if (Array.isArray(next.pinned)) next.pinned = next.pinned.filter((x) => typeof x === 'string').slice(0, 3)
    next.intervalMinutes = Math.min(24 * 60, Math.max(5, Number(next.intervalMinutes) || 60))
    next.maxFileMB = Math.max(1, Number(next.maxFileMB) || DEFAULTS.maxFileMB)
    next.quotaGB = Math.max(1, Number(next.quotaGB) || DEFAULTS.quotaGB)
    next.minFreeGB = Math.max(0, Number(next.minFreeGB) || 0)
    next.locale = next.locale === 'en' ? 'en' : 'zh'
    this.settings = next
    await this._saveSettings()
    return this.settings
  }

  roots() {
    const list = [{ id: 'home', kind: 'home', label: 'DSH 主目录', path: this.home }]
    if (this.settings.includeWorkspaces !== false) {
      for (const w of this.settings.workspaces || []) {
        if (!w || !w.path) continue
        list.push({ id: w.id || 'ws-' + w.path, kind: 'workspace', label: w.label || w.path, path: w.path })
      }
    }
    return list
  }

  async detectWorkspaces() {
    const j = await readJson(join(this.home, 'storages', 'workspace.json'), null)
    const out = []
    const tables = j && j.tables && j.tables.workspaces
    if (tables) {
      for (const [id, w] of Object.entries(tables)) {
        if (!w || !w.path) continue
        out.push({ id, label: w.title || w.path, path: w.path })
      }
    }
    return out
  }

  // ---------------------------------------------------------------- 扫描

  async _walk(root, { onEntry, collectPaths } = {}) {
    const skip = makeMatcher(this.settings.excludeGlobs)
    const maxFile = (Number(this.settings.maxFileMB) || 0) * 1024 * 1024
    let count = 0, bytes = 0, skippedBig = 0, skippedExcluded = 0
    const paths = collectPaths ? new Set() : null
    const stack = ['']
    while (stack.length) {
      if (this._cancel) break
      const rel = stack.pop()
      const abs = rel ? join(root, rel) : root
      let items
      try { items = await readdir(abs, { withFileTypes: true }) } catch { continue }
      for (const it of items) {
        const childRel = rel ? rel + '/' + it.name : it.name
        if (skip(childRel)) { skippedExcluded++; continue }
        const childAbs = join(root, childRel)
        if (it.isSymbolicLink()) {
          count++
          if (paths) paths.add(childRel)
          if (onEntry) await onEntry({ rel: childRel, abs: childAbs, type: 'l' })
          continue
        }
        if (it.isDirectory()) { stack.push(childRel); continue }
        if (!it.isFile()) continue
        let st
        try { st = await lstat(childAbs) } catch { continue }
        if (maxFile && st.size > maxFile) { skippedBig++; continue }
        count++; bytes += st.size
        if (paths) paths.add(childRel)
        if (onEntry) await onEntry({ rel: childRel, abs: childAbs, type: 'f', size: st.size, mtimeMs: Math.round(st.mtimeMs) })
      }
    }
    return { count, bytes, skippedBig, skippedExcluded, paths }
  }

  async _loadPacks() {
    this.packIndex = new Map()
    const names = await readdir(this.packsDir).catch(() => [])
    for (const name of names) {
      if (!name.endsWith('.json')) continue
      try {
        const meta = JSON.parse(await readFile(join(this.packsDir, name), 'utf8'))
        const pack = meta && meta.pack
        if (!pack || !existsSync(join(this.packsDir, pack))) continue
        for (const [hash, offset, length] of meta.entries || []) {
          if (!this.packIndex.has(hash)) this.packIndex.set(hash, { pack, offset, length })
        }
      } catch {}
    }
  }

  _hasObject(hash) {
    return existsSync(join(this.objectsDir, hash.slice(0, 2), hash)) || this.packIndex.has(hash)
  }

  // 把这一轮新增的对象写进一个 pack 文件，并落一份 <hash,offset,length> 索引。
  async _writePack(id, entries) {
    const seen = new Set()
    const uniq = []
    for (const e of entries) {
      if (!e || !e.hash || seen.has(e.hash)) continue
      seen.add(e.hash)
      uniq.push(e)
    }
    if (!uniq.length) return { added: 0 }
    const pack = id + '-objects.pack'
    const packPath = join(this.packsDir, pack)
    const tmp = packPath + '.tmp'
    const out = await open(tmp, 'w')
    const rows = []
    let offset = 0
    try {
      for (const e of uniq) {
        const src = await open(e.abs, 'r')
        try {
          const size = e.size
          let pos = 0
          while (pos < size) {
            const buf = Buffer.allocUnsafe(Math.min(4 * 1024 * 1024, size - pos))
            const { bytesRead } = await src.read(buf, 0, buf.length, pos)
            if (!bytesRead) break
            await out.write(buf, 0, bytesRead, offset + pos)
            pos += bytesRead
          }
          rows.push([e.hash, offset, pos])
          offset += pos
        } finally { await src.close().catch(() => {}) }
      }
      await out.close()
      await rename(tmp, packPath)
    } catch (err) {
      await out.close().catch(() => {})
      await rm(tmp, { force: true }).catch(() => {})
      throw err
    }
    await atomicWrite(join(this.packsDir, id + '-objects.json'), JSON.stringify({ pack, entries: rows }))
    for (const [hash, off, len] of rows) this.packIndex.set(hash, { pack, offset: off, length: len })
    return { added: rows.length }
  }

  async _materializeObject(hash, dstTmp) {
    const obj = join(this.objectsDir, hash.slice(0, 2), hash)
    if (existsSync(obj)) { await copyFile(obj, dstTmp); return }
    const entry = this.packIndex.get(hash)
    if (!entry) throw new Error('object-missing')
    if (!entry.length) { await writeFile(dstTmp, Buffer.alloc(0)); return }
    const src = createReadStream(join(this.packsDir, entry.pack), { start: entry.offset, end: entry.offset + entry.length - 1 })
    await pipeline(src, createWriteStream(dstTmp))
  }

  // 一次遍历收集 entries，再批量哈希（原生并行），最后顺序写清单/对象。
  async _snapshotRoot(root, id, prevMap) {
    const items = []
    const summary = await this._walk(root.path, {
      onEntry: async (f) => {
        if (this._cancel) return
        items.push(f)
        this.progress.done++
      },
    })
    if (this._cancel) return null

    const reusedMap = new Map()
    const pending = []
    const pendingItems = []
    let reused = 0
    for (const f of items) {
      if (f.type !== 'f') continue
      const p = prevMap.get(f.rel)
      if (p && p[1] === 'f' && p[2] === f.size && p[3] === f.mtimeMs && this._hasObject(p[4])) {
        reusedMap.set(f.rel, p[4])
        reused++
      } else {
        pending.push(f.abs)
        pendingItems.push(f)
      }
    }
    const hashes = pending.length ? await hashFiles(pending) : []
    const freshMap = new Map()
    for (let i = 0; i < pendingItems.length; i++) {
      if (hashes[i]) freshMap.set(pendingItems[i].rel, hashes[i])
    }
    const fresh = []
    for (const f of items) {
      if (f.type === 'f' && freshMap.has(f.rel)) fresh.push({ abs: f.abs, hash: freshMap.get(f.rel), size: f.size })
    }

    const ws = createWriteStream(this._manifestPath(id, root.id))
    const gz = createGzip({ level: 6 })
    gz.pipe(ws)
    let buffer = ''
    const flush = () => new Promise((r) => { const b = buffer; buffer = ''; if (!b) return r(); gz.write(b, r) })

    let count = 0, bytes = 0
    for (const f of items) {
      if (this._cancel) break
      if (f.type === 'l') {
        let target = ''
        try { target = await readlink(f.abs) } catch {}
        buffer += JSON.stringify([f.rel, 'l', target]) + '\n'
        count++
      } else {
        const hash = reusedMap.get(f.rel) || freshMap.get(f.rel)
        if (!hash) continue
        buffer += JSON.stringify([f.rel, 'f', f.size, f.mtimeMs, hash]) + '\n'
        count++; bytes += f.size
      }
      if (buffer.length > 1 << 20) await flush()
    }
    await flush()
    // 先挂 finish 再 end：小文件时流会在 end() 回调里跑完，之后 on('finish') 永远等不到。
    await new Promise((resolve, reject) => {
      ws.on('finish', resolve)
      ws.on('error', reject)
      gz.on('error', reject)
      gz.end()
    })
    return { count, bytes, fresh, reused, skippedBig: summary.skippedBig, skippedExcluded: summary.skippedExcluded }
  }

  async scan(path) {
    const st = await stat(path).catch(() => null)
    if (!st || !st.isDirectory()) throw new Error('不是目录：' + path)
    const r = await this._walk(path)
    return { path, count: r.count, bytes: r.bytes, skippedBig: r.skippedBig, skippedExcluded: r.skippedExcluded }
  }

  // ---------------------------------------------------------------- 清单

  _manifestPath(id, rootId) { return join(this.snapshotsDir, id, rootId + '.jsonl.gz') }

  async _readManifest(id, rootId) {
    const file = this._manifestPath(id, rootId)
    const out = new Map()
    if (!existsSync(file)) return out
    const raw = await new Promise((res, rej) => {
      const chunks = []
      const gunzip = createGunzip()
      gunzip.on('data', (c) => chunks.push(c))
      gunzip.on('end', () => res(Buffer.concat(chunks).toString('utf8')))
      gunzip.on('error', rej)
      createReadStream(file).pipe(gunzip)
    })
    for (const line of raw.split('\n')) {
      if (!line) continue
      let e
      try { e = JSON.parse(line) } catch { continue }
      out.set(e[0], e)
    }
    return out
  }

  async listSnapshots() {
    const names = await readdir(this.snapshotsDir).catch(() => [])
    const out = []
    for (const n of names) {
      const meta = await readJson(join(this.snapshotsDir, n, 'snapshot.json'), null)
      if (meta) out.push(meta)
    }
    out.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    return out
  }

  async usage(force = false) {
    // 面板每 4 秒问一次状态，对象目录可能有几十万个文件 —— 必须缓存，
    // 否则光是算用量就能把 CPU 吃满。快照 / 回收 / 删除之后主动失效。
    const now = Date.now()
    if (!force && this._usageCache && now - this._usageCache.at < 30000) return this._usageCache.value
    let bytes = 0, files = 0
    const stack = [this.objectsDir]
    while (stack.length) {
      const d = stack.pop()
      let items = []
      try { items = await readdir(d, { withFileTypes: true }) } catch { continue }
      for (const it of items) {
        if (it.isDirectory()) { stack.push(join(d, it.name)); continue }
        if (!it.isFile()) continue
        try { const s = await lstat(join(d, it.name)); bytes += s.size; files++ } catch {}
      }
    }
    for (const name of await readdir(this.packsDir).catch(() => [])) {
      if (!name.endsWith('.pack')) continue
      try { const s = await lstat(join(this.packsDir, name)); bytes += s.size } catch {}
    }
    files += this.packIndex.size
    let free = 0
    try { const fs2 = await statfs(this.store); free = Number(fs2.bavail) * Number(fs2.bsize) } catch {}
    const value = { bytes, files, free, quota: (Number(this.settings.quotaGB) || 0) * 1024 ** 3 }
    this._usageCache = { at: now, value }
    return value
  }

  // ---------------------------------------------------------------- 快照

  async snapshot(opts = {}) {
    // 宿主进程和退出时的独立进程共用同一个 store：用文件锁互斥。
    // 锁里记了 pid：若那个进程已不存在，立即接管（不再干等 20 分钟）；
    // 否则超过 20 分钟也视为死锁接管。
    let stale = true
    try {
      const st = await stat(this.lockFile)
      stale = Date.now() - st.mtimeMs > 20 * 60_000
      if (!stale) {
        const pidTxt = (await readFile(this.lockFile, 'utf8').catch(() => '')).trim()
        const pid = Number(pidTxt)
        if (pid && pid !== process.pid) {
          try { process.kill(pid, 0); stale = false } catch { stale = true } // kill(pid,0) 抛错=进程已死
        } else if (pid === process.pid) {
          stale = true // 自己残留的锁
        }
      }
    } catch { stale = true }
    if (!stale) throw new Error('另一个进程正在拍快照')
    await writeFile(this.lockFile, String(process.pid)).catch(() => {})
    try {
      return await this._snapshotBody(opts)
    } finally {
      await rm(this.lockFile, { force: true }).catch(() => {})
    }
  }

  async _snapshotBody({ kind = 'hourly', note = '' } = {}) {
    dbg('body:start ' + kind)
    if (this.progress.running) throw new Error('已经有一份快照在跑')
    if (!this.settings.enabled) throw new Error('插件已禁用')
    if (kind === 'hourly' && !this.settings.firstRunConfirmed) throw new Error('首次全量还没确认')

    const u = await this.usage()
    dbg('body:usage')
    const minFree = (Number(this.settings.minFreeGB) || 0) * 1024 ** 3
    if (u.free && u.free - minFree <= 0) throw new Error('剩余空间不足 ' + this.settings.minFreeGB + ' GB，已拒绝快照')

    const startedAt = Date.now()
    let id = stamp() + '-' + kind
    let seq = 1
    while (existsSync(join(this.snapshotsDir, id))) id = stamp() + '-' + kind + '-' + (++seq)
    const dir = join(this.snapshotsDir, id)
    await mkdir(dir, { recursive: true })
    this._cancel = false
    this.progress = { running: true, id, kind, phase: '准备', done: 0, total: 0, bytes: 0, startedAt }

    const roots = this.roots()
    const prevList = await this.listSnapshots()
    const prev = prevList.find((s) => s.kind !== 'pre-restore') || prevList[0] || null
    const prevManifests = new Map()
    if (prev) {
      for (const r of roots) {
        try { prevManifests.set(r.id, await this._readManifest(prev.id, r.id)) } catch { prevManifests.set(r.id, new Map()) }
      }
    }

    const metas = []
    const freshAll = []
    let addedObjects = 0, reused = 0, totalBytes = 0, totalFiles = 0

    for (const root of roots) {
      if (this._cancel) break
      const st = await stat(root.path).catch(() => null)
      if (!st || !st.isDirectory()) { metas.push({ ...root, missing: true, count: 0, bytes: 0 }); continue }

      const prevMap = prevManifests.get(root.id) || new Map()
      this.progress.phase = '扫描 ' + root.label
      this.progress.root = root.id
      const res = await this._snapshotRoot(root, id, prevMap)
      if (!res) continue
      dbg('body:root done ' + root.id)
      if (res.fresh && res.fresh.length) freshAll.push(...res.fresh)
      reused += res.reused
      totalBytes += res.bytes; totalFiles += res.count
      this.progress.bytes = totalBytes
      metas.push({ ...root, count: res.count, bytes: res.bytes, skippedBig: res.skippedBig, skippedExcluded: res.skippedExcluded })
    }

    if (this._cancel) {
      await rm(dir, { recursive: true, force: true }).catch(() => {})
      this.progress = { running: false, cancelled: true }
      throw new Error('已取消')
    }

    try { addedObjects = (await this._writePack(id, freshAll)).added } catch (err) {
      await rm(dir, { recursive: true, force: true }).catch(() => {})
      this.progress = { running: false }
      throw err
    }

    const meta = {
      id, kind, note: String(note || '').slice(0, 200),
      createdAt: new Date(startedAt).toISOString(),
      day: dayKey(new Date(startedAt)),
      durationMs: Date.now() - startedAt,
      totals: { files: totalFiles, bytes: totalBytes, addedObjects, reused },
      roots: metas,
      pinned: (this.settings.pinned || []).includes(id),
    }
    dbg('body:write meta')
    await atomicWrite(join(dir, 'snapshot.json'), JSON.stringify(meta, null, 2))
    this.state.lastSnapshotAt = meta.createdAt
    await this._saveState()
    this.log('snapshot ' + id + ' · ' + totalFiles + ' 文件 · ' + humanBytes(totalBytes) + ' · 新增对象 ' + addedObjects)
    this.progress = { running: false, last: meta }
    this._usageCache = null
    dbg('body:gc')
    await this.collectGarbage().catch(() => {})
    dbg('body:done')
    return meta
  }

  cancel() { this._cancel = true }

  // ---------------------------------------------------------------- 保留 + GC

  retentionPlan(snaps) {
    const keep = new Set()
    const sorted = snaps.slice().sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    const n = Math.max(1, Math.min(10, Number(this.settings.keepRecent) || 2))
    for (const s of sorted.slice(0, n)) keep.add(s.id)
    if (this.settings.dailyFallback) {
      const today = dayKey(new Date())
      const prevDays = sorted.filter((s) => s.day && s.day < today)
      if (prevDays.length) keep.add(prevDays[0].id)
    }
    // 手动快照（用户点「立即快照」）永不被自动删除，直到用户自己删或取消保留
    for (const s of sorted) if (s.kind === 'manual') keep.add(s.id)
    for (const p of (this.settings.pinned || []).slice(0, 3)) if (sorted.some((s) => s.id === p)) keep.add(p)
    for (const p of this._protect) if (sorted.some((s) => s.id === p)) keep.add(p)
    return { keep, drop: sorted.filter((s) => !keep.has(s.id)) }
  }

  async collectGarbage() {
    this._usageCache = null
    const snaps = await this.listSnapshots()
    const { keep, drop } = this.retentionPlan(snaps)
    for (const s of drop) await rm(join(this.snapshotsDir, s.id), { recursive: true, force: true }).catch(() => {})
    const alive = new Set()
    for (const id of keep) {
      const meta = snaps.find((s) => s.id === id)
      if (!meta) continue
      for (const r of meta.roots || []) {
        let m
        try { m = await this._readManifest(id, r.id) }
        catch (err) {
          this.log('gc 中止：清单读不出来（' + id + '/' + r.id + '）· ' + (err && err.message))
          return { removed: 0, kept: keep.size, dropped: 0, aborted: true }
        }
        for (const entry of m.values()) if (entry[1] === 'f') alive.add(entry[4])
      }
    }
    let removed = 0
    for (const d of await readdir(this.objectsDir).catch(() => [])) {
      const full = join(this.objectsDir, d)
      for (const f of await readdir(full).catch(() => [])) {
        if (!alive.has(f)) { await rm(join(full, f), { force: true }).catch(() => {}); removed++ }
      }
    }
    // pack 文件按「任何一个对象还活着就整包保留」处理；没有任何活对象的整包删除。
    const packNames = await readdir(this.packsDir).catch(() => [])
    const packJson = packNames.filter((n) => n.endsWith('.json'))
    for (const name of packJson) {
      try {
        const meta = JSON.parse(await readFile(join(this.packsDir, name), 'utf8'))
        const entries = meta.entries || []
        const anyAlive = entries.some(([hash]) => alive.has(hash))
        if (!anyAlive) {
          await rm(join(this.packsDir, name), { force: true }).catch(() => {})
          if (meta.pack) await rm(join(this.packsDir, meta.pack), { force: true }).catch(() => {})
          removed += entries.length
        }
      } catch {}
    }
    // 没有索引的孤儿 pack 一并清掉。
    const remaining = await readdir(this.packsDir).catch(() => [])
    const known = new Set(remaining.filter((n) => n.endsWith('.json')).map((n) => n.replace(/\.json$/, '') + '.pack'))
    for (const name of remaining) {
      if (name.endsWith('.pack') && !known.has(name)) await rm(join(this.packsDir, name), { force: true }).catch(() => {})
    }
    await this._loadPacks()
    if (removed) this.log('gc · 回收 ' + removed + ' 个废弃对象')
    return { removed, kept: keep.size, dropped: drop.length }
  }

  // 迁移存档位置：把整个 store 目录搬到 newStore，并记下覆盖路径供下次启动使用。
  // 只做真正的目录移动；成功返回新路径，失败抛错（调用方负责提示用户）。
  async relocateStore(newStore) {
    const target = String(newStore || '').trim()
    if (!target) throw new Error('新路径为空')
    if (target === this.store) return { moved: false, store: this.store }
    // 新位置不能是旧位置内部
    const norm = (x) => x.replace(/[\\/]+/g, '/').replace(/\/+$/, '').toLowerCase()
    const from = norm(this.store), to = norm(target)
    if (to.startsWith(from + '/')) throw new Error('新路径不能位于旧路径里面')
    const fsMod = await import('node:fs/promises')
    const parent = target.replace(/[\\/][^\\/]+$/, '')
    await fsMod.mkdir(parent, { recursive: true }).catch(() => {})
    // 目标已存在且非空则拒绝，避免覆盖
    const exists = await fsMod.stat(target).then(() => true).catch(() => false)
    if (exists) {
      const kids = await fsMod.readdir(target).catch(() => [])
      if (kids.length) throw new Error('目标目录已存在且非空')
    }
    // 优先 rename（同盘瞬间完成），跨盘退化为 copy + 删旧
    try {
      await fsMod.rename(this.store, target)
    } catch (e) {
      await fsMod.cp(this.store, target, { recursive: true })
      await fsMod.rm(this.store, { recursive: true, force: true })
    }
    // 记下覆盖路径：写到 home 下的 timewarp-store.json，宿主下次启动读它
    const marker = (await import('node:path')).join(this.home, 'timewarp-store.json')
    await (await import('./util.js')).atomicWrite(marker, JSON.stringify({ store: target }, null, 2))
    this.log('store 已迁移 → ' + target + '（重启宿主后生效）')
    return { moved: true, store: target, restartRequired: true }
  }

  async deleteSnapshot(id) {
    this._usageCache = null
    await rm(join(this.snapshotsDir, id), { recursive: true, force: true })
    this.settings.pinned = (this.settings.pinned || []).filter((p) => p !== id)
    await this._saveSettings()
    await this.collectGarbage().catch(() => {})
    return { deleted: id }
  }

  // ---------------------------------------------------------------- 恢复

  async restore(id, { deleteExtras = null, dryRun = false, roots: only = null, preSnapshot = true } = {}) {
    const snaps = await this.listSnapshots()
    const meta = snaps.find((s) => s.id === id)
    if (!meta) throw new Error('找不到快照 ' + id)
    if (this.progress.running) throw new Error('有任务在跑，稍后再恢复')

    const result = { id, written: 0, identical: 0, deleted: 0, failed: [], startedAt: new Date().toISOString(), dryRun }
    this._protect.add(id)
    try { return await this._restoreInner(meta, result, { deleteExtras, dryRun, only, preSnapshot }) }
    finally {
      this._protect.delete(id)
      this.progress = { running: false, lastRestore: result }
      await this.collectGarbage().catch(() => {})
    }
  }

  async _restoreInner(meta, result, opts) {
    const id = meta.id
    const { deleteExtras, dryRun, only, preSnapshot } = opts
    if (!dryRun && preSnapshot !== false) {
      try { await this.snapshot({ kind: 'pre-restore', note: '恢复 ' + id + ' 之前自动留档' }) }
      catch (e) { this.log('pre-restore 失败：' + e.message) }
    }
    this.progress = { running: true, id: 'restore-' + id, phase: dryRun ? '预检' : '恢复文件', done: 0, total: 0, startedAt: Date.now() }

    const wantDelete = deleteExtras === null ? !!this.settings.deleteExtrasOnRestore : !!deleteExtras
    const maxFile = (Number(this.settings.maxFileMB) || 0) * 1024 * 1024

    for (const r of meta.roots || []) {
      if (only && !only.includes(r.id)) continue
      if (r.missing) continue
      this.progress.phase = (dryRun ? '预检 ' : '恢复 ') + r.label
      const manifest = await this._readManifest(id, r.id)
      this.progress.total = manifest.size
      const jobs = []
      for (const e of manifest.values()) {
        const rel = e[0], type = e[1]
        const abs = join(r.path, rel)
        if (type === 'l') {
          if (dryRun) continue
          const cur = await lstat(abs).catch(() => null)
          if (cur) continue
          try { await mkdir(dirname(abs), { recursive: true }); await symlink(e[2], abs).catch(() => {}); result.written++ }
          catch (err) { result.failed.push({ path: abs, error: String(err.code || err.message) }) }
          continue
        }
        const size = e[2], mtime = e[3], hash = e[4]
        if (maxFile && size > maxFile) continue
        const cur = await lstat(abs).catch(() => null)
        if (cur && cur.isFile() && cur.size === size && Math.abs(cur.mtimeMs - mtime) < 2) { result.identical++; this.progress.done++; continue }
        if (dryRun) { result.written++; this.progress.done++; continue }
        if (!this._hasObject(hash)) { result.failed.push({ path: abs, error: 'object-missing' }); this.progress.done++; continue }
        jobs.push({ abs, size, mtime, hash })
      }
      let cursor = 0
      const worker = async () => {
        for (;;) {
          const i = cursor++
          if (i >= jobs.length) return
          const j = jobs[i]
          try {
            await mkdir(dirname(j.abs), { recursive: true })
            const tmp = j.abs + '.tw-' + process.pid
            await this._materializeObject(j.hash, tmp)
            try { await rename(tmp, j.abs) }
            catch { await rm(tmp, { force: true }).catch(() => {}); await this._materializeObject(j.hash, j.abs) }
            try { await utimes(j.abs, j.mtime / 1000, j.mtime / 1000) } catch {}
            result.written++
          } catch (err) {
            result.failed.push({ path: j.abs, error: String(err.code || err.message) })
          }
          this.progress.done++
        }
      }
      await Promise.all(Array.from({ length: Math.min(8, jobs.length) }, () => worker()))

      if (wantDelete && !dryRun) {
        this.progress.phase = '清理新增文件 ' + r.label
        const cur = await this._walk(r.path, { collectPaths: true })
        for (const rel of cur.paths || []) {
          if (!manifest.has(rel)) { await rm(join(r.path, rel), { force: true }).catch(() => {}); result.deleted++ }
        }
      }
    }

    result.finishedAt = new Date().toISOString()
    if (result.failed.length) {
      await atomicWrite(join(this.store, 'pending-restore.json'), JSON.stringify(result.failed, null, 2))
      this.log('restore ' + id + ' · 写入 ' + result.written + ' · 失败 ' + result.failed.length)
    } else {
      await rm(join(this.store, 'pending-restore.json'), { force: true }).catch(() => {})
      this.log('restore ' + id + ' · 写入 ' + result.written + ' · 一致 ' + result.identical)
    }
    return result
  }

  // ---------------------------------------------------------------- 对外状态

  async snapshotDetail(id) {
    const meta = await readJson(join(this.snapshotsDir, id, 'snapshot.json'), null)
    if (!meta) throw new Error('找不到快照')
    const roots = []
    for (const r of meta.roots || []) {
      const m = await this._readManifest(id, r.id).catch(() => new Map())
      let bytes = 0, files = 0
      const buckets = new Map()
      for (const e of m.values()) {
        if (e[1] !== 'f') continue
        files++; bytes += e[2]
        const top = e[0].includes('/') ? e[0].slice(0, e[0].indexOf('/')) : '(根目录)'
        buckets.set(top, (buckets.get(top) || 0) + e[2])
      }
      const top = [...buckets.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([name, b]) => ({ name, bytes: b }))
      roots.push({ ...r, files, bytes, top })
    }
    return { ...meta, store: this.store, rootsDetail: roots }
  }

  async stateSnapshot() {
    const [snaps, usage] = await Promise.all([this.listSnapshots(), this.usage()])
    const { keep } = this.retentionPlan(snaps)
    const detected = await this.detectWorkspaces().catch(() => [])
    return {
      ok: true,
      settings: this.settings,
      snapshots: snaps.map((s) => ({ ...s, keep: keep.has(s.id) })),
      usage,
      progress: this.progress,
      // 没有快照时清掉 lastSnapshotAt，避免概览/头部还显示「上次 X 分钟前」的假象
      state: snaps.length ? this.state : { ...this.state, lastSnapshotAt: null },
      crashSuspected: this.crashSuspected,
      detectedWorkspaces: detected,
      store: this.store,
      home: this.home,
    }
  }
}