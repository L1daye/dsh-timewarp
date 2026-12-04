// m3e 组件库已静态打包进 client.js；这里只保留重复 define 保护与错误上报。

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

// 兼容旧调用：组件随包加载，无需异步等待。
export function ensureM3E() { return Promise.resolve() }
