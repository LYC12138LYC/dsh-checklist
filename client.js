/**
 * dsh-checklist — Client half (browser, plain React without a build step).
 *
 * Registers:
 *   - sidebar.panellist        a "待办清单" rail entry (opens the main panel)
 *   - main                     the global / workspace checklist page
 *   - sidebar.panellist.trailing  pending-count badge
 *   - conversation.input.left  a "清单" button in each Session composer
 *   - sidebar.right.pane.tab   the per-Session checklist tab
 *   - workspace context menu   "查看工作区清单"
 *
 * All views talk to the Host through the same-origin /api/checklist routes.
 */
window.__ModuleLoader__.load({
  id: 'dsh-checklist',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useRef, useCallback } = React

    const API = '/api/checklist'
    const CHECK_ID = '@local/dsh-checklist'
    const CHECK_KIND = 'dsh-checklist'

    let app = null

    // ------------------------------------------------------------------ styles

    const CSS = `
.dshcl-root, .dshcl-root * { box-sizing: border-box; }
.dshcl-root { color: var(--dsw-alias-label-primary); font-size: 14px; line-height: 1.45; }
.dshcl-page { height: 100%; overflow-y: auto; padding: 30px 28px 64px; }
.dshcl-wrap { max-width: 880px; margin: 0 auto; }
.dshcl-headrow { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
.dshcl-title { margin: 0; font-size: 24px; font-weight: 650; letter-spacing: -0.01em; }
.dshcl-sub { margin: 6px 0 0; color: var(--dsw-alias-label-secondary); font-size: 13px; }
.dshcl-scope { display: flex; align-items: center; gap: 8px; color: var(--dsw-alias-label-secondary); font-size: 13px; }
.dshcl-select, .dshcl-input, .dshcl-textarea {
  font: inherit; color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-layer-1);
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 8px; padding: 6px 9px; outline: none;
}
.dshcl-select { cursor: pointer; padding-right: 24px; }
.dshcl-input:focus, .dshcl-textarea:focus, .dshcl-select:focus { border-color: var(--dsw-alias-brand-primary); }
.dshcl-textarea { width: 100%; min-height: 64px; resize: vertical; }
.dshcl-addbox {
  margin-top: 22px; padding: 12px; border-radius: 14px;
  background: var(--dsw-alias-bg-layer-1);
  border: 1px solid var(--dsw-alias-border-l1);
  display: flex; flex-direction: column; gap: 10px;
}
.dshcl-addtop { display: flex; gap: 8px; }
.dshcl-addtop .dshcl-input { flex: 1 1 auto; min-width: 0; padding: 9px 11px; font-size: 14px; }
.dshcl-addopts { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; font-size: 13px; color: var(--dsw-alias-label-secondary); }
.dshcl-opt { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; user-select: none; }
.dshcl-opt input { accent-color: var(--dsw-alias-brand-primary); margin: 0; }
.dshcl-date { padding: 4px 8px; font-size: 13px; }
.dshcl-btn {
  font: inherit; font-size: 13px; cursor: pointer; border-radius: 8px; padding: 6px 12px;
  border: 1px solid var(--dsw-alias-border-l1); background: transparent; color: inherit;
}
.dshcl-btn:hover { background: var(--dsw-alias-bg-layer-2); }
.dshcl-btn:disabled { opacity: .5; cursor: default; }
.dshcl-btn-primary { background: var(--dsw-alias-brand-primary); border-color: transparent; color: #fff; font-weight: 550; }
.dshcl-btn-primary:hover { filter: brightness(1.07); background: var(--dsw-alias-brand-primary); }
.dshcl-btn-sm { padding: 3px 8px; font-size: 12px; }
.dshcl-addbtn { padding: 8px 16px; }
.dshcl-list { display: flex; flex-direction: column; gap: 8px; margin-top: 14px; }
.dshcl-task {
  display: flex; align-items: flex-start; gap: 10px; padding: 10px 12px; border-radius: 12px;
  background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l1);
}
.dshcl-task.dshcl-task-done { opacity: .72; }
.dshcl-check {
  flex: none; width: 20px; height: 20px; margin-top: 1px; padding: 0; cursor: pointer;
  border-radius: 6px; border: 1.5px solid var(--dsw-alias-border-l2);
  background: transparent; color: #fff; display: inline-flex; align-items: center; justify-content: center;
  font-size: 13px; line-height: 1;
}
.dshcl-check:hover { border-color: var(--dsw-alias-brand-primary); }
.dshcl-check.dshcl-checked { background: var(--dsw-alias-brand-primary); border-color: var(--dsw-alias-brand-primary); }
.dshcl-taskmain { flex: 1 1 auto; min-width: 0; }
.dshcl-tasktitle { font-size: 14px; overflow-wrap: anywhere; }
.dshcl-task-done .dshcl-tasktitle { text-decoration: line-through; }
.dshcl-note { margin-top: 3px; font-size: 12.5px; color: var(--dsw-alias-label-secondary); white-space: pre-wrap; overflow-wrap: anywhere; }
.dshcl-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; margin-top: 5px; font-size: 12px; color: var(--dsw-alias-label-secondary); }
.dshcl-chip { display: inline-flex; align-items: center; padding: 0 6px; border-radius: 5px; font-size: 11.5px; line-height: 18px; border: 1px solid transparent; }
.dshcl-prio-high { color: var(--dsw-alias-state-error-primary); border-color: var(--dsw-alias-state-error-primary); }
.dshcl-prio-medium { color: var(--dsw-alias-state-warn-primary); border-color: var(--dsw-alias-state-warn-primary); }
.dshcl-prio-low { color: var(--dsw-alias-label-secondary); border-color: var(--dsw-alias-border-l2); }
.dshcl-due { white-space: nowrap; }
.dshcl-overdue { color: var(--dsw-alias-state-error-primary); font-weight: 600; }
.dshcl-linkbtn {
  border: 0; background: transparent; padding: 0; margin: 0; font: inherit; cursor: pointer;
  color: var(--dsw-alias-label-secondary); text-decoration: underline; text-decoration-color: var(--dsw-alias-border-l2);
  text-underline-offset: 2px; max-width: 100%; text-align: left; overflow-wrap: anywhere;
}
.dshcl-linkbtn:hover { color: var(--dsw-alias-brand-primary); }
.dshcl-loc { overflow-wrap: anywhere; }
.dshcl-wake { color: var(--dsw-alias-label-secondary); }
.dshcl-wake-ok { color: var(--dsw-alias-state-success-primary); }
.dshcl-wake-bad { color: var(--dsw-alias-state-error-primary); }
.dshcl-actions { flex: none; display: flex; gap: 2px; }
.dshcl-iconbtn {
  border: 0; background: transparent; color: var(--dsw-alias-label-secondary); cursor: pointer;
  width: 26px; height: 26px; border-radius: 7px; font-size: 15px; line-height: 1; padding: 0;
}
.dshcl-iconbtn:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.dshcl-empty { margin-top: 18px; padding: 22px 16px; text-align: center; color: var(--dsw-alias-label-secondary); font-size: 13px; border: 1px dashed var(--dsw-alias-border-l1); border-radius: 12px; }
.dshcl-done { margin-top: 22px; }
.dshcl-donetoggle { border: 0; background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 13px; cursor: pointer; padding: 4px 0; }
.dshcl-donetoggle:hover { color: var(--dsw-alias-label-primary); }
.dshcl-notice { margin-top: 14px; padding: 8px 12px; border-radius: 9px; font-size: 13px; background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); }
.dshcl-notice.dshcl-notice-bad { color: var(--dsw-alias-state-error-primary); border: 1px solid var(--dsw-alias-state-error-primary); background: transparent; }
.dshcl-editor { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 8px; }
.dshcl-editrow { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; font-size: 12.5px; color: var(--dsw-alias-label-secondary); }
.dshcl-editactions { display: flex; gap: 8px; }
.dshcl-foot { margin-top: 26px; font-size: 12px; color: var(--dsw-alias-label-secondary); line-height: 1.7; }
.dshcl-tabpage { height: 100%; overflow-y: auto; padding: 14px 14px 40px; }
.dshcl-tabhead { display: flex; align-items: center; gap: 8px; font-size: 14px; font-weight: 600; margin: 2px 2px 0; }
.dshcl-tabhint { margin: 4px 2px 0; font-size: 12px; color: var(--dsw-alias-label-secondary); }
.dshcl-scoped { margin-top: 12px; }
.dshcl-scoped .dshcl-addbox { margin-top: 0; padding: 10px; }
.dshcl-scoped .dshcl-addtop .dshcl-input { padding: 7px 9px; font-size: 13px; }
.dshcl-scoped-compact .dshcl-addbtn { padding: 7px 12px; }
.dshcl-scoped-compact .dshcl-title { font-size: 20px; }
.dshcl-composer {
  display: inline-flex; align-items: center; gap: 5px; height: 28px; padding: 0 8px; border: 0; border-radius: 8px;
  background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 13px; cursor: pointer; white-space: nowrap;
}
.dshcl-composer:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.dshcl-composer .dshcl-badge { margin-left: 1px; }
.dshcl-badge {
  display: inline-flex; align-items: center; justify-content: center; min-width: 17px; height: 17px; padding: 0 4px;
  border-radius: 9px; background: var(--dsw-alias-brand-primary); color: #fff; font-size: 11px; font-weight: 600; line-height: 1;
}
.dshcl-panelicon { display: inline-flex; align-items: center; justify-content: center; }
`

    // ------------------------------------------------------------------- store

    let snapshot = { tasks: [], sessions: {}, workspaces: {}, loaded: false, error: null }
    let inFlight = false
    const listeners = new Set()
    let pollTimer = null

    async function apiRequest(path, options) {
      const opts = options || {}
      const res = await fetch(API + path, Object.assign(
        { headers: { 'content-type': 'application/json' } },
        opts,
        opts.body !== undefined && typeof opts.body !== 'string' ? { body: JSON.stringify(opts.body) } : {},
      ))
      let data = null
      try { data = await res.json() } catch {}
      if (!res.ok) throw new Error((data && data.error) ? data.error : ('请求失败（' + res.status + '）'))
      return data
    }

    async function pull(force) {
      if (inFlight && !force) return
      inFlight = true
      try {
        const res = await fetch(API + '/state', { cache: 'no-store' })
        let data = null
        try { data = await res.json() } catch {}
        if (!res.ok) throw new Error((data && data.error) ? data.error : ('刷新清单失败（' + res.status + '）'))
        snapshot = {
          tasks: Array.isArray(data.tasks) ? data.tasks : [],
          sessions: data.sessions || {},
          workspaces: data.workspaces || {},
          loaded: true,
          error: null,
        }
      } catch (err) {
        snapshot = Object.assign({}, snapshot, { loaded: true, error: String((err && err.message) || err) })
      } finally {
        inFlight = false
        listeners.forEach((fn) => { try { fn() } catch (e) {} })
      }
    }

    function useChecklist() {
      const [, setTick] = useState(0)
      useEffect(() => {
        const fn = () => setTick((x) => x + 1)
        listeners.add(fn)
        if (listeners.size === 1) {
          pull()
          pollTimer = setInterval(() => pull(), 2500)
        } else if (!snapshot.loaded) {
          pull()
        }
        return () => {
          listeners.delete(fn)
          if (listeners.size === 0) {
            clearInterval(pollTimer)
            pollTimer = null
          }
        }
      }, [])
      return snapshot
    }

    // Scope selected on the global page (all / one workspace). The workspace
    // context menu writes this before selecting the panel.
    const scopeStore = { value: { kind: 'all' }, listeners: new Set() }
    function setScope(value) {
      scopeStore.value = value
      scopeStore.listeners.forEach((fn) => { try { fn() } catch (e) {} })
    }
    function useScope() {
      const [, setTick] = useState(0)
      useEffect(() => {
        const fn = () => setTick((x) => x + 1)
        scopeStore.listeners.add(fn)
        return () => { scopeStore.listeners.delete(fn) }
      }, [])
      return scopeStore.value
    }

    // ----------------------------------------------------------------- helpers

    const PRIO_LABEL = { high: '高', medium: '中', low: '低' }
    const PRIO_RANK = { high: 0, medium: 1, low: 2 }

    function prioLabel(p) { return PRIO_LABEL[p] || '中' }

    function pad2(n) { return n < 10 ? '0' + n : String(n) }

    function toLocalInput(ms) {
      const d = new Date(ms)
      return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + 'T' + pad2(d.getHours()) + ':' + pad2(d.getMinutes())
    }

    function defaultDueValue() {
      const d = new Date(Date.now() + 24 * 3600 * 1000)
      d.setHours(18, 0, 0, 0)
      return toLocalInput(d.getTime())
    }

    function quickDueValue(daysFromNow) {
      const d = new Date()
      d.setDate(d.getDate() + daysFromNow)
      d.setHours(18, 0, 0, 0)
      return toLocalInput(d.getTime())
    }

    function formatDue(ms) {
      const d = new Date(ms)
      const now = new Date()
      const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()
      const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
      const isTomorrow = d.getFullYear() === tomorrow.getFullYear() && d.getMonth() === tomorrow.getMonth() && d.getDate() === tomorrow.getDate()
      const clock = pad2(d.getHours()) + ':' + pad2(d.getMinutes())
      if (sameDay) return '今天 ' + clock
      if (isTomorrow) return '明天 ' + clock
      if (d.getFullYear() === now.getFullYear()) return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + clock
      return d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + clock
    }

    function isOverdue(t) {
      return !t.done && typeof t.dueAtMs === 'number' && t.dueAtMs < Date.now()
    }

    function sortPending(tasks) {
      return tasks.slice().sort((a, b) => {
        const ao = isOverdue(a) ? 0 : 1
        const bo = isOverdue(b) ? 0 : 1
        if (ao !== bo) return ao - bo
        const ap = PRIO_RANK[a.priority] === undefined ? 1 : PRIO_RANK[a.priority]
        const bp = PRIO_RANK[b.priority] === undefined ? 1 : PRIO_RANK[b.priority]
        if (ap !== bp) return ap - bp
        const ad = typeof a.dueAtMs === 'number' ? a.dueAtMs : Infinity
        const bd = typeof b.dueAtMs === 'number' ? b.dueAtMs : Infinity
        if (ad !== bd) return ad - bd
        return (a.createdAt || '').localeCompare(b.createdAt || '') || a.id.localeCompare(b.id)
      })
    }

    function sortDone(tasks) {
      return tasks.slice().sort((a, b) => (b.doneAt || '').localeCompare(a.doneAt || '') || a.id.localeCompare(b.id))
    }

    function inScope(t, scope, snap) {
      if (!scope || scope.kind === 'all') return true
      if (scope.kind === 'session') return t.sessionId === scope.sessionId
      if (scope.kind === 'workspace') {
        if (t.workspaceId === scope.workspaceId) return true
        const si = t.sessionId ? snap.sessions[t.sessionId] : null
        return !!(si && si.workspaceId === scope.workspaceId)
      }
      return true
    }

    function workspaceOf(t, snap) {
      const id = t.workspaceId || (t.sessionId && snap.sessions[t.sessionId] ? snap.sessions[t.sessionId].workspaceId : null)
      if (!id) return null
      return { id, title: snap.workspaces[id] ? snap.workspaces[id].title : '已删除的分组' }
    }

    function sessionTitleOf(t, snap) {
      const si = snap.sessions[t.sessionId]
      if (!si) return '未命名会话'
      if (si.exists === false) return '源会话已不存在'
      return si.title || '未命名会话'
    }

    function useNotice() {
      const [notice, setNotice] = useState(null)
      const timer = useRef(null)
      useEffect(() => () => clearTimeout(timer.current), [])
      const show = useCallback((text, bad) => {
        setNotice({ text, bad: !!bad })
        clearTimeout(timer.current)
        timer.current = setTimeout(() => setNotice(null), 5200)
      }, [])
      return [notice, show]
    }

    // ---------------------------------------------------------------- glyphs

    function ChecklistGlyph(props) {
      const s = props.size || 18
      return h('svg', {
        width: s, height: s, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
      },
        h('rect', { x: 3.25, y: 3.25, width: 17.5, height: 17.5, rx: 4.5 }),
        h('path', { d: 'M7.4 9.15l1.75 1.75 3.05-3.1' }),
        h('path', { d: 'M14.1 9.15h2.5' }),
        h('path', { d: 'M7.4 15.25h.01' }),
        h('path', { d: 'M10 15.25h6.6' }),
      )
    }

    function PanelIcon(props) {
      return h('span', { className: 'dshcl-panelicon' }, h(ChecklistGlyph, { size: props.size || 18 }))
    }

    function TrailingBadge() {
      const snap = useChecklist()
      const count = snap.tasks.reduce((n, t) => n + (t.done ? 0 : 1), 0)
      if (!count) return null
      return h('span', { className: 'dshcl-badge', title: count + ' 项待处理', 'aria-label': count + ' 项待处理' }, String(count))
    }

    function ComposerButton(props) {
      const snap = useChecklist()
      const sessionId = props.sessionId
      const count = snap.tasks.reduce((n, t) => n + (!t.done && t.sessionId === sessionId ? 1 : 0), 0)
      const label = count > 0 ? '清单 ' + count : '清单'
      return h('button', {
        type: 'button',
        className: 'dshcl-root dshcl-composer',
        title: '打开本会话的待办清单',
        'aria-label': '打开本会话的待办清单（' + count + ' 项待处理）',
        onClick: () => { if (app) app.sidebarRight.openTab(CHECK_KIND) },
      },
        h(ChecklistGlyph, { size: 15 }),
        h('span', null, '清单'),
        count > 0 ? h('span', { className: 'dshcl-badge' }, String(count)) : null,
      )
    }

    // --------------------------------------------------------------- add form

    function AddTaskForm(props) {
      const scope = props.scope
      const onNotice = props.onNotice
      const [title, setTitle] = useState('')
      const [priority, setPriority] = useState('medium')
      const [dueOn, setDueOn] = useState(false)
      const [due, setDue] = useState('')
      const [wake, setWake] = useState(false)
      const [busy, setBusy] = useState(false)
      const inputRef = useRef(null)

      async function submit(e) {
        if (e) e.preventDefault()
        const text = title.trim()
        if (!text || busy) return
        setBusy(true)
        try {
          const body = { title: text, priority }
          if (dueOn) {
            if (!due) throw new Error('请选择截止时间，或关掉“截止时间”')
            const ms = new Date(due).getTime()
            if (!Number.isFinite(ms)) throw new Error('截止时间无效')
            body.dueAt = new Date(ms).toISOString()
          }
          if (scope.kind === 'session') {
            body.sessionId = scope.sessionId
            if (wake) body.wakeOnDone = true
          } else if (scope.kind === 'workspace') {
            body.workspaceId = scope.workspaceId
          }
          await apiRequest('/tasks', { method: 'POST', body })
          setTitle('')
          setDueOn(false)
          setDue('')
          setWake(false)
          await pull(true)
          if (inputRef.current) inputRef.current.focus()
        } catch (err) {
          onNotice(String((err && err.message) || err), true)
        } finally {
          setBusy(false)
        }
      }

      function toggleDue(e) {
        const on = !!e.target.checked
        setDueOn(on)
        if (on && !due) setDue(defaultDueValue())
      }

      return h('form', { className: 'dshcl-addbox', onSubmit: submit },
        h('div', { className: 'dshcl-addtop' },
          h('input', {
            ref: inputRef,
            className: 'dshcl-input',
            type: 'text',
            value: title,
            placeholder: '添加一条要你处理的待办…',
            'aria-label': '新待办标题',
            maxLength: 300,
            onChange: (e) => setTitle(e.target.value),
          }),
          h('button', { type: 'submit', className: 'dshcl-btn dshcl-btn-primary dshcl-addbtn', disabled: busy || !title.trim() }, busy ? '添加中…' : '添加'),
        ),
        h('div', { className: 'dshcl-addopts' },
          h('label', { className: 'dshcl-opt' }, '优先级',
            h('select', {
              className: 'dshcl-select', value: priority, 'aria-label': '优先级',
              onChange: (e) => setPriority(e.target.value),
            },
              h('option', { value: 'high' }, '高'),
              h('option', { value: 'medium' }, '中'),
              h('option', { value: 'low' }, '低'),
            ),
          ),
          h('label', { className: 'dshcl-opt' },
            h('input', { type: 'checkbox', checked: dueOn, onChange: toggleDue }),
            '截止时间',
          ),
          dueOn ? h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' } },
            h('input', {
              className: 'dshcl-input dshcl-date', type: 'datetime-local', value: due, 'aria-label': '截止时间',
              onChange: (e) => setDue(e.target.value),
            }),
            h('button', { type: 'button', className: 'dshcl-btn dshcl-btn-sm', onClick: () => setDue(quickDueValue(0)) }, '今天'),
            h('button', { type: 'button', className: 'dshcl-btn dshcl-btn-sm', onClick: () => setDue(quickDueValue(1)) }, '明天'),
          ) : null,
          scope.kind === 'session' ? h('label', { className: 'dshcl-opt', title: '勾选后，AI 会在本会话被唤醒并接着干活' },
            h('input', { type: 'checkbox', checked: wake, onChange: (e) => setWake(e.target.checked) }),
            '完成后唤醒 AI 继续',
          ) : null,
        ),
      )
    }

    // ---------------------------------------------------------------- task row

    function TaskRow(props) {
      const task = props.task
      const snap = props.snap
      const onNotice = props.onNotice
      const [busy, setBusy] = useState(false)
      const [editing, setEditing] = useState(false)
      const [etitle, setEtitle] = useState(task.title)
      const [enote, setEnote] = useState(task.note || '')
      const [epriority, setEpriority] = useState(task.priority || 'medium')
      const [edueOn, setEdueOn] = useState(typeof task.dueAtMs === 'number')
      const [edue, setEdue] = useState(typeof task.dueAtMs === 'number' ? toLocalInput(task.dueAtMs) : '')
      const [ewake, setEwake] = useState(!!task.wakeOnDone)

      function startEdit() {
        if (editing) { setEditing(false); return }
        setEtitle(task.title)
        setEnote(task.note || '')
        setEpriority(task.priority || 'medium')
        setEdueOn(typeof task.dueAtMs === 'number')
        setEdue(typeof task.dueAtMs === 'number' ? toLocalInput(task.dueAtMs) : defaultDueValue())
        setEwake(!!task.wakeOnDone)
        setEditing(true)
      }

      async function toggleDone() {
        if (busy) return
        setBusy(true)
        try {
          const want = !task.done
          const r = await apiRequest('/tasks/' + encodeURIComponent(task.id) + '/complete', { method: 'POST', body: { done: want } })
          await pull(true)
          if (want) {
            if (r && r.wake) onNotice('已完成「' + task.title + '」。稍后会在源会话唤醒 AI 继续。')
            else onNotice('已完成「' + task.title + '」。')
          } else {
            onNotice('已恢复为待办。')
          }
        } catch (err) {
          onNotice(String((err && err.message) || err), true)
        } finally {
          setBusy(false)
        }
      }

      async function remove() {
        if (busy) return
        setBusy(true)
        try {
          await apiRequest('/tasks/' + encodeURIComponent(task.id), { method: 'DELETE' })
          await pull(true)
          onNotice('已删除「' + task.title + '」。')
        } catch (err) {
          onNotice(String((err && err.message) || err), true)
        } finally {
          setBusy(false)
        }
      }

      async function save() {
        const text = etitle.trim()
        if (!text) { onNotice('任务标题不能为空。', true); return }
        setBusy(true)
        try {
          const patch = { title: text, note: enote.trim() || null, priority: epriority }
          if (edueOn) {
            const ms = edue ? new Date(edue).getTime() : NaN
            if (!Number.isFinite(ms)) throw new Error('截止时间无效')
            patch.dueAt = new Date(ms).toISOString()
          } else {
            patch.dueAt = null
          }
          if (task.sessionId) patch.wakeOnDone = ewake
          await apiRequest('/tasks/' + encodeURIComponent(task.id), { method: 'PATCH', body: patch })
          await pull(true)
          setEditing(false)
          onNotice('已保存修改。')
        } catch (err) {
          onNotice(String((err && err.message) || err), true)
        } finally {
          setBusy(false)
        }
      }

      const ws = workspaceOf(task, snap)
      const overdue = isOverdue(task)
      const wsId = task.workspaceId || (task.sessionId && snap.sessions[task.sessionId] ? snap.sessions[task.sessionId].workspaceId : null)
      const sessionExists = !!(task.sessionId && snap.sessions[task.sessionId] && snap.sessions[task.sessionId].exists !== false)

      const meta = []
      if (!task.done) meta.push(h('span', { key: 'prio', className: 'dshcl-chip dshcl-prio-' + task.priority }, prioLabel(task.priority) + '优先'))
      if (typeof task.dueAtMs === 'number') {
        meta.push(h('span', { key: 'due', className: 'dshcl-due' + (overdue ? ' dshcl-overdue' : '') },
          (overdue ? '已逾期 · ' : '截止 ') + formatDue(task.dueAtMs)))
      }
      if (task.sessionId) {
        const title = (ws ? ws.title + ' › ' : '') + sessionTitleOf(task, snap)
        meta.push(sessionExists
          ? h('button', {
              key: 'loc', type: 'button', className: 'dshcl-linkbtn', title: '跳转到这个任务所属的会话',
              onClick: () => { if (app && app.uiWorkspace) app.uiWorkspace.openSession(task.sessionId) },
            }, title)
          : h('span', { key: 'loc', className: 'dshcl-loc' }, title))
      } else if (wsId) {
        meta.push(h('span', { key: 'loc', className: 'dshcl-loc' }, ws ? ws.title : '已删除的分组'))
      }
      if (task.wakeOnDone && !task.done) meta.push(h('span', { key: 'wake', className: 'dshcl-wake', title: '这一条被勾选为完成后，会在源会话里唤醒 AI 继续' }, '完成后唤醒 AI'))
      if (task.done && task.wakeState && task.wakeState.status === 'sent') meta.push(h('span', { key: 'ws', className: 'dshcl-wake-ok' }, '已通知源会话继续'))
      if (task.done && task.wakeState && task.wakeState.status === 'failed') meta.push(h('span', { key: 'ws', className: 'dshcl-wake-bad', title: task.wakeState.message || '' }, '唤醒失败：' + (task.wakeState.message || '未知原因')))

      return h('div', { className: 'dshcl-task' + (task.done ? ' dshcl-task-done' : '') },
        h('button', {
          type: 'button', role: 'checkbox', 'aria-checked': task.done ? 'true' : 'false',
          'aria-label': (task.done ? '标记为未完成：' : '标记为已完成：') + task.title,
          className: 'dshcl-check' + (task.done ? ' dshcl-checked' : ''),
          disabled: busy, onClick: toggleDone,
        }, task.done ? '✓' : ''),
        editing
          ? h('div', { className: 'dshcl-editor' },
              h('input', { className: 'dshcl-input', value: etitle, 'aria-label': '标题', maxLength: 300, onChange: (e) => setEtitle(e.target.value) }),
              h('textarea', { className: 'dshcl-textarea', value: enote, 'aria-label': '备注', placeholder: '备注（可选）', onChange: (e) => setEnote(e.target.value) }),
              h('div', { className: 'dshcl-editrow' },
                h('label', { className: 'dshcl-opt' }, '优先级',
                  h('select', { className: 'dshcl-select', value: epriority, 'aria-label': '优先级', onChange: (e) => setEpriority(e.target.value) },
                    h('option', { value: 'high' }, '高'),
                    h('option', { value: 'medium' }, '中'),
                    h('option', { value: 'low' }, '低'),
                  ),
                ),
                h('label', { className: 'dshcl-opt' },
                  h('input', { type: 'checkbox', checked: edueOn, onChange: (e) => setEdueOn(e.target.checked) }),
                  '截止时间',
                ),
                edueOn ? h('input', { className: 'dshcl-input dshcl-date', type: 'datetime-local', value: edue, 'aria-label': '截止时间', onChange: (e) => setEdue(e.target.value) }) : null,
                task.sessionId ? h('label', { className: 'dshcl-opt' },
                  h('input', { type: 'checkbox', checked: ewake, onChange: (e) => setEwake(e.target.checked) }),
                  '完成后唤醒 AI',
                ) : null,
              ),
              h('div', { className: 'dshcl-editactions' },
                h('button', { type: 'button', className: 'dshcl-btn dshcl-btn-primary dshcl-btn-sm', disabled: busy, onClick: save }, busy ? '保存中…' : '保存'),
                h('button', { type: 'button', className: 'dshcl-btn dshcl-btn-sm', disabled: busy, onClick: () => setEditing(false) }, '取消'),
              ),
            )
          : h('div', { className: 'dshcl-taskmain' },
              h('div', { className: 'dshcl-tasktitle' }, task.title),
              task.note ? h('div', { className: 'dshcl-note' }, task.note) : null,
              meta.length ? h('div', { className: 'dshcl-meta' }, meta) : null,
            ),
        editing ? null : h('div', { className: 'dshcl-actions' },
          h('button', { type: 'button', className: 'dshcl-iconbtn', title: '编辑', 'aria-label': '编辑：' + task.title, onClick: startEdit }, '✎'),
          h('button', { type: 'button', className: 'dshcl-iconbtn', title: '删除', 'aria-label': '删除：' + task.title, onClick: remove }, '×'),
        ),
      )
    }

    // ------------------------------------------------------------ scoped list

    function ChecklistScoped(props) {
      const scope = props.scope
      const compact = !!props.compact
      const snap = useChecklist()
      const [notice, showNotice] = useNotice()
      const [showDone, setShowDone] = useState(false)

      const all = snap.tasks.filter((t) => inScope(t, scope, snap))
      const pending = sortPending(all.filter((t) => !t.done))
      const done = sortDone(all.filter((t) => t.done))

      return h('div', { className: 'dshcl-scoped' + (compact ? ' dshcl-scoped-compact' : '') },
        notice ? h('div', { role: 'status', className: 'dshcl-notice' + (notice.bad ? ' dshcl-notice-bad' : '') }, notice.text) : null,
        snap.error ? h('div', { role: 'status', className: 'dshcl-notice dshcl-notice-bad' }, '刷新清单失败：' + snap.error + '（正在自动重试）') : null,
        h(AddTaskForm, { scope, onNotice: showNotice }),
        !snap.loaded
          ? h('div', { className: 'dshcl-empty' }, '正在读取清单…')
          : pending.length === 0
            ? h('div', { className: 'dshcl-empty' }, all.length > 0
                ? '目前没有待处理的事。'
                : scope.kind === 'session'
                  ? '这个会话还没有待办。上面加一条，或者让 AI 把需要你做的事加进来。'
                  : scope.kind === 'workspace'
                    ? '这个分组里还没有待办。上面加一条，或者让 AI 把需要你做的事加进来。'
                    : '清单还是空的。上面加一条，或者让 AI 把需要你做的事加进来。')
            : h('div', { className: 'dshcl-list' },
                pending.map((t) => h(TaskRow, { key: t.id, task: t, snap, onNotice: showNotice })),
              ),
        done.length > 0
          ? h('div', { className: 'dshcl-done' },
              h('button', { type: 'button', className: 'dshcl-donetoggle', 'aria-expanded': showDone ? 'true' : 'false', onClick: () => setShowDone((v) => !v) },
                (showDone ? '▾ ' : '▸ ') + '已完成 ' + done.length + (showDone ? '（点我收起）' : '（点我展开）')),
              showDone ? h('div', { className: 'dshcl-list' }, done.map((t) => h(TaskRow, { key: t.id, task: t, snap, onNotice: showNotice }))) : null,
            )
          : null,
      )
    }

    // ------------------------------------------------------------- global page

    function ChecklistPage() {
      const snap = useChecklist()
      const scope = useScope()
      // A direct visit from the sidebar always starts with the full list. The
      // workspace context menu writes its scope before selecting this panel,
      // so that path opens already filtered.
      useEffect(() => () => { setScope({ kind: 'all' }) }, [])
      const scopeKey = scope.kind === 'workspace' ? 'workspace:' + scope.workspaceId : 'all'
      const pendingAll = snap.tasks.reduce((n, t) => n + (t.done ? 0 : 1), 0)
      const doneAll = snap.tasks.reduce((n, t) => n + (t.done ? 1 : 0), 0)

      const wsEntries = Object.keys(snap.workspaces || {}).map((id) => ({ id, title: snap.workspaces[id].title || id }))
      wsEntries.sort((a, b) => String(a.title).localeCompare(String(b.title)))
      const missingWs = scope.kind === 'workspace' && scope.workspaceId && !snap.workspaces[scope.workspaceId]

      const sub = scope.kind === 'workspace'
        ? ('「' + (snap.workspaces[scope.workspaceId] ? snap.workspaces[scope.workspaceId].title : (scope.title || '分组')) + '」清单 · 只显示这个分组里的任务')
        : ('还有 ' + pendingAll + ' 项要你处理 · 已完成 ' + doneAll + ' 项 · 所有分组都汇总在这里')

      return h('div', { className: 'dshcl-root dshcl-page' },
        h('style', null, CSS),
        h('div', { className: 'dshcl-wrap' },
          h('div', { className: 'dshcl-headrow' },
            h('div', null,
              h('h1', { className: 'dshcl-title' }, '待办清单'),
              h('p', { className: 'dshcl-sub' }, sub),
            ),
            h('div', { className: 'dshcl-scope' },
              h('span', null, '范围'),
              h('select', {
                className: 'dshcl-select', value: scopeKey, 'aria-label': '清单范围',
                onChange: (e) => {
                  const v = e.target.value
                  if (v === 'all') setScope({ kind: 'all' })
                  else setScope({ kind: 'workspace', workspaceId: v.slice('workspace:'.length) })
                },
              },
                h('option', { value: 'all' }, '全部'),
                wsEntries.map((w) => h('option', { key: w.id, value: 'workspace:' + w.id }, '分组：' + w.title)),
                missingWs ? h('option', { value: 'workspace:' + scope.workspaceId }, '分组：' + (scope.title || '已删除的分组')) : null,
              ),
            ),
          ),
          h(ChecklistScoped, { scope: scope.kind === 'workspace' ? { kind: 'workspace', workspaceId: scope.workspaceId } : { kind: 'all' } }),
          h('div', { className: 'dshcl-foot' },
            '勾选复选框就是完成；再点一次可以撤销。带“完成后唤醒 AI”的任务被勾选后，AI 会在它产生的源会话里收到消息并继续处理。',
            h('br'),
            'AI 可以用 checklist_add 往这里加任务，但它不能替你勾选完成。',
          ),
        ),
      )
    }

    // ------------------------------------------------------------- session tab

    function SessionChecklistTab(props) {
      const sessionId = props.sessionId
      return h('div', { className: 'dshcl-root dshcl-tabpage' },
        h('style', null, CSS),
        h('div', { className: 'dshcl-tabhead' },
          h(ChecklistGlyph, { size: 17 }),
          h('span', null, '本会话清单'),
        ),
        h('p', { className: 'dshcl-tabhint' }, '只显示归属这个会话的任务；在全局或分组清单里也能看到它们。'),
        h(ChecklistScoped, { scope: { kind: 'session', sessionId }, compact: true }),
      )
    }

    // ---------------------------------------------------------------- factory

    return {
      name: 'dsh-checklist',
      inject: ['slots', 'layout', 'sidebarRight', 'sidebarRightTabs', 'contextMenus', 'uiWorkspace'],
      apply(ctx) {
        app = ctx

        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register(
          { name: 'sidebar.panellist', id: 'checklist', order: 40, label: () => '待办清单' },
          PanelIcon,
        ))

        ctx.slots.inject('sidebar.panellist.trailing', () => ctx.slots.register(
          { name: 'sidebar.panellist.trailing', id: 'checklist', order: 40 },
          TrailingBadge,
        ))

        ctx.slots.inject('main', () => ctx.slots.register(
          { name: 'main', key: 'checklist' },
          ChecklistPage,
        ))

        ctx.slots.inject('conversation.input.left', () => ctx.slots.register(
          { name: 'conversation.input.left', id: 'checklist', order: 25 },
          ComposerButton,
        ))

        ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
          { name: 'sidebar.right.pane.tab', key: CHECK_ID },
          SessionChecklistTab,
        ))

        ctx.effect(() => ctx.sidebarRightTabs.register({
          id: CHECK_ID,
          kind: CHECK_KIND,
          title: () => '清单',
          guide: [{
            id: 'dsh-checklist-session',
            order: 30,
            title: () => '待办清单',
            description: () => '只显示这个会话的待办，以及需要你处理的事',
          }],
        }))

        ctx.effect(() => ctx.contextMenus.register({
          id: 'dsh-checklist-workspace',
          target: 'workspace',
          order: 900,
          resolve(target) {
            return [{
              id: 'open-workspace-checklist',
              label: '查看工作区清单',
              run() {
                try {
                  setScope({ kind: 'workspace', workspaceId: target.workspaceId, title: target.displayTitle })
                  ctx.layout.selectPanel('checklist')
                } catch (err) {
                  console.error('[dsh-checklist] open workspace checklist failed', String((err && (err.stack || err.message)) || err))
                }
              },
            }]
          },
        }))
      },
    }
  },
})
