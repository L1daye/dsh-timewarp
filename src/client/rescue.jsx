// 救援端的界面：直接挂 DSH 里那个面板（src/client/app.jsx），不另画一套。
// 面板走的是 /timewarp/* 契约，这里给每个请求补上一次性 token。
import React from 'react'
import './elements.js'
import { createRoot } from 'react-dom/client'
import App from './app.jsx'
import { setState } from './store.js'

const token = new URLSearchParams(location.search).get('t') || ''
const realFetch = window.fetch.bind(window)
window.fetch = function (input, init) {
  const url = typeof input === 'string' ? input : (input && input.url) || ''
  if (url.startsWith('/timewarp/') && !url.includes('t=')) {
    const next = url + (url.includes('?') ? '&' : '?') + 't=' + encodeURIComponent(token)
    return realFetch(next, init)
  }
  return realFetch(input, init)
}

// 面板自带加载态（「正在读取宿主状态…」），所以直接挂上，数据自己会来。
// store 的 4 秒轮询负责补；先用裸请求抢跑一次，成功就把数据塞进 store。
createRoot(document.getElementById('root')).render(React.createElement(App, null))

function prefetch() {
  realFetch('/timewarp/state?t=' + encodeURIComponent(token), { cache: 'no-store' })
    .then(function (r) { return r.json() })
    .then(function (j) { if (j && j.ok) setState(j) })
    .catch(function () {})
}
if (document.readyState === 'complete') prefetch()
else window.addEventListener('load', prefetch, { once: true })
