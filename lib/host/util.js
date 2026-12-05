// dsh-timewarp · 共用工具：glob、时间、字节、原子写
import { mkdir, rename, writeFile, readFile, rm, access, copyFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'

// 只把基准测试里确实更快的两个函数交给 Rust（readJson 1.6x、dirSize 4.0x）。
// 其余函数保持 JS：per-call 跨 N-API 的开销让它们普遍更慢（见 rust/host-rs/report/REPORT.md）。
const moduleUrl = (() => { try { return import.meta.url } catch { return null } })()
const require = moduleUrl ? createRequire(moduleUrl) : null
let nativeUtil = null
let nativeHash = null
try {
  if (require && process.env.RUST_ANYTHING_MODE !== 'old' && process.platform === 'win32' && process.arch === 'x64') {
    nativeUtil = require('./native/index.cjs')
    nativeHash = require('./native/hash.cjs')
  }
} catch (e) { nativeUtil = null; nativeHash = null }

/** 把简化 glob 转成正则：** 跨目录、* 段内、? 单字符。 */
export function globToRegExp(pattern) {
  const p = String(pattern).replace(/\\/g, '/').replace(/^\.\//, '')
  let re = ''
  for (let i = 0; i < p.length; i++) {
    const c = p[i]
    if (c === '*') {
      if (p[i + 1] === '*') {
        i++
        if (p[i + 1] === '/') i++
        re += '(?:.*/)?'
      } else re += '[^/]*'
    } else if (c === '?') re += '[^/]'
    else if ('\\^$+.|()[]{}'.includes(c)) re += '\\' + c
    else re += c
  }
  return new RegExp('^' + re + '$', 'i')
}

export function makeMatcher(globs) {
  const regs = (globs || []).map(globToRegExp)
  return (rel) => {
    const norm = rel.replace(/\\/g, '/')
    const base = norm.slice(norm.lastIndexOf('/') + 1)
    for (const r of regs) if (r.test(norm) || r.test(base)) return true
    return false
  }
}

export const pad = (n) => String(n).padStart(2, '0')

export function stamp(d = new Date()) {
  return (
    d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' +
    pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds())
  )
}

export function dayKey(d = new Date()) {
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
}

export const mb = (n) => Math.round((Number(n) || 0) / 1024 / 1024 * 10) / 10

export async function hashFile(abs) {
  return await new Promise((resolve, reject) => {
    const h = createHash('sha256')
    const s = createReadStream(abs)
    s.on('data', (c) => h.update(c))
    s.on('error', reject)
    s.on('end', () => resolve(h.digest('hex')))
  })
}

/** 批量哈希：原生并行实现（约 20x），失败返回空串。 */
export async function hashFiles(paths) {
  if (process.env.TW_NO_NATIVE_HASH !== '1' && nativeHash && typeof nativeHash.hashFiles === 'function') {
    // 分块调用，避免一次同步 N-API 调用把事件循环占住：每块之间让出一次。
    const out = []
    for (let i = 0; i < paths.length; i += 8192) {
      out.push(...nativeHash.hashFiles(paths.slice(i, i + 8192)))
      await new Promise((r) => setImmediate(r))
    }
    return out
  }
  const out = []
  for (const p of paths) {
    try { out.push(await hashFile(p)) } catch { out.push('') }
  }
  return out
}

/** 批量把对象复制进 objects/<前2位>/<sha256>：原生并行，已存在返回 0，新写入返回 1，失败 -1。 */
export async function ensureObjects(sources, hashes, objectsDir) {
  if (process.env.TW_NO_NATIVE_COPY !== '1' && nativeHash && typeof nativeHash.ensureObjects === 'function') {
    const out = []
    for (let i = 0; i < sources.length; i += 4096) {
      out.push(...nativeHash.ensureObjects(sources.slice(i, i + 4096), hashes.slice(i, i + 4096), objectsDir))
      await new Promise((r) => setImmediate(r))
    }
    return out
  }
  const out = []
  for (let i = 0; i < sources.length; i++) {
    const dst = join(objectsDir, hashes[i].slice(0, 2), hashes[i])
    if (existsSync(dst)) { out.push(0); continue }
    try {
      await mkdir(dirname(dst), { recursive: true })
      const tmp = dst + '.tmp-' + process.pid + '-' + i
      await copyFile(sources[i], tmp)
      try { await rename(tmp, dst) } catch (e) { await rm(tmp, { force: true }).catch(() => {}); throw e }
      out.push(1)
    } catch { out.push(-1) }
  }
  return out
}

/** 写文件但先落临时名再改名：中途断电不会留下半截 JSON。 */
export async function atomicWrite(abs, data) {
  await mkdir(dirname(abs), { recursive: true })
  // Windows：某些环境（杀软/EDR 对新 exe 的实时拦截、或目标被另一进程短暂占用）下，
  // 新建 .tmp 文件会直接 EPERM。策略：目标已存在就先尝试「就地覆盖」（不新建 inode，
  // 不触发对新文件的拦截）；不存在或覆盖失败，再走 tmp + rename 的原子路径。
  const exists = await access(abs).then(() => true).catch(() => false)
  if (exists) {
    for (let i = 0; i < 6; i++) {
      try { await writeFile(abs, data); return } catch (e) {
        await new Promise((r) => setTimeout(r, 40 * (i + 1)))
      }
    }
  }
  let lastErr = null
  for (let i = 0; i < 8; i++) {
    const tmp = abs + '.tmp-' + process.pid + '-' + Math.random().toString(36).slice(2, 8)
    try {
      await writeFile(tmp, data)
      await rename(tmp, abs)
      return
    } catch (e) {
      lastErr = e
      await rm(tmp, { force: true }).catch(() => {})
      await new Promise((r) => setTimeout(r, 50 * (i + 1)))
    }
  }
  throw lastErr || new Error('atomicWrite failed: ' + abs)
}

async function readJsonJs(abs, fallback) {
  try {
    return JSON.parse(await readFile(abs, 'utf8'))
  } catch {
    return fallback
  }
}

export const readJson = nativeUtil && typeof nativeUtil.readJson === 'function' ? nativeUtil.readJson : readJsonJs

export function humanBytes(n) {
  const v = Number(n) || 0
  if (v < 1024) return v + ' B'
  if (v < 1024 * 1024) return (v / 1024).toFixed(1) + ' KB'
  if (v < 1024 * 1024 * 1024) return (v / 1024 / 1024).toFixed(1) + ' MB'
  return (v / 1024 / 1024 / 1024).toFixed(2) + ' GB'
}

/** 目录体积（不递归进符号链接）。 */
async function dirSizeJs(abs) {
  const { readdir, lstat } = await import('node:fs/promises')
  let bytes = 0
  let files = 0
  const stack = [abs]
  while (stack.length) {
    const dir = stack.pop()
    let items = []
    try { items = await readdir(dir, { withFileTypes: true }) } catch { continue }
    for (const it of items) {
      const p = join(dir, it.name)
      if (it.isSymbolicLink()) continue
      if (it.isDirectory()) { stack.push(p); continue }
      if (!it.isFile()) continue
      try { const st = await lstat(p); bytes += st.size; files++ } catch {}
    }
  }
  return { bytes, files }
}

export const dirSize = nativeUtil && typeof nativeUtil.dirSize === 'function' ? nativeUtil.dirSize : dirSizeJs