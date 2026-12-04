import React from 'react'
import { call, getState, refresh, subscribe } from './store.js'
import { ensureM3E } from './m3e.js'

// 常驻组件：不画界面，只负责两件事 ——
//   1. 定时刷新宿主状态（退出守卫和别的视图都要用）
//   2. 关窗口时拦一次，并把「备份并退出 / 直接退出」的选择权交给用户
export default function Watcher() {
  const [state, setState] = React.useState(getState())
  const [exitAsk, setExitAsk] = React.useState(false)
  const [m3eReady, setM3eReady] = React.useState(typeof customElements !== 'undefined' && !!customElements.get('m3e-theme'))
  const allowExit = React.useRef(false)

  React.useEffect(function () { return subscribe(setState) }, [])

  React.useEffect(function () {
    let alive = true
    const tick = function () { if (alive) void refresh().catch(function () {}) }
    tick()
    const id = setInterval(tick, 5000)
    return function () { alive = false; clearInterval(id) }
  }, [])

  if (!exitAsk || !m3eReady) return null

  const doExit = function (withBackup) {
    setExitAsk(false)
    allowExit.current = true
    if (withBackup) {
      void call('exit-intent', { kind: 'intent' }).catch(function () {})
      setTimeout(function () { try { window.close() } catch (e) {} }, 700)
    } else {
      try { window.close() } catch (e) {}
    }
  }

  const last = state && state.state && state.state.lastSnapshotAt
  const ago = last ? Math.max(0, Math.round((Date.now() - new Date(last).getTime()) / 60000)) : -1

  return React.createElement('m3e-dialog', { open: '', id: 'tw-exit', dismissible: '' },
    React.createElement('span', { slot: 'header' }, '关闭前要拍一份快照吗？'),
    React.createElement('div', { className: 'tw-dialog-body' },
      React.createElement('p', { className: 'tw-small' }, ago < 0 ? '还没有任何快照。' : ('距上次快照：' + ago + ' 分钟前。')),
      React.createElement('p', { className: 'tw-small tw-muted' }, '选「备份并退出」后，快照由独立进程继续跑完，你马上就能关窗口。'),
    ),
    React.createElement('div', { slot: 'actions', end: '', className: 'tw-row' },
      React.createElement('m3e-button', { variant: 'text', onClick: function () { setExitAsk(false) } }, '取消'),
      React.createElement('m3e-button', { variant: 'text', onClick: function () { doExit(false) } }, '直接退出'),
      React.createElement('m3e-button', { variant: 'filled', onClick: function () { doExit(true) } },
        React.createElement('m3e-dialog-action', { 'return-value': 'ok' }, '备份并退出')),
    ),
  )
}