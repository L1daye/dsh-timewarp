import React from 'react'
import CSS from './styles.css'
import { call, getState, refresh, subscribe } from './store.js'
import { createT, countText, phaseText, translateError, LOCALES } from './i18n.js'

// 构建时由 esbuild define 注入（package.json 的 version），源码预览时退回 dev。
const APP_VERSION = typeof __TW_VERSION__ === 'string' ? __TW_VERSION__ : 'dev'

// 样式只在第一次加载时注入一次：面板会被反复挂载，重复 <style> 会拖慢渲染。
if (typeof document !== 'undefined' && !document.getElementById('tw-styles')) {
  const style = document.createElement('style')
  style.id = 'tw-styles'
  style.textContent = CSS
  document.head.appendChild(style)
}

const NAV = [
  { id: 'overview', icon: 'disk' },
  { id: 'snapshots', icon: 'layers' },
  { id: 'restore', icon: 'restore' },
  { id: 'calendar', icon: 'calendar' },
  { id: 'settings', icon: 'settings' },
]

const KIND = { hourly: 'kind.hourly', manual: 'kind.manual', exit: 'kind.exit', 'pre-restore': 'kind.preRestore', daily: 'kind.daily' }

const I18nContext = React.createContext('zh')

function useT() {
  const locale = React.useContext(I18nContext)
  return React.useMemo(function () { return createT(locale) }, [locale])
}

function kindLabel(t, kind) {
  return KIND[kind] ? t(KIND[kind]) : kind
}

// ---------------------------------------------------------------- 工具

const pad = function (n) { return String(n).padStart(2, '0') }

function fmtBytes(n) {
  const v = Number(n) || 0
  if (v < 1024) return v + ' B'
  if (v < 1048576) return (v / 1024).toFixed(1) + ' KB'
  if (v < 1073741824) return (v / 1048576).toFixed(1) + ' MB'
  return (v / 1073741824).toFixed(2) + ' GB'
}

function fmtTime(iso) {
  if (!iso) return '—'
  const d = new Date(iso)
  if (isNaN(d.getTime())) return '—'
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes())
}

function fmtAgo(iso, t) {
  if (!iso) return t('common.never')
  const ms = Date.now() - new Date(iso).getTime()
  if (!isFinite(ms) || ms < 0) return t('common.justNow')
  const m = Math.floor(ms / 60000)
  if (m < 1) return t('common.justNow')
  if (m < 60) return t('common.minutesAgo', { n: m })
  const h = Math.floor(m / 60)
  if (h < 24) return t('common.hoursAgo', { n: h })
  return t('common.daysAgo', { n: Math.floor(h / 24) })
}

function fmtDur(ms, t) {
  if (!ms) return '—'
  if (ms < 1000) return ms + ' ms'
  if (ms < 60000) return (ms / 1000).toFixed(1) + ' s'
  return t('common.durMinSec', { m: Math.floor(ms / 60000), s: Math.round((ms % 60000) / 1000) })
}

function fmtFiles(t, n) {
  return countText(t, n, 'common.filesOne', 'common.filesMany')
}

function fmtObjects(t, n) {
  return countText(t, n, 'common.objectsOne', 'common.objectsMany')
}

function snapMeta(t, sn) {
  return t('snap.meta', {
    files: fmtFiles(t, sn.totals ? sn.totals.files : 0),
    bytes: fmtBytes(sn.totals && sn.totals.bytes),
    dur: fmtDur(sn.durationMs, t),
  })
}

function scanLabel(t, v) {
  if (!v) return ''
  if (typeof v === 'string') return t(v)
  return t('ws.meta', { files: fmtFiles(t, v.count), bytes: fmtBytes(v.bytes) })
}

function dayOf(iso) {
  const d = new Date(iso)
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
}

function useListener(ref, type, handler) {
  const box = React.useRef(handler)
  box.current = handler
  React.useEffect(function () {
    const el = ref.current
    if (!el) return undefined
    const fn = function (e) { if (box.current) box.current(e) }
    el.addEventListener(type, fn)
    return function () { el.removeEventListener(type, fn) }
  }, [type])
}

function useProp(ref, name, value) {
  React.useEffect(function () {
    const el = ref.current
    if (!el) return
    try { el[name] = value } catch (e) { /* 属性还不存在就算了 */ }
  }, [name, value])
}

// ---------------------------------------------------------------- 图标

const ICONS = {
  disk: ['M4 6h16v12H4z', 'M8 6v5h8V6'],
  layers: ['M12 3l9 5-9 5-9-5z', 'M3 13l9 5 9-5'],
  restore: ['M3 12a9 9 0 1 0 9-9', 'M3 3v6h6'],
  calendar: ['M4 6h16v14H4z', 'M8 3v4', 'M16 3v4', 'M4 11h16'],
  settings: ['M19.14 12.94a7.6 7.6 0 0 0 0-1.88l2-1.56-2-3.46-2.4.96a7.6 7.6 0 0 0-1.62-.94L14.7 3.6h-4l-.42 2.46c-.58.24-1.12.55-1.62.94l-2.4-.96-2 3.46 2 1.56a7.6 7.6 0 0 0 0 1.88l-2 1.56 2 3.46 2.4-.96c.5.39 1.04.7 1.62.94l.42 2.46h4l.42-2.46a7.6 7.6 0 0 0 1.62-.94l2.4.96 2-3.46-2-1.56z', 'M12 15.2a3.2 3.2 0 1 1 0-6.4 3.2 3.2 0 0 1 0 6.4z'],
  trash: ['M4 7h16', 'M9 7V4h6v3', 'M6 7l1 14h10l1-14'],
  info: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 11v6', 'M12 8h.01'],
  pin: ['M12 3l2.4 5.4 5.9.7-4.4 4 1.2 5.9-5.1-2.9-5.1 2.9L7.1 13 2.7 9.1l5.9-.7z'],
  close: ['M6 6l12 12', 'M18 6L6 18'],
  refresh: ['M20 12a8 8 0 1 1-2.3-5.6', 'M20 4v5h-5'],
  warn: ['M12 4l9 16H3z', 'M12 10v4', 'M12 17h.01'],
  check: ['M4 12l5 5L20 6'],
  bolt: ['M13 2L4 14h6l-1 8 9-12h-6z'],
  clock: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 8v4l3 2'],
  folder: ['M3 7h6l2 3h10v10H3z'],
  history: ['M3.2 3.2h17.6v17.6H3.2z', 'M12 7a5 5 0 1 1-5 5', 'M9.8 8.6L12 6.4l2.2 2.2', 'M10.6 13.4h2.8v-2.8h-2.8z'],
  snapshot: ['M4 6.5h16v11H4z', 'M8 6.5V4.5h8v2', 'M12 10v4', 'M10 12h4'],
  chevron: ['M9 6l6 6-6 6'],
  shield: ['M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z'],
  palette: ['M12 21a9 9 0 1 1 9-9c0 2.2-1.8 3.4-3.8 3.4H15a2 2 0 0 0-1.5 3.3c.6.7.3 2.3-1.5 2.3z', 'M8 9h.01', 'M12 7h.01', 'M16 9h.01'],
}

function Icon(props) {
  const name = props.name || 'info'
  const size = props.size || 20
  const d = ICONS[name] || ICONS.info
  const kids = []
  for (let i = 0; i < d.length; i++) kids.push(React.createElement('path', { key: i, d: d[i] }))
  return React.createElement('svg', {
    width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
    stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round',
    'aria-hidden': 'true',
  }, kids)
}

// ---------------------------------------------------------------- 小部件

function XSwitch(props) {
  const ref = React.useRef(null)
  useProp(ref, 'checked', !!props.checked)
  useProp(ref, 'disabled', !!props.disabled)
  useListener(ref, 'change', function () { if (props.onChange) props.onChange(!props.checked) })
  return React.createElement('m3e-switch', { ref: ref })
}

function XCheckbox(props) {
  const ref = React.useRef(null)
  useProp(ref, 'checked', !!props.checked)
  useListener(ref, 'change', function () { if (props.onChange) props.onChange(!props.checked) })
  return React.createElement('m3e-checkbox', { ref: ref })
}

function XProgress(props) {
  const ref = React.useRef(null)
  useProp(ref, 'value', Number(props.value) || 0)
  useProp(ref, 'max', Number(props.max) || 100)
  useProp(ref, 'indeterminate', !!props.indeterminate)
  return React.createElement('m3e-circular-progress-indicator', {
    ref: ref,
    style: props.style,
    variant: props.variant || 'flat',
  })
}

function XSegmented(props) {
  return React.createElement('m3e-segmented-button', { ref: props.innerRef }, props.children)
}

function XSegment(props) {
  const ref = React.useRef(null)
  useProp(ref, 'checked', !!props.checked)
  useProp(ref, 'disabled', !!props.disabled)
  return React.createElement('m3e-button-segment', { ref: ref, onClick: props.onClick }, props.children)
}

function XDialog(props) {
  const ref = React.useRef(null)
  useProp(ref, 'open', !!props.open)
  useListener(ref, 'closed', function () { if (props.onClose) props.onClose() })
  const head = React.createElement('span', { slot: 'header', key: 'h' }, props.title || '')
  const body = React.createElement('div', { className: 'tw-dialog-body', key: 'b' }, props.children)
  const actions = React.createElement('div', { slot: 'actions', end: '', key: 'a', className: 'tw-row' }, props.actions)
  return React.createElement('m3e-dialog', { ref: ref, id: props.id, dismissible: '' }, [head, body, actions])
}

function XSheet(props) {
  const ref = React.useRef(null)
  useProp(ref, 'open', !!props.open)
  useListener(ref, 'closed', function () { if (props.onClose) props.onClose() })
  const head = React.createElement('span', { slot: 'header', key: 'h' }, props.title || '')
  const body = React.createElement('div', { className: 'tw-sheet-body', key: 'b' }, props.children)
  return React.createElement('m3e-bottom-sheet', {
    ref: ref, id: props.id, modal: '', handle: '',
    detents: ['60%', '90%'], 'hideable': '',
  }, [head, body])
}

function XSnackbar(props) {
  const ref = React.useRef(null)
  useProp(ref, 'open', !!props.open)
  useListener(ref, 'closed', function () { if (props.onClose) props.onClose() })
  return React.createElement('m3e-snackbar', {
    ref: ref, dismissible: '', duration: props.duration || 4200,
    action: props.action || '',
  }, props.message || '')
}

function XCalendar(props) {
  const ref = React.useRef(null)
  useProp(ref, 'date', props.date)
  // specialDates 是函数属性，须后置设置
  React.useEffect(function () {
    const el = ref.current
    if (el) { try { el.specialDates = props.specialDates || null } catch (e) {} }
  }, [props.specialDates])
  useListener(ref, 'change', function () { if (props.onChange) props.onChange(ref.current && ref.current.date) })
  return React.createElement('m3e-calendar', { ref: ref, style: { width: '100%' } })
}

function XMonthView(props) {
  const ref = React.useRef(null)
  useProp(ref, 'active', true)
  useProp(ref, 'date', props.date)
  return React.createElement('m3e-month-view', { ref: ref, style: { width: '100%' } })
}

function XStepper(props) {
  const ref = React.useRef(null)
  React.useImperativeHandle(props.innerRef, function () { return ref.current })
  return React.createElement('m3e-stepper', { ref: ref, 'label-position': 'end' }, props.children)
}

// ---------------------------------------------------------------- 页面：概览

function Overview(props) {
  const t = useT()
  const d = props.data
  const s = d.settings
  const snaps = d.snapshots || []
  const last = snaps[0]
  const usedPct = d.usage.quota ? Math.min(100, (d.usage.bytes / d.usage.quota) * 100) : 0
  const nextIn = last ? Math.max(0, new Date(last.createdAt).getTime() + s.intervalMinutes * 60000 - Date.now()) : 0

  return React.createElement('div', { className: 'tw-col', style: { gap: 16 } },
    (d.crashSuspected && last) ? React.createElement('div', { className: 'tw-banner tw-enter' },
      React.createElement(Icon, { name: 'warn' }),
      React.createElement('div', { className: 'tw-grow' },
        React.createElement('b', null, t('overview.crashTitle')),
        React.createElement('div', { className: 'tw-small tw-muted' }, t('overview.crashBody', { time: fmtTime(d.state.lastSnapshotAt) })),
      ),
      React.createElement('m3e-button', { variant: 'filled', onClick: props.onRestoreLast }, t('overview.restoreThis')),
    ) : null,

    (last ? React.createElement('div', { className: 'tw-hero tw-enter' },
      React.createElement('div', { className: 'tw-orb' },
        React.createElement(XProgress, {
          value: usedPct, max: 100, variant: 'wavy',
          style: {
            '--m3e-circular-flat-progress-indicator-diameter': '148px',
            '--m3e-circular-wavy-progress-indicator-diameter': '148px',
            '--m3e-circular-progress-indicator-thickness': '9px',
            '--m3e-circular-wavy-progress-indicator-amplitude': '4px',
            '--m3e-progress-indicator-color': 'var(--md-sys-color-primary)',
            '--m3e-progress-indicator-track-color': 'color-mix(in oklab, var(--md-sys-color-primary) 12%, transparent)',
          },
        }),
        React.createElement('div', { className: 'tw-orb-label' },
          React.createElement('div', { className: 'tw-num' }, fmtBytes(d.usage.bytes)),
          React.createElement('div', { className: 'tw-unit' }, t('overview.quota', { n: s.quotaGB })),
        ),
      ),
      React.createElement('div', { className: 'tw-hero-text' },
        React.createElement('h2', null, last ? t('overview.latest', { ago: fmtAgo(last.createdAt, t) }) : t('overview.noSnapshot')),
        React.createElement('p', null, last
          ? t('overview.latestMeta', { time: fmtTime(last.createdAt), kind: kindLabel(t, last.kind), files: fmtFiles(t, last.totals ? last.totals.files : 0), bytes: fmtBytes(last.totals && last.totals.bytes) })
          : t('overview.confirmOnce')),
        React.createElement('div', { className: 'tw-bar' },
          React.createElement('m3e-linear-progress-indicator', {
            value: usedPct, max: 100, variant: 'flat',
            style: {
              '--m3e-linear-progress-indicator-thickness': '10px',
              '--m3e-progress-indicator-color': 'var(--md-sys-color-primary)',
              '--m3e-progress-indicator-track-color': 'color-mix(in oklab, var(--md-sys-color-primary) 22%, transparent)',
            },
          }),
          React.createElement('div', { className: 'tw-row tw-bar-legend' },
            React.createElement('span', { className: 'tw-small tw-muted' }, t('overview.objectUsage')),
            React.createElement('span', { className: 'tw-small' }, usedPct.toFixed(1) + '% · ' + fmtBytes(d.usage.bytes)),
          ),
        ),
        React.createElement('div', { className: 'tw-row' },
          React.createElement('m3e-chip', { variant: 'outlined' }, t('overview.objectChip', { n: d.usage.files.toLocaleString() })),
          React.createElement('m3e-chip', { variant: 'outlined' }, t('overview.free', { bytes: fmtBytes(d.usage.free) })),
          last ? React.createElement('m3e-chip', { variant: 'outlined' }, nextIn ? t('overview.next', { n: Math.round(nextIn / 60000) }) : t('overview.due')) : null,
          React.createElement('m3e-chip', { variant: 'outlined' }, t('overview.retention', { n: s.keepRecent })),
          React.createElement('m3e-chip', { variant: 'outlined' }, t('overview.manualPermanent')),
        ),
        React.createElement('div', { className: 'tw-row', style: { marginTop: 4 } },
          React.createElement('m3e-button', { variant: 'filled', onClick: props.onSnapshot }, t('overview.snapshotNow')),
          React.createElement('m3e-button', { variant: 'tonal', onClick: function () { props.go('restore') } }, t('overview.goRestore')),
          React.createElement('m3e-button', { variant: 'text', onClick: function () { props.go('settings') } }, t('overview.settings')),
        ),
      ),
    )
    : React.createElement('div', { className: 'tw-cta-empty tw-enter' },
        React.createElement('div', { className: 'tw-orb' },
          React.createElement(Icon, { name: 'layers', size: 44 }),
        ),
        React.createElement('div', { className: 'tw-col', style: { gap: 8, alignItems: 'center' } },
          React.createElement('h2', null, t('overview.noSnapshot')),
          React.createElement('p', null, t('overview.emptyBody')),
        ),
        React.createElement('m3e-button', { variant: 'filled', onClick: props.onSnapshot }, t('overview.snapshotNow')),
      )
    ),

    React.createElement('div', { className: 'tw-grid tw-enter' },
      card(t('overview.lastSnapshot'), last ? fmtAgo(last.createdAt, t) : '—', last ? fmtTime(last.createdAt) : t('overview.dashTip')),
      card(t('overview.snapshotCount'), String(snaps.length), t('overview.keepCount', { n: snaps.filter(function (x) { return x.keep }).length })),
      card(t('overview.autoCadence'), t('settings.minutes', { n: s.intervalMinutes }), s.enabled ? (s.firstRunConfirmed ? t('overview.running') : t('overview.waitingFirst')) : t('overview.paused')),
      card(t('overview.workspaces'), s.includeWorkspaces ? t('overview.workspacesCount', { n: (s.workspaces || []).length }) : t('overview.noWorkspaces'), s.includeWorkspaces ? t('overview.workspacesSub') : t('overview.homeOnly')),
    ),

    React.createElement('div', { className: 'tw-enter' }, React.createElement(WorkspacesCard, { data: d, onSettings: props.onSettings })),

    React.createElement('div', { className: 'tw-sec tw-enter' },
      React.createElement('h3', null, t('overview.recent')),
      React.createElement('div', { className: 'tw-sec-line' }),
      React.createElement('m3e-button', { variant: 'text', onClick: function () { props.go('snapshots') } }, t('overview.all')),
    ),
    snaps.length ? React.createElement('div', { className: 'tw-enter' },
      React.createElement('m3e-list', null, snaps.slice(0, 4).map(function (sn) {
        return React.createElement(SnapRow, { key: sn.id, snap: sn, compact: true, onPin: props.onPin, onDetail: props.onDetail })
      }))
    ) : React.createElement('div', { className: 'tw-empty tw-enter' },
      React.createElement('div', { className: 'tw-shape-deco' }, React.createElement('m3e-shape', { name: 'puffy-diamond' })),
      React.createElement('div', null, t('overview.noAny')),
      React.createElement('div', { className: 'tw-small' }, t('overview.firstScan')),
    ),
  )
}

function card(k, v, sub) {
  return React.createElement('m3e-card', { variant: 'filled', key: k },
    React.createElement('div', { slot: 'content', className: 'tw-col', style: { padding: '14px 16px', gap: 6 } },
      React.createElement('div', { className: 'tw-k' }, k),
      React.createElement('div', { className: 'tw-v' }, v),
      React.createElement('div', { className: 'tw-small tw-muted' }, sub || ''),
    ),
  )
}

function SnapRow(props) {
  const t = useT()
  const sn = props.snap
  const [openPanel, setOpenPanel] = React.useState(false)
  const [detail, setDetail] = React.useState(null)

  const showDetail = function () {
    const next = !openPanel
    setOpenPanel(next)
    if (next && !detail) {
      call('detail?id=' + encodeURIComponent(sn.id)).then(function (j) { setDetail(j.detail) }).catch(function () { setDetail(null) })
    }
  }

  const chips = [
    React.createElement('m3e-chip', { key: 'k', variant: 'outlined' }, kindLabel(t, sn.kind)),
    sn.keep ? React.createElement('m3e-chip', { key: 'r', variant: 'outlined' }, t('snap.keep')) : React.createElement('m3e-chip', { key: 'r', variant: 'outlined' }, t('snap.cleanup')),
  ]
  if (sn.pinned) chips.push(React.createElement('m3e-chip', { key: 'p', variant: 'outlined' }, t('snap.pinned')))

  return React.createElement(React.Fragment, null,
    React.createElement('m3e-list-item', { key: sn.id },
    React.createElement('div', { slot: 'leading', style: { display: 'flex' } },
      React.createElement(XCheckbox, { checked: !!sn.pinned, onChange: function () { props.onPin(sn) } }),
    ),
    React.createElement('div', { className: 'tw-row' },
      React.createElement('b', null, fmtTime(sn.createdAt)),
      React.createElement('span', { className: 'tw-mono-line' }, sn.id),
    ),
    React.createElement('div', { slot: 'supporting-text', className: 'tw-row', style: { marginTop: 4 } },
      React.createElement('span', { className: 'tw-small tw-muted' }, snapMeta(t, sn)),
      chips,
    ),
    React.createElement('div', { slot: 'trailing', className: 'tw-row', style: { position: 'relative' } },
      React.createElement('m3e-icon-button', { onClick: showDetail, 'aria-label': t('snap.detail') }, React.createElement(Icon, { name: 'info' })),
      props.onDelete ? React.createElement('m3e-icon-button', { onClick: function () { props.onDelete(sn) }, 'aria-label': t('snap.delete') }, React.createElement(Icon, { name: 'trash' })) : null,
    ),
    ),

    React.createElement(XDialog, {
      open: openPanel,
      title: t('snap.detail'),
      onClose: function () { setOpenPanel(false) },
      actions: [
        React.createElement('m3e-button', { key: 'c', variant: 'text', dialogAction: '', onClick: function () { setOpenPanel(false) } }, t('snap.close')),
      ],
    },
      React.createElement('div', { className: 'tw-col', style: { gap: 10 } },
        React.createElement('div', { className: 'tw-row', style: { justifyContent: 'space-between' } },
          React.createElement('b', null, fmtTime(sn.createdAt)),
          React.createElement('span', { className: 'tw-pill' }, kindLabel(t, sn.kind)),
        ),
        React.createElement('div', { className: 'tw-mono-line' }, sn.id),
        detail && detail.store ? React.createElement('div', { className: 'tw-col', style: { gap: 4 } },
          React.createElement('div', { className: 'tw-small tw-muted' }, t('snap.location')),
          React.createElement('div', { className: 'tw-mono-line' }, detail.store),
        ) : null,
        React.createElement('div', { className: 'tw-small tw-muted' }, snapMeta(t, sn)),
        detail ? React.createElement('div', { className: 'tw-col', style: { gap: 8, marginTop: 4 } },
          (detail.rootsDetail || []).map(function (r) {
            return React.createElement('div', { key: r.id, className: 'tw-col' },
              React.createElement('div', { className: 'tw-row', style: { justifyContent: 'space-between' } },
                React.createElement('b', { className: 'tw-small' }, r.label),
                React.createElement('span', { className: 'tw-small tw-muted' }, fmtBytes(r.bytes)),
              ),
              (r.top || []).slice(0, 5).map(function (item) {
                return React.createElement('div', { key: item.name, className: 'tw-mono-line', style: { display: 'flex', justifyContent: 'space-between', gap: 10 } },
                  React.createElement('span', null, item.name),
                  React.createElement('span', null, fmtBytes(item.bytes)),
                )
              }),
            )
          }),
        ) : React.createElement('div', { className: 'tw-small tw-muted' }, t('snap.loading')),
      ),
    ),
  )
}

function WorkspacesCard(props) {
  const t = useT()
  const d = props.data
  const s = d.settings
  const ws = s.workspaces || []
  const detected = d.detectedWorkspaces || []
  const [scan, setScan] = React.useState(function () {
    const seed = {}
    SIZE_CACHE.forEach(function (v, k) { seed[k] = v })
    return seed
  })

  const toggle = function (w, on) {
    const list = ws.slice()
    const i = list.findIndex(function (x) { return x.path === w.path })
    if (on && i < 0) list.push({ id: w.id, label: w.label, path: w.path })
    if (!on && i >= 0) list.splice(i, 1)
    props.onSettings({ workspaces: list })
  }

  const scanOne = async function (path) {
    setScan(function (prev) { const n = Object.assign({}, prev); n[path] = 'ws.scanning'; return n })
    try {
      const j = await call('scan', { path: path })
      const value = { count: j.count, bytes: j.bytes }
      SIZE_CACHE.set(path, value)
      setScan(function (prev) { const n = Object.assign({}, prev); n[path] = value; return n })
    } catch (e) {
      setScan(function (prev) { const n = Object.assign({}, prev); n[path] = 'ws.scanFail'; return n })
    }
  }

  return React.createElement('m3e-card', { variant: 'filled' },
    React.createElement('div', { slot: 'content', className: 'tw-col', style: { padding: '14px 16px', gap: 8 } },
      React.createElement('div', { className: 'tw-row' },
        React.createElement('b', null, t('ws.title')),
        React.createElement('span', { className: 'tw-grow tw-muted' }, s.includeWorkspaces ? t('ws.hintOn') : t('ws.hintOff')),
      ),
      detected.length
        ? React.createElement('m3e-list', null, detected.map(function (w) {
          const on = ws.some(function (x) { return x.path === w.path })
          return React.createElement('m3e-list-item', { key: w.path },
            React.createElement('div', { slot: 'leading', style: { display: 'flex' } },
              React.createElement(XCheckbox, { checked: on, onChange: function (v) { toggle(w, v) } })),
            React.createElement('b', null, w.label),
            React.createElement('div', { slot: 'supporting-text', className: 'tw-mono-line' },
              w.path + (scan[w.path] ? ' · ' + scanLabel(t, scan[w.path]) : '')),
            React.createElement('div', { slot: 'trailing' },
              React.createElement('m3e-icon-button', { onClick: function () { scanOne(w.path) }, 'aria-label': t('ws.measure') },
                React.createElement(Icon, { name: 'folder' })),
            ),
          )
        }))
        : React.createElement('div', { className: 'tw-muted' }, t('ws.none')),
    ),
  )
}

// ---------------------------------------------------------------- 页面：快照

function Snapshots(props) {
  const t = useT()
  const d = props.data
  const [tab, setTab] = React.useState(0)
  const filters = [t('snapshots.all'), t('snapshots.auto'), t('snapshots.exit'), t('snapshots.manual')]
  const snaps = (d.snapshots || []).filter(function (s) {
    if (tab === 0) return true
    if (tab === 1) return s.kind === 'hourly' || s.kind === 'pre-restore'
    if (tab === 2) return s.kind === 'exit'
    return s.kind === 'manual'
  })

  return React.createElement('div', { className: 'tw-col tw-fill', style: { gap: 14 } },
    React.createElement('m3e-toolbar', { elevated: '' },
      React.createElement('div', { className: 'tw-row', style: { padding: '8px 12px', width: '100%', justifyContent: 'space-between' } },
        React.createElement('m3e-tabs', { onSelectionChange: null },
          filters.map(function (f, i) {
            return React.createElement('m3e-tab', {
              key: f, selected: i === tab ? '' : undefined,
              onClick: function () { setTab(i) },
            }, f)
          }),
        ),
        React.createElement('div', { className: 'tw-row' },
          React.createElement('m3e-icon-button', { onClick: props.refresh }, React.createElement(Icon, { name: 'refresh' })),
          React.createElement('m3e-button', { variant: 'tonal', onClick: props.snapNow }, t('overview.snapshotNow')),
        ),
      ),
    ),
    React.createElement('div', { className: 'tw-row' },
      React.createElement('span', { className: 'tw-small tw-muted' }, t('snapshots.total', { n: snaps.length })),
    ),
    snaps.length
      ? React.createElement('m3e-list', { className: 'tw-fill' }, snaps.map(function (sn) {
        return React.createElement(SnapRow, { key: sn.id, snap: sn, onPin: props.onPin, onDelete: props.onDelete })
      }))
      : React.createElement('div', { className: 'tw-empty' }, React.createElement(Icon, { name: 'layers', size: 28 }), React.createElement('div', null, t('snapshots.empty'))),
  )
}

// ---------------------------------------------------------------- 页面：回溯

function RestorePage(props) {
  const t = useT()
  const d = props.data
  const stepperRef = React.useRef(null)
  const [pick, setPick] = React.useState(null)
  const [dry, setDry] = React.useState(null)
  const [result, setResult] = React.useState(null)
  const [busy, setBusy] = React.useState(false)
  const [delExtras, setDelExtras] = React.useState(!!d.settings.deleteExtrasOnRestore)
  const [step, setStep] = React.useState(0)
  const [prog, setProg] = React.useState(0)
  const [confirmOpen, setConfirmOpen] = React.useState(false)

  // 执行中的进度条：没有精确的字节进度，用渐近式动画逼近（越接近 100 越慢），
  // 给用户「在动」的反馈；真实完成由 runRestore 的 finally 收尾到 100。
  React.useEffect(function () {
    if (!busy) return
    setProg(8)
    const id = setInterval(function () {
      setProg(function (v) { return v >= 92 ? v : v + Math.max(1, Math.round((92 - v) * 0.12)) })
    }, 220)
    return function () { clearInterval(id) }
  }, [busy])

  const goto = function (n) {
    setStep(n)
    const el = stepperRef.current
    if (el && typeof el.moveTo === 'function') el.moveTo(n)
  }

  const runDry = async function () {
    if (!pick) return
    setBusy(true)
    try {
      const j = await call('restore', { id: pick.id, dryRun: true })
      setDry(j.result)
      goto(1)
    } catch (e) { props.toast(t('restore.dryFailed', { msg: translateError(t, e.message) })) } finally { setBusy(false) }
  }

  const runRestore = async function () {
    if (!pick) return
    setBusy(true)
    try {
      const j = await call('restore', { id: pick.id, deleteExtras: delExtras })
      setResult(j.result)
      goto(2)
      props.toast(t('restore.done', { written: j.result.written, failed: j.result.failed.length ? t('restore.failedPill', { n: j.result.failed.length }) : '' }))
      props.refresh()
    } catch (e) { props.toast(t('restore.failed', { msg: translateError(t, e.message) })) } finally { setProg(100); setTimeout(function () { setBusy(false) }, 260) }
  }

  return React.createElement('div', { className: 'tw-col', style: { gap: 16 } },
    React.createElement('div', { className: 'tw-sec' },
      React.createElement('h3', null, t('restore.title')),
      React.createElement('div', { className: 'tw-sec-line' }),
      React.createElement('m3e-button', { variant: 'text' },
        React.createElement('m3e-bottom-sheet-trigger', { for: 'tw-adv' }, t('restore.advanced')),
      ),
    ),
    busy ? React.createElement('div', { className: 'tw-exec tw-exec-bar' },
      React.createElement('div', { className: 'tw-exec-ring' },
        React.createElement(XProgress, {
          value: prog, max: 100, variant: 'wavy',
          style: {
            '--m3e-circular-flat-progress-indicator-diameter': '88px',
            '--m3e-circular-wavy-progress-indicator-diameter': '88px',
            '--m3e-circular-progress-indicator-thickness': '5px',
            '--m3e-circular-wavy-progress-indicator-amplitude': '3px',
            // 波长调大 = 花瓣更少更疏（默认约 10px，给到 20px）
            '--m3e-circular-wavy-progress-indicator-wavelength': '20px',
            '--m3e-progress-indicator-color': 'var(--md-sys-color-primary)',
            '--m3e-progress-indicator-track-color': 'color-mix(in oklab, var(--md-sys-color-primary) 16%, transparent)',
          },
        }),
        React.createElement('div', { className: 'tw-exec-num' }, prog + '%'),
      ),
      React.createElement('div', { className: 'tw-exec-stack' },
        React.createElement('b', { className: 'tw-exec-title' }, t('restore.writing')),
        React.createElement('span', { className: 'tw-small tw-muted' }, pick ? t('restore.snapshot', { id: pick.id }) : ''),
        React.createElement('div', { className: 'tw-exec-track' },
          React.createElement('i', { style: { width: prog + '%' } }),
        ),
      ),
    ) : null,
    React.createElement('m3e-stepper', { ref: stepperRef, 'label-position': 'end' },
      React.createElement('m3e-step', { for: 'tw-step-1' }, t('restore.stepPick')),
      React.createElement('m3e-step', { for: 'tw-step-2' }, t('restore.stepDry')),
      React.createElement('m3e-step', { for: 'tw-step-3' }, t('restore.stepRun')),

      React.createElement('m3e-step-panel', { id: 'tw-step-1' },
        React.createElement('div', { className: 'tw-pick' },
          (d.snapshots || []).map(function (sn) {
            return React.createElement('div', {
              key: sn.id, className: 'tw-pick-item', 'data-on': pick && pick.id === sn.id ? '1' : '0',
              onClick: function () { setPick(sn); setDry(null); setResult(null) },
            },
              React.createElement(Icon, { name: 'history' }),
              React.createElement('div', { className: 'tw-grow' },
                React.createElement('div', { className: 'tw-row' },
                  React.createElement('b', null, fmtTime(sn.createdAt)),
                  React.createElement('span', { className: 'tw-pill' }, kindLabel(t, sn.kind)),
                ),
                React.createElement('div', { className: 'tw-small tw-muted' }, snapMeta(t, sn) + ' · ' + sn.id),
              ),
              pick && pick.id === sn.id ? React.createElement(Icon, { name: 'check' }) : null,
            )
          }),
        ),
        React.createElement('div', { slot: 'actions', className: 'tw-row', style: { justifyContent: 'flex-end', marginTop: 12 } },
          React.createElement('m3e-button', { variant: 'text', onClick: function () { props.go('snapshots') } }, t('restore.manage')),
          React.createElement('m3e-button', { variant: 'filled', disabled: pick ? undefined : '', onClick: runDry }, busy ? t('restore.dryRunning') : t('restore.precheck')),
        ),
      ),

      React.createElement('m3e-step-panel', { id: 'tw-step-2' },
        dry ? React.createElement('div', { className: 'tw-col', style: { gap: 10 } },
          React.createElement('div', { className: 'tw-grid' },
            card(t('restore.willWrite'), dry.written.toLocaleString(), t('restore.willWriteSub')),
            card(t('restore.identical'), dry.identical.toLocaleString(), t('restore.identicalSub')),
            card(t('restore.willDelete'), delExtras ? t('restore.deleteOn') : t('restore.deleteOff'), t('restore.deleteSub')),
          ),
          React.createElement('div', { className: 'tw-small tw-muted' }, t('restore.preRestoreNote')),
        ) : React.createElement('div', { className: 'tw-small tw-muted' }, t('restore.pickFirst')),
        React.createElement('div', { slot: 'actions', className: 'tw-row', style: { justifyContent: 'flex-end', marginTop: 12 } },
          React.createElement('m3e-button', { variant: 'text', onClick: function () { goto(0) } }, t('restore.prev')),
          React.createElement('m3e-button', { variant: 'filled', disabled: pick ? undefined : '', onClick: function () { setConfirmOpen(true) } }, busy ? t('restore.restoring') : t('restore.start')),
        ),
      ),

      React.createElement('m3e-step-panel', { id: 'tw-step-3' },
        busy ? React.createElement('div', { className: 'tw-exec' },
          React.createElement('div', { className: 'tw-exec-ring' },
            React.createElement(XProgress, {
              value: prog, max: 100, variant: 'wavy',
              style: {
                '--m3e-circular-flat-progress-indicator-diameter': '120px',
                '--m3e-circular-wavy-progress-indicator-diameter': '120px',
                '--m3e-circular-progress-indicator-thickness': '6px',
                '--m3e-circular-wavy-progress-indicator-amplitude': '4px',
                '--m3e-progress-indicator-color': 'var(--md-sys-color-primary)',
                '--m3e-progress-indicator-track-color': 'color-mix(in oklab, var(--md-sys-color-primary) 16%, transparent)',
              },
            }),
            React.createElement('div', { className: 'tw-exec-num' }, prog + '%'),
          ),
          React.createElement('div', { className: 'tw-small tw-muted' }, t('restore.writingShort')),
        ) : null,
        result ? React.createElement('div', { className: 'tw-col', style: { gap: 10 } },
          React.createElement('div', { className: 'tw-row' },
            React.createElement('span', { className: 'tw-pill' }, t('restore.written', { n: result.written })),
            React.createElement('span', { className: 'tw-pill is-muted' }, t('restore.identicalPill', { n: result.identical })),
            result.failed.length ? React.createElement('span', { className: 'tw-pill is-warn' }, t('restore.failedPill', { n: result.failed.length })) : null,
            React.createElement('span', { className: 'tw-pill is-muted' }, fmtDur(new Date(result.finishedAt) - new Date(result.startedAt), t)),
          ),
          result.failed.length
            ? React.createElement('div', { className: 'tw-col', style: { gap: 4 } },
              React.createElement('b', { className: 'tw-small tw-drop' }, t('restore.failedTitle')),
              result.failed.slice(0, 8).map(function (f, i) {
                return React.createElement('div', { key: i, className: 'tw-mono-line' }, f.path + ' · ' + f.error)
              }),
            )
            : React.createElement('div', { className: 'tw-small tw-muted' }, t('restore.allDone')),
        ) : null,
        React.createElement('div', { slot: 'actions', className: 'tw-row', style: { justifyContent: 'flex-end', marginTop: 12 } },
          React.createElement('m3e-button', { variant: 'text', onClick: function () { goto(0) } }, t('restore.again')),
        ),
      ),
    ),

    React.createElement(XDialog, {
      open: confirmOpen,
      title: t('restore.confirmTitle'),
      onClose: function () { setConfirmOpen(false) },
      actions: [
        React.createElement('m3e-button', { key: 'c', variant: 'text', dialogAction: '', onClick: function () { setConfirmOpen(false) } }, t('restore.cancel')),
        React.createElement('m3e-button', { key: 'o', variant: 'filled', dialogAction: '', onClick: function () { setConfirmOpen(false); runRestore() } }, t('restore.confirm')),
      ],
    },
      React.createElement('div', { className: 'tw-col', style: { gap: 8 } },
        React.createElement('div', null, t('restore.confirmBody')),
        pick ? React.createElement('div', { className: 'tw-mono-line' }, fmtTime(pick.createdAt) + ' · ' + pick.id) : null,
        delExtras ? React.createElement('div', { className: 'tw-small tw-drop' }, t('restore.deleteExtrasWarning')) : null,
        React.createElement('div', { className: 'tw-small tw-muted' }, t('restore.preRestoreNote2')),
      ),
    ),
  )
}

// ---------------------------------------------------------------- 页面：日历

function CalendarPage(props) {
  const t = useT()
  const d = props.data
  const [date, setDate] = React.useState(new Date())
  const [yearOpen, setYearOpen] = React.useState(false)
  const day = date ? (date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate())) : dayOf(new Date().toISOString())
  const sameDay = (d.snapshots || []).filter(function (s) { return dayOf(s.createdAt) === day })
  const dropped = (d.snapshots || []).filter(function (s) { return !s.keep }).length
  // 有手动存档的日期集合（用于日历特殊标记）
  const manualDays = React.useMemo(function () {
    const set = {}
    ;(d.snapshots || []).forEach(function (s) { if (s.kind === 'manual') set[dayOf(s.createdAt)] = true })
    return set
  }, [d.snapshots])
  const isSpecialDate = React.useCallback(function (dt) {
    if (!dt) return false
    const key = dt.getFullYear() + '-' + pad(dt.getMonth() + 1) + '-' + pad(dt.getDate())
    return !!manualDays[key]
  }, [manualDays])

  return React.createElement('div', { className: 'tw-col', style: { gap: 16 } },
    React.createElement('div', { className: 'tw-cal-grid' },
      React.createElement('m3e-card', { variant: 'filled' },
        React.createElement('div', { slot: 'content', className: 'tw-calwrap' },
          React.createElement(XCalendar, { date: date, onChange: function (v) { if (v) setDate(v) }, specialDates: isSpecialDate }),
        ),
      ),
      React.createElement('div', { className: 'tw-col', style: { gap: 16 } },
        card(t('calendar.fallback'), String(dropped), t('calendar.fallbackSub')),
        React.createElement('m3e-card', { variant: 'filled' },
          React.createElement('div', { slot: 'content', className: 'tw-col', style: { padding: '14px 16px', gap: 8 } },
            React.createElement('div', { className: 'tw-k' }, t('calendar.years')),
            React.createElement('div', { className: 'tw-small tw-muted' }, t('calendar.yearsSub')),
            React.createElement('m3e-button', { variant: 'tonal', onClick: function () { setYearOpen(true) } }, t('calendar.open')),
          ),
        ),
      ),
    ),

    React.createElement('div', { className: 'tw-sec' },
      React.createElement('h3', null, t('calendar.daySnaps', { day: day })),
      React.createElement('div', { className: 'tw-sec-line' }),
    ),
    sameDay.length
      ? React.createElement('m3e-list', null, sameDay.map(function (sn) {
        return React.createElement(SnapRow, { key: sn.id, snap: sn, onPin: props.onPin })
      }))
      : React.createElement('div', { className: 'tw-empty' }, React.createElement(Icon, { name: 'calendar', size: 28 }), React.createElement('div', null, t('calendar.empty'))),

    yearOpen ? React.createElement('m3e-bottom-sheet', {
      open: '', modal: '', handle: '', hideable: '',
      detents: ['60%', '92%'],
      onClosed: '', 
      ref: function (el) { if (el && !el.__bound) { el.__bound = true; el.addEventListener('closed', function () { setYearOpen(false) }) } },
    },
      React.createElement('span', { slot: 'header' }, t('calendar.years')),
      React.createElement('div', { className: 'tw-sheet-body' },
        React.createElement('m3e-multi-year-view', { active: '', date: date }),
      ),
    ) : null,
  )
}

// ---------------------------------------------------------------- 页面：设置

const SIZE_CACHE = new Map()

function SettingsPage(props) {
  const t = useT()
  const d = props.data
  const s = d.settings
  const [scan, setScan] = React.useState(function () {
    const seed = {}
    SIZE_CACHE.forEach(function (v, k) { seed[k] = v })
    return seed
  })

  // 进设置页就把每个工作区的体积量出来（后台串行，结果缓存，别每次重扫）
  React.useEffect(function () {
    let alive = true
    const list = (d.detectedWorkspaces || []).filter(function (w) { return !SIZE_CACHE.has(w.path) })
    const run = async function () {
      for (const w of list) {
        if (!alive) return
        setScan(function (prev) { const n = Object.assign({}, prev); n[w.path] = 'ws.scanningShort'; return n })
        try {
          const j = await call('scan', { path: w.path })
          const value = { count: j.count, bytes: j.bytes }
          SIZE_CACHE.set(w.path, value)
          if (alive) setScan(function (prev) { const n = Object.assign({}, prev); n[w.path] = value; return n })
        } catch (e) {
          if (alive) setScan(function (prev) { const n = Object.assign({}, prev); n[w.path] = 'ws.scanFailed'; return n })
        }
      }
    }
    void run()
    return function () { alive = false }
  }, [t])

  const patch = function (p) { props.onSettings(p) }

  const ws = s.workspaces || []
  const detected = d.detectedWorkspaces || []

  const scanOne = async function (path) {
    setScan(function (prev) { const n = Object.assign({}, prev); n[path] = 'ws.scanningShort'; return n })
    try {
      const j = await call('scan', { path: path })
      setScan(function (prev) { const n = Object.assign({}, prev); n[path] = { count: j.count, bytes: j.bytes }; return n })
    } catch (e) {
      setScan(function (prev) { const n = Object.assign({}, prev); n[path] = 'ws.scanFailed'; return n })
    }
  }

  const toggleWs = function (w, on) {
    const list = ws.slice()
    const i = list.findIndex(function (x) { return x.path === w.path })
    if (on && i < 0) list.push({ id: w.id, label: w.label, path: w.path })
    if (!on && i >= 0) list.splice(i, 1)
    patch({ workspaces: list })
  }

  return React.createElement('div', { className: 'tw-col', style: { gap: 16 } },
    React.createElement('div', { className: 'tw-sec' }, React.createElement('h3', null, t('settings.autoRetention')), React.createElement('div', { className: 'tw-sec-line' })),
    React.createElement('m3e-card', { variant: 'filled', className: 'tw-enter' },
      React.createElement('div', { slot: 'content', className: 'tw-form', style: { padding: '4px 18px 12px' } },
        field(t('settings.enable'), t('settings.enableDesc'), React.createElement(XSwitch, { checked: s.enabled, onChange: function (v) { patch({ enabled: v }) } })),
        field(t('settings.exitAsk'), t('settings.exitAskDesc'), React.createElement(XSwitch, { checked: s.snapshotOnExit, onChange: function (v) { patch({ snapshotOnExit: v }) } })),
        field(t('settings.includeWs'), t('settings.includeWsDesc'), React.createElement(XSwitch, { checked: s.includeWorkspaces, onChange: function (v) { patch({ includeWorkspaces: v }) } })),
        field(t('settings.deleteExtras'), t('settings.deleteExtrasDesc'), React.createElement(XSwitch, { checked: s.deleteExtrasOnRestore, onChange: function (v) { patch({ deleteExtrasOnRestore: v }) } })),
        field(t('settings.dailyFallback'), t('settings.dailyFallbackDesc'), React.createElement(XSwitch, { checked: s.dailyFallback, onChange: function (v) { patch({ dailyFallback: v }) } })),
      ),
    ),

    React.createElement('m3e-card', { variant: 'outlined', className: 'tw-enter' },
      React.createElement('div', { slot: 'content', className: 'tw-col', style: { padding: 16, gap: 12 } },
        React.createElement('div', { className: 'tw-k' }, t('settings.interval')),
        React.createElement('m3e-segmented-button', null,
          [30, 60, 120, 240].map(function (m) {
            return React.createElement(XSegment, { key: m, checked: s.intervalMinutes === m, onClick: function () { patch({ intervalMinutes: m }) } }, t('settings.minutes', { n: m }))
          }),
        ),
        React.createElement('div', { className: 'tw-row' },
          React.createElement('span', { className: 'tw-pill' }, t('settings.keep', { n: s.keepRecent })),
          React.createElement('span', { className: 'tw-pill is-muted' }, t('settings.quota', { n: s.quotaGB })),
          React.createElement('span', { className: 'tw-pill is-muted' }, t('settings.maxFile', { n: s.maxFileMB })),
          React.createElement('m3e-button', { variant: 'text', onClick: function () { props.openSheet('limits') } }, t('settings.adjustQuota')),
        ),
      ),
    ),

    React.createElement('div', { className: 'tw-sec' }, React.createElement('h3', null, t('settings.palette')), React.createElement('div', { className: 'tw-sec-line' })),
    React.createElement('m3e-card', { variant: 'outlined', className: 'tw-enter' },
      React.createElement('div', { slot: 'content', className: 'tw-row', style: { padding: 16 } },
        React.createElement('m3e-segmented-button', null,
          PALETTES.map(function (p, i) {
            return React.createElement(XSegment, {
              key: p.id, checked: Number(props.palette) === i,
              onClick: function () { props.onPalette(i) },
            }, t('palette.' + p.id))
          }),
        ),
      ),
    ),

    React.createElement('div', { className: 'tw-sec' }, React.createElement('h3', null, t('settings.language')), React.createElement('div', { className: 'tw-sec-line' })),
    React.createElement('m3e-card', { variant: 'outlined', className: 'tw-enter' },
      React.createElement('div', { slot: 'content', className: 'tw-col', style: { padding: 16, gap: 10 } },
        React.createElement('div', { className: 'tw-row', style: { justifyContent: 'space-between' } },
          React.createElement('span', { className: 'tw-k' }, t('settings.interfaceLanguage')),
          React.createElement('span', { className: 'tw-small tw-muted' }, t('settings.languageHint')),
        ),
        React.createElement('m3e-segmented-button', null,
          LOCALES.map(function (l) {
            return React.createElement(XSegment, { key: l.id, checked: props.locale === l.id, onClick: function () { props.onLocale(l.id) } }, l.label)
          }),
        ),
      ),
    ),

    React.createElement('div', { className: 'tw-sec' }, React.createElement('h3', null, t('settings.font')), React.createElement('div', { className: 'tw-sec-line' })),
    React.createElement('m3e-card', { variant: 'outlined', className: 'tw-enter' },
      React.createElement('div', { slot: 'content', className: 'tw-col', style: { padding: 16, gap: 14 } },
        React.createElement('div', { className: 'tw-row', style: { justifyContent: 'space-between' } },
          React.createElement('span', { className: 'tw-k' }, t('settings.fontSize')),
          React.createElement('span', { className: 'tw-pill' }, props.fontSize + 'px'),
        ),
        React.createElement('m3e-slider', {
          min: 14, max: 22, step: 1, labelled: '',
          ref: function (el) { props.fontSliderRef && (props.fontSliderRef.current = el) },
          style: { width: '100%' },
        }, React.createElement('m3e-slider-thumb', { value: props.fontSize })),
        React.createElement('div', { className: 'tw-small tw-muted' }, t('settings.fontSizeDesc')),
      ),
    ),

    React.createElement('div', { className: 'tw-sec' }, React.createElement('h3', null, t('settings.store')), React.createElement('div', { className: 'tw-sec-line' })),
    React.createElement('m3e-card', { variant: 'outlined', className: 'tw-enter' },
      React.createElement('div', { slot: 'content', className: 'tw-col', style: { padding: 16, gap: 12 } },
        React.createElement('div', { className: 'tw-k' }, t('settings.storeLocation')),
        props.relocating ? React.createElement('div', { className: 'tw-run tw-run-inline' },
          React.createElement('div', { className: 'tw-run-head' },
            React.createElement('m3e-loading-indicator', null),
            React.createElement('span', { className: 'tw-small tw-grow' }, t('settings.relocating', { path: props.relocating })),
          ),
          React.createElement(XWavyProgress, { active: true }),
        ) : null,
        React.createElement('div', { className: 'tw-mono-line' }, d.store),
        React.createElement('div', { className: 'tw-small tw-muted' }, t('settings.storeDesc')),
        React.createElement('div', { className: 'tw-row', style: { gap: 8, alignItems: 'stretch' } },
          React.createElement('input', {
            className: 'tw-path-input', placeholder: t('settings.pathPlaceholder'), type: 'text',
            value: props.relocatePath || '',
            onChange: function (e) { props.onRelocatePath(e.target.value) },
          }),
          React.createElement('m3e-button', {
            variant: 'text',
            onClick: function () { props.onBrowse() },
          }, t('settings.browse')),
          React.createElement('m3e-button', {
            variant: 'tonal', disabled: props.relocatePath ? undefined : '',
            onClick: function () { props.onRelocate() },
          }, t('settings.relocate')),
        ),
      ),
    ),
    React.createElement('m3e-card', { variant: 'filled' },
      React.createElement('div', { slot: 'content', className: 'tw-col', style: { padding: 16, gap: 8 } },
        React.createElement('div', { className: 'tw-mono-line' }, d.store),
        React.createElement('div', { className: 'tw-row' },
          React.createElement('m3e-chip', { variant: 'outlined' }, fmtBytes(d.usage.bytes)),
          React.createElement('m3e-chip', { variant: 'outlined' }, t('settings.objects', { n: d.usage.files.toLocaleString() })),
          React.createElement('m3e-chip', { variant: 'outlined' }, t('settings.free', { bytes: fmtBytes(d.usage.free) })),
        ),
        React.createElement('div', { className: 'tw-row' },
          React.createElement('m3e-button', { variant: 'tonal', onClick: props.recollect }, t('settings.recollect')),
          React.createElement('m3e-button', { variant: 'text', onClick: function () { props.openSheet('log') } }, t('settings.viewLog')),
          React.createElement('m3e-button', { variant: 'text', onClick: function () { props.openSheet('help') } }, t('settings.help')),
        ),
      ),
    ),

  )
}

function field(title, desc, control) {
  return React.createElement('div', { className: 'tw-field' },
    React.createElement('div', { className: 'tw-field-label' },
      React.createElement('b', null, title),
      React.createElement('span', null, desc),
    ),
    control,
  )
}

// ---------------------------------------------------------------- App

// ---------------------------------------------------------------- 标记 / 入口

const PALETTES = [
  { id: 'violet', scheme: 'dark', color: '#6750a4', variant: 'expressive' },
  { id: 'amber-l', scheme: 'light', color: '#8b5000', variant: 'expressive' },
  { id: 'crimson-l', scheme: 'light', color: '#b3261e', variant: 'expressive' },
  { id: 'amber-d', scheme: 'dark', color: '#8b5000', variant: 'expressive' },
  { id: 'red-d', scheme: 'dark', color: '#b3261e', variant: 'tonal-spot' },
  { id: 'mono', scheme: 'dark', color: '#b3261e', variant: 'monochrome' },
]




// ---------------------------------------------------------------- 标记 / 入口



// 图标：按用户那张 188×190 图拟合出的平滑几何 —— 不是描边，描边在放大时有锯齿。
// 环是椭圆 rx9.451 ry9.474、描边 1.737、butt 端，缺口 176°→104°（左上）——
// 端角不能压到箭头下面（会多出一块），104° 时那块的差异归零；
// 箭头四点 (7.835,3.188)-(9.752,2.165)-(11.782,0.962)-(11.895,5.444)，尖在缺口上端；
// 沙漏 = 两条圆角横杠 + 一个描边 1.899 圆头的 X（上下腔室中空，颈部交叠成实心）。
// 进度条：完全用 M3E 的 m3e-linear-progress-indicator（determinate + wavy）。
// 查过库：indeterminate/wavy 是「主+副两条游标」，周期里会出现整条空掉（游标都移出画面），
// 所以不用它；determinate/wavy 才是连续波浪，但库在 value<=10% 时振幅为 0（画成平的）。
// 因此：有 total 用真实 done/total；扫描阶段没有总数，就用已处理量换算一个单调递增的估值（下限 20%，保证是波浪不是小方块）。
function XWavyProgress(props) {
  const ref = React.useRef(null)
  const curRef = React.useRef(0)
  const total = Number(props.total) || 0
  const done = Number(props.done) || 0
  let mode = 'determinate'
  let target = 0
  if (total > 0) target = Math.max(0, Math.min(100, (done / total) * 100))
  else if (done > 0) target = 20 + 72 * (1 - Math.exp(-done / 20000))
  else mode = 'indeterminate'

  // 值不交给 React（那样每次轮询会「啪」地跳到新值），由 rAF 从当前值缓动过去。
  // 挂载时从 0 长出来，所以进度条是「渐入」而不是瞬间满格。
  React.useEffect(function () {
    const el = ref.current
    if (!el || mode !== 'determinate') return undefined
    let raf = 0
    let last = 0
    const goal = target
    const tick = function (t) {
      if (t - last >= 24) {
        last = t
        let cur = curRef.current
        cur += (goal - cur) * 0.07
        if (Math.abs(goal - cur) < 0.05) cur = goal
        curRef.current = cur
        try { el.value = cur } catch (e) {}
      }
      if (curRef.current !== goal) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return function () { cancelAnimationFrame(raf) }
  }, [target, mode])

  return React.createElement('m3e-linear-progress-indicator', {
    ref: ref, mode: mode, variant: 'wavy', max: 100,
    style: {
      '--m3e-linear-progress-indicator-thickness': '6px',
      '--m3e-linear-wavy-progress-indicator-amplitude': '5px',
      width: '100%',
    },
  })
}

// 原生窗口控制按钮（最小化/最大化/关闭）。只有救援窗口（chrome.webview）才有，
// 宿主面板里渲染成 null。用 window.chrome.webview.postMessage 通知外壳执行。
function WindowControls() {
  const t = useT()
  const has = typeof window !== 'undefined' && window.chrome && window.chrome.webview && window.chrome.webview.postMessage
  if (!has) return null
  const send = function (a) { try { window.chrome.webview.postMessage({ type: 'window', action: a }) } catch (e) {} }
  return React.createElement('div', { className: 'tw-wincontrols' },
    React.createElement('button', { type: 'button', className: 'tw-wc', 'aria-label': t('app.winMin'), onClick: function () { send('minimize') } },
      React.createElement('svg', { width: 12, height: 12, viewBox: '0 0 12 12' }, React.createElement('path', { d: 'M2 6h8', stroke: 'currentColor', strokeWidth: 1.2 }))),
    React.createElement('button', { type: 'button', className: 'tw-wc', 'aria-label': t('app.winMax'), onClick: function () {
      send('maximize')
      // M3E expressive spatial spring：窗口本体交给系统 DWM 缩放，内容做一次极轻的 scale-in（无透明度变化）
      try {
        var root = document.querySelector('.tw-root')
        if (root) {
          root.classList.remove('tw-zoom')
          void root.offsetWidth
          root.classList.add('tw-zoom')
          setTimeout(function () { root.classList.remove('tw-zoom') }, 460)
        }
      } catch (e) {}
    } },
      React.createElement('svg', { width: 12, height: 12, viewBox: '0 0 12 12' }, React.createElement('rect', { x: 2.2, y: 2.2, width: 7.6, height: 7.6, fill: 'none', stroke: 'currentColor', strokeWidth: 1.2 }))),
    React.createElement('button', { type: 'button', className: 'tw-wc tw-wc-close', 'aria-label': t('app.winClose'), onClick: function () { send('close') } },
      React.createElement('svg', { width: 12, height: 12, viewBox: '0 0 12 12' }, React.createElement('path', { d: 'M3 3l6 6M9 3l-6 6', stroke: 'currentColor', strokeWidth: 1.2 }))),
  )
}

export function Mark(props) {
  const size = props.size || 22
  return React.createElement('svg', {
    width: size, height: size, viewBox: '0 0 24 24',
    fill: 'none', stroke: 'currentColor', strokeWidth: 1.737,
    strokeLinecap: 'butt', strokeLinejoin: 'miter', 'aria-hidden': 'true',
  },
    React.createElement('path', { key: 'ring', d: 'M2.587 12.008A9.451 9.474 0 1 0 9.729 3.476' }),
    React.createElement('path', { key: 'arrow', d: 'M7.835 3.188 9.752 2.165 11.782 0.962 11.895 5.444Z', fill: 'currentColor', stroke: 'none' }),
    React.createElement('rect', { key: 'bar1', x: 8.098, y: 6.902, width: 7.632, height: 1.729, rx: 0.556, fill: 'currentColor', stroke: 'none' }),
    React.createElement('rect', { key: 'bar2', x: 8.098, y: 16.62, width: 7.632, height: 1.669, rx: 0.556, fill: 'currentColor', stroke: 'none' }),
    React.createElement('path', { key: 'side1', d: 'M9.786 8.549 14.236 17.316', strokeWidth: 1.899, strokeLinecap: 'round' }),
    React.createElement('path', { key: 'side2', d: 'M14.236 8.549 9.786 17.316', strokeWidth: 1.899, strokeLinecap: 'round' }),
  )
}


function RunStrip(props) {
  const t = useT()
  const active = !!props.active
  const [mounted, setMounted] = React.useState(active)
  const [visible, setVisible] = React.useState(false)
  const last = React.useRef(props)
  if (active) last.current = props

  React.useEffect(function () {
    if (active) {
      setMounted(true)
      const t = setTimeout(function () { setVisible(true) }, 20)
      return function () { clearTimeout(t) }
    }
    if (!mounted) return undefined
    setVisible(false)
    const t = setTimeout(function () { setMounted(false) }, 560)
    return function () { clearTimeout(t) }
  }, [active])

  if (!mounted) return null
  const p = active ? props : last.current
  const progress = p.progress || {}
  const label = p.deleting
    ? t('run.delete', { id: p.deleting.id || '' })
    : (p.pending && !(progress.running) ? t('run.prepare')
      : t('run.process', { phase: phaseText(t, progress.phase), n: (progress.done || 0).toLocaleString() }))

  return React.createElement('div', { className: 'tw-run-slot' + (visible ? ' is-visible' : '') },
    React.createElement('div', { className: 'tw-run tw-run-live' },
      React.createElement('div', { className: 'tw-run-head' },
        React.createElement('m3e-loading-indicator', null),
        React.createElement('span', { className: 'tw-small tw-grow' }, label),
        p.running ? React.createElement('m3e-button', { variant: 'text', onClick: p.onCancel }, t('run.cancel')) : null,
      ),
      React.createElement(XWavyProgress, {
        active: true,
        done: (p.progress && p.progress.done) || 0,
        total: (p.progress && p.progress.total) || 0,
      }),
    ),
  )
}

function LanguageRailSwitch(props) {
  const t = useT()
  const item = function (id, label) {
    const on = props.locale === id
    return React.createElement('m3e-button', {
      variant: on ? 'filled' : 'text',
      shape: 'round',
      size: 'extra-small',
      'aria-pressed': on ? 'true' : 'false',
      title: label,
      onClick: function () { props.onLocale(id) },
    }, label)
  }
  return React.createElement('div', { className: 'tw-lang-switch', role: 'group', 'aria-label': t('settings.language') },
    item('zh', '中'),
    item('en', 'EN'),
  )
}

export default function App() {
  const [data, setData] = React.useState(getState())
  const [page, setPage] = React.useState('overview')
  const [locale, setLocale] = React.useState(function () {
    try {
      const boot = typeof window !== 'undefined' ? window.__TW_LOCALE__ : undefined
      if (boot === 'zh' || boot === 'en') return boot
    } catch (e) {}
    try {
      const raw = localStorage.getItem('tw.locale')
      if (raw === 'zh' || raw === 'en') return raw
    } catch (e) {}
    return 'zh'
  })
  const t = React.useMemo(function () { return createT(locale) }, [locale])
  const [palette, setPalette] = React.useState(function () {
    // 第一次渲染就要用用户存的那套。优先级：服务端注入的 __TW_PALETTE__（settings.json 的真值）
    // > localStorage（同 origin 的快速路径）> 默认朱红暗。
    // 少了第一项，救援窗口会先画一帧默认色，等 /timewarp/state 回来才翻 —— 就是「打开时配色不对」。
    try {
      const boot = typeof window !== 'undefined' ? window.__TW_PALETTE__ : undefined
      if (typeof boot === 'number' && boot >= 0 && boot < PALETTES.length) return boot
    } catch (e) {}
    try {
      const raw = localStorage.getItem('tw.palette')
      if (raw !== null) {
        const v = Number(raw)
        if (v >= 0 && v < PALETTES.length) return v
      }
    } catch (e) { /* 隐私模式 */ }
    return 4
  })
  const [narrow, setNarrow] = React.useState(typeof window !== 'undefined' ? window.innerWidth < 760 : false)
  const [toast, setToast] = React.useState(null)
  const [sheet, setSheet] = React.useState(null)
  const [dialog, setDialog] = React.useState(null)
  const [logLines, setLogLines] = React.useState([])
  const [relocatePath, setRelocatePath] = React.useState('')
  const [booting, setBooting] = React.useState(true)
  // 首屏加载遮罩：数据回来后继续盖住内容约 480ms，让加载动画先退场，再让页面内容开始入场，避免加载文字压在内容上。
  const [bootVisible, setBootVisible] = React.useState(function () { return !getState() })
  // 换配色时先关掉所有过渡，让所有表面在同一帧换完；否则大块背景会在 460ms 里保持旧色，看起来像没切过来。
  const [themeSwitching, setThemeSwitching] = React.useState(false)
  const [deleting, setDeleting] = React.useState(null)
  // 点「立即快照」后请求会一直等到快照完成才返回；先用本地 pending 让进度条和 toast 同时出现。
  const [snapPending, setSnapPending] = React.useState(false)
  const [relocating, setRelocating] = React.useState(null)
  const [fontSize, setFontSize] = React.useState(function () {
    try { const v = Number(localStorage.getItem('tw.fontSize')); return v >= 14 && v <= 22 ? v : 17 } catch (e) { return 17 }
  })
  const fontSliderRef = React.useRef(null)

  React.useEffect(function () { return subscribe(setData) }, [])
  React.useEffect(function () {
    try { document.documentElement.lang = locale === 'en' ? 'en' : 'zh-CN' } catch (e) {}
  }, [locale])
  // 语言以宿主 settings.json 为准；localStorage 只负责首帧速度。
  const localeSynced = React.useRef(false)
  React.useEffect(function () {
    if (localeSynced.current) return
    const s = data && data.settings
    if (!s) return
    localeSynced.current = true
    if (s.locale === 'en' || s.locale === 'zh') setLocale(s.locale)
  }, [data])
  // 配色以宿主 settings.json 为准（origin 无关，救援端换端口也不会丢）；localStorage 只负责首帧速度。
  const paletteSynced = React.useRef(false)
  React.useEffect(function () {
    if (paletteSynced.current) return
    const s = data && data.settings
    if (!s) return
    paletteSynced.current = true
    const v = Number(s.palette)
    if (Number.isInteger(v) && v >= 0 && v < PALETTES.length) {
      setThemeSwitching(true)
      setPalette(v)
      setTimeout(function () { setThemeSwitching(false) }, 120)
    }
  }, [data])
  React.useEffect(function () {
    const t = setTimeout(function () { setBooting(false) }, 450)
    return function () { clearTimeout(t) }
  }, [])
  const hasData = !!data
  React.useEffect(function () {
    if (!hasData) return undefined
    const t = setTimeout(function () { setBootVisible(false) }, 480)
    return function () { clearTimeout(t) }
  }, [hasData])

  React.useEffect(function () {
    void refresh().catch(function (e) { setToast({ msg: t('app.readStateError', { msg: translateError(t, e.message) }), n: Date.now() }) })
    const id = setInterval(function () { void refresh().catch(function () {}) }, 4000)
    return function () { clearInterval(id) }
  }, [t])

  // 字号持久化（--tw-font-size 由 root 内联 style 直接给出，改 state 即生效）
  React.useEffect(function () {
    try { localStorage.setItem('tw.fontSize', String(fontSize)) } catch (e) {}
  }, [fontSize])
  // slider 是自定义元素：事件绑在 slider 上，实际值在 thumb 上
  React.useEffect(function () {
    const el = fontSliderRef.current
    if (!el) return
    const thumb = el.querySelector ? el.querySelector('m3e-slider-thumb') : null
    if (thumb) { try { thumb.value = fontSize } catch (e) {} }
    const onChange = function () {
      const t = el.querySelector ? el.querySelector('m3e-slider-thumb') : null
      const v = Number(t ? t.value : NaN)
      if (v >= 14 && v <= 22) setFontSize(v)
    }
    el.addEventListener('input', onChange)
    el.addEventListener('change', onChange)
    return function () { el.removeEventListener('input', onChange); el.removeEventListener('change', onChange) }
  }, [fontSize, page, data])

  React.useEffect(function () {
    const onResize = function () { setNarrow(window.innerWidth < 760) }
    window.addEventListener('resize', onResize)
    return function () { window.removeEventListener('resize', onResize) }
  }, [])

  const act = async function (fn, okMsg) {
    // 乐观反馈：立即弹提示，不等后端写（存档写可能因权限重试而慢）。
    if (okMsg) setToast({ msg: okMsg, n: Date.now() })
    try {
      const r = await fn()
      await refresh().catch(function () {})
      return r
    } catch (e) {
      setToast({ msg: translateError(t, e.message), n: Date.now() })
      return null
    }
  }

  const snapNow = function (kind) {
    setSnapPending(true)
    const p = act(function () { return call('snapshot', { kind: kind || 'manual' }) }, t('app.snapshotStarted'))
    p.finally(function () { setSnapPending(false) })
    return p
  }

  const confirmFirst = function () {
    const s = data && data.settings
    if (!s) return
    setDialog({
      title: t('app.firstTitle'),
      body: s.includeWorkspaces
        ? t('app.firstBodyWorkspaces', { n: (s.workspaces || []).length })
        : t('app.firstBodyHome'),
      ok: t('app.start'),
      run: function () { return snapNow('manual') },
    })
  }

  const doPin = function (sn) {
    const pinned = (data.settings.pinned || []).slice()
    const i = pinned.indexOf(sn.id)
    if (i >= 0) pinned.splice(i, 1)
    else {
      if (pinned.length >= 3) { setToast({ msg: t('app.pinLimit'), n: Date.now() }); return }
      pinned.push(sn.id)
    }
    return act(function () { return call('settings', { patch: { pinned: pinned } }) }, i >= 0 ? t('app.unpinned') : t('app.pinned'))
  }

  const doDelete = function (sn) {
    setDialog({
      title: t('app.deleteTitle'),
      body: t('app.deleteBody'),
      ok: t('app.delete'),
      run: async function () {
        setDeleting({ id: sn.id })
        try {
          setToast({ msg: t('app.deleting'), n: Date.now() })
          await call('delete', { id: sn.id })
          await refresh().catch(function () {})
          setToast({ msg: t('app.deleted'), n: Date.now() })
        } catch (e) { setToast({ msg: t('app.deleteFailed', { msg: translateError(t, e.message) }), n: Date.now() }) }
        finally { setDeleting(null) }
      },
    })
  }

  const onSettings = function (p) {
    return act(function () { return call('settings', { patch: p }) })
  }

  const onBrowseStore = async function () {
    try {
      const j = await call('pick-folder', {})
      if (j && j.path) setRelocatePath(j.path)
    } catch (e) { setToast({ msg: t('app.browseFailed', { msg: translateError(t, e.message) }), n: Date.now() }) }
  }

  const doRelocate = function () {
    const target = String(relocatePath || '').trim()
    if (!target) { setToast({ msg: t('app.needPath'), n: Date.now() }); return }
    setDialog({
      title: t('app.relocateTitle'),
      body: t('app.relocateBody', { from: data && data.store, to: target }),
      ok: t('app.relocateStart'),
      run: async function () {
        setRelocating(target)
        try {
          setToast({ msg: t('app.relocating'), n: Date.now() })
          const j = await call('relocate', { store: target })
          setRelocatePath('')
          setToast({ msg: t('app.relocated', { path: j.store }), n: Date.now() })
          await refresh().catch(function () {})
        } catch (e) { setToast({ msg: t('app.relocateFailed', { msg: translateError(t, e.message) }), n: Date.now() }) }
        finally { setRelocating(null) }
      },
    })
  }

  const openSheet = function (which) {
    setSheet(which)
    if (which === 'log') {
      call('log').then(function (j) { setLogLines(j.lines || []) }).catch(function () { setLogLines([t('app.logUnavailable')]) })
    }
  }

  // 换配色：即时生效 + 写 localStorage（首帧）+ 写宿主 settings.json（重启后仍然生效）
  const applyPalette = function (i) {
    setThemeSwitching(true)
    setPalette(i)
    try { localStorage.setItem('tw.palette', String(i)) } catch (e) {}
    try { call('settings', { patch: { palette: i } }).catch(function () {}) } catch (e) {}
    setTimeout(function () { setThemeSwitching(false) }, 120)
  }

  const applyLocale = function (v) {
    const next = v === 'en' ? 'en' : 'zh'
    setLocale(next)
    try { localStorage.setItem('tw.locale', next) } catch (e) {}
    try { call('settings', { patch: { locale: next } }).catch(function () {}) } catch (e) {}
    try { SIZE_CACHE.clear() } catch (e) {}
  }

  const pal = PALETTES[palette] || PALETTES[4]
  // 救援原生窗口自己画标题栏，配色跟着面板走；宿主渲染进程里没有这个通道，发不出去也无害。
  React.useEffect(function () {
    try {
      if (typeof window !== 'undefined' && window.chrome && window.chrome.webview && window.chrome.webview.postMessage) {
        window.chrome.webview.postMessage({ type: 'theme', scheme: pal.scheme })
      }
    } catch (e) {}
  }, [pal.scheme])
  const running = data && data.progress && data.progress.running
  // 数据回来但加载遮罩还没退完时先不挂内容，避免加载动画浮在正在入场的页面上。
  const contentReady = !!data && !bootVisible

  const navItems = NAV.map(function (n) {
    return React.createElement('m3e-nav-item', {
      key: n.id, selected: page === n.id ? '' : undefined,
      onClick: function () { setPage(n.id) },
    },
      React.createElement('span', { slot: 'icon', key: 'i', className: 'tw-nav-ico' }, React.createElement(Icon, { name: n.icon, size: 25 })),
      React.createElement('span', { slot: 'selected-icon', key: 's', className: 'tw-nav-ico' }, React.createElement(Icon, { name: n.icon, size: 25 })),
      React.createElement('span', { key: 'l' }, t('nav.' + n.id)),
    )
  })

  const onHeaderMouseDown = function (ev) {
    // 只在原生救援窗口里拖窗：标题栏按下 → 让外壳模拟按住标题栏拖动。
    // 忽略按钮/开关等交互控件的按下，否则点按钮会变成拖窗。
    try {
      if (!(window.chrome && window.chrome.webview && window.chrome.webview.postMessage)) return
      var t = ev.target
      while (t && t !== ev.currentTarget) {
        if (t.closest && t.closest('button, m3e-button, m3e-icon-button, input, .tw-wincontrols, .tw-dh-actions')) return
        t = t.parentNode
      }
      if (ev.button !== 0) return
      window.chrome.webview.postMessage({ type: 'window', action: 'drag' })
    } catch (e) {}
  }
  const header = React.createElement('div', { className: 'tw-dh', onMouseDown: onHeaderMouseDown },
    React.createElement('div', { className: 'tw-dh-mark' },
      React.createElement('span', { className: 'tw-mark-plate' }, React.createElement(Mark, { size: 30 })),
    ),
    React.createElement('div', { className: 'tw-dh-text' },
      React.createElement('div', { className: 'tw-dh-title-row' },
        React.createElement('b', null, t('app.title')),
        React.createElement('span', { className: 'tw-ver' }, 'v' + APP_VERSION),
      ),
      React.createElement('span', null, data
        ? t('app.lastStatus', { ago: fmtAgo(data.state && data.state.lastSnapshotAt, t), bytes: fmtBytes(data.usage.bytes), quota: data.settings.quotaGB })
        : t('app.connecting')),
    ),
    React.createElement('div', { className: 'tw-dh-actions' },
            React.createElement('m3e-icon-button', { onClick: function () { void refresh().catch(function () {}) }, 'aria-label': t('app.refresh') },
        React.createElement(Icon, { name: 'refresh' })),
      React.createElement('m3e-icon-button', { id: 'tw-btn-help2', 'aria-label': t('app.help') },
        React.createElement('m3e-dialog-trigger', { for: 'tw-help' }, React.createElement(Icon, { name: 'info' })),
      ),
      React.createElement('m3e-tooltip', { for: 'tw-btn-help2' }, t('app.designNotes')),
      React.createElement(WindowControls, null),
    ),
  )

  const runStrip = React.createElement(RunStrip, {
    active: !!(running || deleting || snapPending),
    deleting: deleting,
    pending: snapPending,
    running: !!running,
    progress: data && data.progress,
    onCancel: function () { return act(function () { return call('cancel') }, t('app.cancelRequested')) },
  })

  let body = null
  if (!data) {
    body = null
  } else if (page === 'overview') {
    body = React.createElement(Overview, { data: data, go: setPage, onPin: doPin, onRestoreLast: function () { setPage('restore') }, onSnapshot: confirmFirst, onSettings: onSettings })
  } else if (page === 'snapshots') {
    body = React.createElement(Snapshots, { data: data, refresh: function () { return act(function () { return call('state') }) }, snapNow: confirmFirst, onPin: doPin, onDelete: doDelete })
  } else if (page === 'restore') {
    body = React.createElement(RestorePage, { data: data, toast: function (m) { setToast({ msg: m, n: Date.now() }) }, refresh: function () { return act(function () { return call('state') }) }, go: setPage, openSheet: openSheet })
  } else if (page === 'calendar') {
    body = React.createElement(CalendarPage, { data: data, onPin: doPin })
  } else {
    body = React.createElement(SettingsPage, {
      key: 'settings:' + locale,
      data: data, palette: palette, locale: locale,
      fontSize: fontSize, fontSliderRef: fontSliderRef,
      onPalette: function (i) { applyPalette(i) },
      onLocale: applyLocale,
      onSettings: onSettings, openSheet: openSheet,
      relocatePath: relocatePath, onRelocatePath: setRelocatePath, onRelocate: doRelocate, onBrowse: onBrowseStore,
      relocating: relocating,
      recollect: async function () {
        setToast({ msg: t('app.collecting'), n: Date.now() })
        try {
          const j = await call('gc', {})
          await refresh().catch(function () {})
          setToast({ msg: t('app.collected', { n: (j && j.removed) || 0 }), n: Date.now() })
        } catch (e) { setToast({ msg: t('app.collectFailed', { msg: translateError(t, e.message) }), n: Date.now() }) }
      },
    })
  }

  const sheetBody = function () {
    if (!data) return null
    if (sheet === 'log') {
      return React.createElement('div', { className: 'tw-sheet-body' },
        React.createElement('div', { className: 'tw-log' }, (logLines || []).join('\n')))
    }
    if (sheet === 'limits') {
      return React.createElement('div', { className: 'tw-sheet-body' },
        React.createElement('div', { className: 'tw-col', style: { gap: 6 } },
          React.createElement('b', { className: 'tw-small' }, t('app.quota')),
          React.createElement('div', { className: 'tw-row' },
            [40, 80, 160, 320].map(function (g) {
              return React.createElement('m3e-button', {
                key: g, variant: data.settings.quotaGB === g ? 'filled' : 'tonal',
                onClick: function () { onSettings({ quotaGB: g }) },
              }, g + ' GB')
            }),
          ),
        ),
        React.createElement('div', { className: 'tw-col', style: { gap: 6 } },
          React.createElement('b', { className: 'tw-small' }, t('app.excludeRules')),
          React.createElement('div', { className: 'tw-row' },
            (data.settings.excludeGlobs || []).map(function (g) { return React.createElement('m3e-chip', { key: g, variant: 'outlined' }, g) })),
        ),
      )
    }
    return null
  }

  return React.createElement(I18nContext.Provider, { value: locale },
    React.createElement('m3e-theme', {
      color: pal.color, variant: pal.variant, contrast: 'standard', scheme: pal.scheme, motion: 'expressive',
    },
    React.createElement('div', { className: 'tw-root' + (booting ? ' is-booting' : '') + (themeSwitching ? ' is-theme-switching' : ''), 'data-scheme': pal.scheme, style: { '--tw-font-size': fontSize + 'px' } },
      header,
      React.createElement('div', { className: 'tw-body' },
        narrow ? null : React.createElement('div', { className: 'tw-rail' },
          React.createElement('div', { className: 'tw-rail-nav' }, React.createElement('m3e-nav-rail', null, navItems)),
          React.createElement('div', { className: 'tw-rail-palette' },
            React.createElement(LanguageRailSwitch, { locale: locale, onLocale: applyLocale }),
            React.createElement('div', { className: 'tw-swatches', 'aria-label': t('palette.theme') },
              PALETTES.map(function (p, i) {
                return React.createElement('button', {
                  key: p.id, type: 'button', className: 'tw-swatch',
                  'data-on': i === palette ? '1' : '0',
                  title: t('palette.' + p.id) + (p.scheme === 'dark' ? ' ' + t('palette.dark') : ' ' + t('palette.light')),
                  'aria-label': t('palette.aria', { name: t('palette.' + p.id) }),
                  onClick: function () { applyPalette(i) },
                }, React.createElement('m3e-theme', {
                  color: p.color, variant: p.variant, scheme: p.scheme, contrast: 'standard', motion: 'expressive',
                }, React.createElement('span', { className: 'tw-swatch-fill' })))
              }),
            ),
          ),
        ),
        React.createElement('div', { className: 'tw-main' },
          React.createElement('div', { className: 'tw-main-inner' }, runStrip,
            React.createElement('div', { className: 'tw-page', key: page + (contentReady ? ':ready' : ':loading') }, contentReady ? body : null)),
          bootVisible ? React.createElement('div', { className: 'tw-boot-overlay' + (data ? ' is-leaving' : '') },
            React.createElement('div', { className: 'tw-boot-content' },
              React.createElement('m3e-loading-indicator', null),
              React.createElement('div', null, t('app.bootLoading')),
            ),
          ) : null,
        ),
      ),
      React.createElement('div', { className: 'tw-fade' }),
      narrow ? React.createElement('div', { className: 'tw-bottombar' }, React.createElement('m3e-nav-bar', null, navItems)) : null,

      React.createElement(XSnackbar, { key: toast ? (toast.n || toast.msg) : 'none', open: !!toast, message: toast && toast.msg, onClose: function () { setToast(null) } }),

      React.createElement(XSheet, {
        open: !!sheet, title: sheet === 'log' ? t('app.sheetLog') : t('app.sheetLimits'),
        onClose: function () { setSheet(null) },
      }, sheetBody()),

      React.createElement(XDialog, {
        open: !!dialog, title: dialog && dialog.title, id: 'tw-confirm',
        onClose: function () { setDialog(null) },
        actions: [
          React.createElement('m3e-button', { key: 'c', variant: 'text', onClick: function () { setDialog(null) } }, t('app.cancel')),
          React.createElement('m3e-button', { key: 'o', variant: 'filled', onClick: function () { const d = dialog; setDialog(null); if (d && d.run) d.run() } },
            React.createElement('m3e-dialog-action', { 'return-value': 'ok' }, (dialog && dialog.ok) || t('app.ok'))),
        ],
      }, dialog && dialog.body),

      React.createElement('m3e-bottom-sheet', { id: 'tw-adv', modal: '', handle: '', 'hideable': '' },
        React.createElement('span', { slot: 'header' }, t('app.advancedTitle')),
        React.createElement('div', { className: 'tw-sheet-body' },
          React.createElement('div', { className: 'tw-field' },
            React.createElement('div', { className: 'tw-field-label' },
              React.createElement('b', null, t('app.deleteExtras')),
              React.createElement('span', null, t('app.deleteExtrasDesc')),
            ),
            React.createElement(XSwitch, { checked: data ? data.settings.deleteExtrasOnRestore : false, onChange: function (v) { onSettings({ deleteExtrasOnRestore: v }) } }),
          ),
          React.createElement('div', { className: 'tw-field' },
            React.createElement('div', { className: 'tw-field-label' },
              React.createElement('b', null, t('app.maxFile')),
              React.createElement('span', null, t('app.maxFileDesc')),
            ),
            React.createElement('div', { className: 'tw-row' },
              [128, 512, 1024].map(function (m) {
                return React.createElement('m3e-button', {
                  key: m, variant: data && data.settings.maxFileMB === m ? 'filled' : 'tonal',
                  onClick: function () { onSettings({ maxFileMB: m }) },
                }, m + ' MB')
              }),
            ),
          ),
        ),
      ),

      React.createElement('m3e-dialog', { id: 'tw-help', dismissible: '' },
        React.createElement('span', { slot: 'header' }, t('app.designTitle')),
        React.createElement('div', { className: 'tw-dialog-body' },
          React.createElement('p', { className: 'tw-small' }, t('app.design1')),
          React.createElement('p', { className: 'tw-small' }, t('app.design2')),
          React.createElement('p', { className: 'tw-small' }, t('app.design3')),
          React.createElement('p', { className: 'tw-small' }, t('app.design4')),
        ),
        React.createElement('div', { slot: 'actions', end: '', className: 'tw-row' },
          React.createElement('m3e-button', { variant: 'filled', onClick: function () { setSheet('limits') } },
            React.createElement('m3e-dialog-action', { 'return-value': 'ok' }, t('app.quotaExcludes'))),
        ),
      ),
    ),
  ),
  )
}

export { PALETTES }