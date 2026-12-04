import React from 'react'
import './elements.js'
import App from './app.jsx'
import Watcher from './watcher.jsx'
import { report } from './m3e.js'
import { guardDefineOnce } from './m3e.js'

class Boundary extends React.Component {
  constructor(props) { super(props); this.state = { error: null } }
  static getDerivedStateFromError(error) { return { error: error } }
  componentDidCatch(error) { report('面板崩了：' + String(error && error.message), String(error && error.stack)) }
  render() {
    if (this.state.error) {
      return React.createElement('div', { style: { padding: 24, color: 'var(--md-sys-color-error)' } },
        React.createElement('b', null, '面板渲染失败'),
        React.createElement('pre', { style: { whiteSpace: 'pre-wrap', fontSize: 12 } }, String(this.state.error && this.state.error.message)),
      )
    }
    return this.props.children
  }
}

function View() { return React.createElement(Boundary, null, React.createElement(App, null)) }
function Watch() { return React.createElement(Boundary, null, React.createElement(Watcher, null)) }

export const inject = ['slots']
export const name = 'timewarp-client'

export function apply(ctx) {
  try { guardDefineOnce() } catch (e) {}
  if (typeof window !== 'undefined' && window.DSH_DISABLE_TIMEWARP) return
  const slots = ctx.get('slots') || ctx.slots
  if (!slots) return

  // 入口：会话视图顶部那一排标签（对话 / 轨迹 / …），不是输入框里的 chip。
  slots.inject('conversation.view', function () {
    slots.register({
      name: 'conversation.view',
      id: 'dsh-timewarp/view',
      order: 40,
      label: '回溯',
    }, View)
  })

  // 常驻但不画界面：轮询状态 + 关窗口时拦一次并询问是否备份。
  try {
    slots.inject('shell.overlay', function () {
      slots.register({ name: 'shell.overlay', id: 'dsh-timewarp/watch', order: 90 }, Watch)
    })
  } catch (e) {
    report('挂 shell.overlay 失败（忽略）：' + String(e && e.message))
  }
}