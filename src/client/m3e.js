// m3e 组件库按需加载：不进 client.js，第一次开面板时从宿主路由取。
let promise = null

export function report(message, detail) {
  try {
    void fetch('/timewarp/log-client', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: message, detail: detail }),
    }).catch(function () {})
  } catch (e) { /* 报不上就算了 */ }
}

// 同一批自定义元素谁先 define 都算数：把重复 define 变成无操作，
// 免得我们和别的插件（比如 dsh-m3e-mcp 自带的 vendor 副本）互相把对方的模块炸掉。
export function guardDefineOnce() { return guardDefine() }

function guardDefine() {
  if (typeof customElements === 'undefined' || customElements.__twGuarded) return
  const original = customElements.define.bind(customElements)
  customElements.define = function (name, ctor, options) {
    if (customElements.get(name)) return undefined
    return original(name, ctor, options)
  }
  try { Object.defineProperty(customElements, '__twGuarded', { value: true }) } catch (e) {}
}

export function ensureM3E() {
  // 组件库已经静态打进 client.js 了（桌面端是 dsh-app:// 协议，按需 import 一个
  // 绝对路径会被拦掉，所以只能走打包）。这里只保留去重保护与兼容返回。
  return Promise.resolve()
}

function legacyEnsure() {
  if (typeof customElements !== 'undefined' && customElements.get('m3e-theme')) return Promise.resolve()
  guardDefine()
  if (!promise) {
    const url = '/timewarp/vendor/m3e.js'
    promise = import(url).catch(function (e) {
      promise = null
      report('加载 m3e 组件库失败：' + String(e && e.message), String(e && e.stack))
      throw e
    })
  }
  return promise
}