// 极简共享状态：会话视图里的面板和常驻 watcher 都读这一份。
const listeners = new Set()
let current = null

export function getState() { return current }

export function setState(next) {
  current = next
  for (const fn of listeners) { try { fn(next) } catch (e) {} }
}

export function subscribe(fn) {
  listeners.add(fn)
  return function () { listeners.delete(fn) }
}

export async function call(path, body) {
  const opt = body === undefined
    ? { cache: 'no-store', credentials: 'same-origin' }
    : { method: 'POST', cache: 'no-store', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
  const res = await fetch('/timewarp/' + path, opt)
  let j = null
  try { j = await res.json() } catch (e) { j = null }
  if (!j || j.ok === false) throw new Error((j && j.error) || ('HTTP ' + res.status))
  return j
}

export async function refresh() {
  const s = await call('state')
  setState(s)
  return s
}
