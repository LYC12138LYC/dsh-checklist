/**
 * dsh-checklist — Host half.
 *
 * One shared task store for the human's to-do list. The store is the single
 * source of truth; the global page, workspace scope and session scope are
 * just filters over the same records. The human is the only one who can
 * tick a task; the agent can add and update tasks via tools.
 */
import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'

export const name = 'dsh-checklist'
export const inject = ['tools', 'webServer', 'sessionController', 'workspaceRegistry', 'sessionQuery']

const API_PREFIX = '/api/checklist'
const PRIORITIES = ['high', 'medium', 'low']
const MAX_BODY = 64 * 1024
const WAKE_DEBOUNCE_MS = 900

class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function nowMs() {
  return Date.now()
}

function dataPath() {
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  return path.join(home, 'checklist', 'data.json')
}

function emptyState() {
  return { version: 1, nextId: 1, tasks: [] }
}

function normalizeState(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.tasks)) return emptyState()
  const state = { version: 1, nextId: Number.isInteger(raw.nextId) ? raw.nextId : 1, tasks: raw.tasks.filter((t) => t && typeof t.id === 'string') }
  for (const t of state.tasks) {
    if (!PRIORITIES.includes(t.priority)) t.priority = 'medium'
    if (t.dueAt !== null && t.dueAt !== undefined && !Number.isFinite(t.dueAt)) t.dueAt = null
    if (t.dueAt === undefined) t.dueAt = null
    if (typeof t.done !== 'boolean') t.done = false
    t.note = typeof t.note === 'string' && t.note ? t.note : null
    t.doneNote = typeof t.doneNote === 'string' && t.doneNote ? t.doneNote : null
    t.workspaceId = typeof t.workspaceId === 'string' && t.workspaceId ? t.workspaceId : null
    t.sessionId = typeof t.sessionId === 'string' && t.sessionId ? t.sessionId : null
    t.wakeOnDone = t.wakeOnDone === true
    t.wakeState = t.wakeState && typeof t.wakeState === 'object' ? t.wakeState : null
    if (typeof t.createdAt !== 'number') t.createdAt = nowMs()
    if (typeof t.updatedAt !== 'number') t.updatedAt = t.createdAt
    t.doneAt = typeof t.doneAt === 'number' ? t.doneAt : null
  }
  // Never hand out an id that is already in use.
  const maxId = state.tasks.reduce((m, t) => {
    const n = Number(String(t.id).replace(/^t/, ''))
    return Number.isFinite(n) ? Math.max(m, n) : m
  }, 0)
  state.nextId = Math.max(state.nextId, maxId + 1)
  return state
}

function stringField(value, label, max = 300, { required = false } = {}) {
  if (value === undefined || value === null) {
    if (required) throw new HttpError(400, `${label}不能为空`)
    return null
  }
  if (typeof value !== 'string') throw new HttpError(400, `${label}必须是文本`)
  const text = value.trim()
  if (required && !text) throw new HttpError(400, `${label}不能为空`)
  if (text.length > max) throw new HttpError(400, `${label}过长（最多 ${max} 个字符）`)
  return text || null
}

function parsePriority(value, fallback = 'medium') {
  if (value === undefined || value === null || value === '') return fallback
  if (!PRIORITIES.includes(value)) throw new HttpError(400, '优先级只能是 high、medium 或 low')
  return value
}

function parseDue(value) {
  if (value === undefined || value === null || value === '') return null
  let ms
  if (typeof value === 'number') ms = value
  else if (typeof value === 'string') ms = Date.parse(value)
  else throw new HttpError(400, '时间格式无法识别')
  if (!Number.isFinite(ms)) throw new HttpError(400, '时间格式无法识别，请传 ISO 8601 时间')
  const min = Date.UTC(2000, 0, 1)
  const max = Date.UTC(2100, 0, 1)
  if (ms < min || ms > max) throw new HttpError(400, '时间超出合理范围')
  return Math.round(ms)
}

function isoOrNull(ms) {
  return typeof ms === 'number' ? new Date(ms).toISOString() : null
}

function publicTask(t) {
  return {
    id: t.id,
    title: t.title,
    note: t.note ?? null,
    priority: t.priority,
    dueAt: isoOrNull(t.dueAt),
    dueAtMs: t.dueAt ?? null,
    done: t.done === true,
    doneAt: isoOrNull(t.doneAt),
    doneNote: t.doneNote ?? null,
    createdAt: isoOrNull(t.createdAt),
    updatedAt: isoOrNull(t.updatedAt),
    workspaceId: t.workspaceId ?? null,
    sessionId: t.sessionId ?? null,
    wakeOnDone: t.wakeOnDone === true,
    wakeState: t.wakeState ?? null,
  }
}

export function apply(ctx) {
  const file = dataPath()
  let state = null
  let chain = Promise.resolve()
  let disposed = false
  /** sessionId -> { ids:Set, timer:Timeout } */
  const wakeQueue = new Map()

  // ---------------------------------------------------------------- storage

  async function loadState() {
    try {
      const raw = await fs.readFile(file, 'utf8')
      return normalizeState(JSON.parse(raw))
    } catch (err) {
      if (err && err.code === 'ENOENT') return emptyState()
      // A damaged store must not brick the whole plugin. Keep the bad file
      // for inspection and start from an empty list.
      try {
        await fs.rename(file, `${file}.corrupt-${Date.now()}`)
      } catch {}
      console.warn('[dsh-checklist] data file was unreadable, starting with an empty list:', err?.message ?? err)
      return emptyState()
    }
  }

  async function saveState() {
    await fs.mkdir(path.dirname(file), { recursive: true })
    const tmp = `${file}.tmp-${process.pid}`
    await fs.writeFile(tmp, JSON.stringify(state, null, 2), 'utf8')
    await fs.rename(tmp, file)
  }

  async function getState() {
    if (!state) state = await loadState()
    return state
  }

  /** Serialize every write; the task store has no other writer. */
  function mutate(fn) {
    const run = chain.then(async () => {
      const s = await getState()
      const out = await fn(s)
      await saveState()
      return out
    })
    chain = run.catch(() => {})
    return run
  }

  // ------------------------------------------------------------- scope helpers

  function listWorkspaces() {
    try {
      return ctx.workspaceRegistry.list()
    } catch {
      return []
    }
  }

  function workspaceIdForSession(sessionId) {
    if (!sessionId) return null
    for (const w of listWorkspaces()) {
      try {
        if (w.sessionIds.includes(sessionId)) return w.id
      } catch {}
    }
    return null
  }

  // ------------------------------------------------------------- core operations

  async function createTask(input) {
    const title = stringField(input?.title, '任务标题', 300, { required: true })
    const note = stringField(input?.note, '备注', 5000)
    const priority = parsePriority(input?.priority)
    const dueAt = parseDue(input?.dueAt)
    let sessionId = stringField(input?.sessionId, '会话', 200)
    let workspaceId = stringField(input?.workspaceId, '分组', 200)
    if (sessionId && !workspaceId) workspaceId = workspaceIdForSession(sessionId)
    const wakeOnDone = input?.wakeOnDone === true || input?.waitForMe === true
    const task = await mutate((s) => {
      const createdAt = nowMs()
      const t = {
        id: `t${s.nextId++}`,
        title,
        note,
        priority,
        dueAt,
        done: false,
        doneAt: null,
        doneNote: null,
        createdAt,
        updatedAt: createdAt,
        workspaceId,
        sessionId,
        wakeOnDone: wakeOnDone && !!sessionId,
        wakeState: null,
      }
      s.tasks.push(t)
      return { ...t }
    })
    return task
  }

  async function updateTask(id, patch) {
    if (!patch || typeof patch !== 'object') throw new HttpError(400, '缺少要修改的字段')
    const updated = await mutate((s) => {
      const t = s.tasks.find((x) => x.id === id)
      if (!t) throw new HttpError(404, '任务不存在或已被删除')
      if ('title' in patch) t.title = stringField(patch.title, '任务标题', 300, { required: true })
      if ('note' in patch) t.note = stringField(patch.note, '备注', 5000)
      if ('priority' in patch) t.priority = parsePriority(patch.priority, t.priority)
      if ('dueAt' in patch) t.dueAt = parseDue(patch.dueAt)
      if ('sessionId' in patch) t.sessionId = stringField(patch.sessionId, '会话', 200)
      if ('workspaceId' in patch) t.workspaceId = stringField(patch.workspaceId, '分组', 200)
      if (t.sessionId && !t.workspaceId) t.workspaceId = workspaceIdForSession(t.sessionId)
      if ('wakeOnDone' in patch) t.wakeOnDone = patch.wakeOnDone === true && !!t.sessionId
      t.updatedAt = nowMs()
      return { ...t }
    })
    return updated
  }

  async function completeTask(id, done, note) {
    const want = done === true
    let unchanged = false
    let taskBefore = null
    const result = await mutate((s) => {
      const t = s.tasks.find((x) => x.id === id)
      if (!t) throw new HttpError(404, '任务不存在或已被删除')
      taskBefore = { ...t }
      if (t.done === want) {
        unchanged = true
        return { ...t }
      }
      t.done = want
      t.doneAt = want ? nowMs() : null
      t.doneNote = want ? stringField(note, '完成备注', 1000) : null
      t.wakeState = null
      t.updatedAt = nowMs()
      return { ...t }
    })
    const shouldWake = !unchanged && want && taskBefore?.wakeOnDone && taskBefore?.sessionId
    if (shouldWake) scheduleWake(taskBefore.sessionId, id)
    return { task: result, wake: shouldWake ? { status: 'queued' } : null }
  }

  async function deleteTask(id) {
    return mutate((s) => {
      const i = s.tasks.findIndex((x) => x.id === id)
      if (i < 0) throw new HttpError(404, '任务不存在或已被删除')
      s.tasks.splice(i, 1)
      return { ok: true }
    })
  }

  // ------------------------------------------------------------- waking the AI

  function buildWakeMessage(tasks) {
    const lines = tasks.map((t) => {
      const note = t.doneNote ? `（用户备注：${t.doneNote}）` : ''
      return `- ${t.id}「${t.title}」${note}`
    })
    return [
      '【待办清单】用户刚勾选完成了下面这些任务：',
      ...lines,
      '',
      '请据此继续你之前等待这些事项的工作。若现在没有可继续的内容，简短确认即可，不要重复已完成的工作；如果还需要用户做别的事，请用 checklist_add 添加新的待办。',
    ].join('\n')
  }

  function scheduleWake(sessionId, taskId) {
    if (disposed) return
    let q = wakeQueue.get(sessionId)
    if (!q) {
      q = { ids: new Set(), timer: null }
      wakeQueue.set(sessionId, q)
    }
    q.ids.add(taskId)
    if (q.timer) clearTimeout(q.timer)
    q.timer = setTimeout(() => {
      q.timer = null
      flushWake(sessionId).catch((err) => {
        console.warn('[dsh-checklist] wake failed:', err?.message ?? err)
      })
    }, WAKE_DEBOUNCE_MS)
  }

  async function flushWake(sessionId) {
    const q = wakeQueue.get(sessionId)
    if (!q) return
    wakeQueue.delete(sessionId)
    const s = await getState()
    const tasks = [...q.ids]
      .map((id) => s.tasks.find((t) => t.id === id))
      .filter((t) => t && t.done && t.wakeOnDone && t.sessionId === sessionId)
    if (tasks.length === 0) return

    let failure = null
    try {
      // An archived session would end its turn blocked; lift that first.
      if (typeof ctx.workspaceRegistry?.unarchiveSession === 'function') {
        await ctx.workspaceRegistry.unarchiveSession(sessionId)
      }
      const controller = ctx.sessionController
      if (!controller || typeof controller.prompt !== 'function') {
        throw new Error('会话控制器不可用，无法唤醒源会话')
      }
      await controller.prompt(
        {
          requestId: randomUUID(),
          sessionId,
          mode: 'queue',
          content: [{ type: 'text', text: buildWakeMessage(tasks) }],
        },
        AbortSignal.timeout(30000),
      )
    } catch (err) {
      failure = err
    }

    const at = nowMs()
    const ids = new Set(tasks.map((t) => t.id))
    try {
      await mutate((st) => {
        for (const t of st.tasks) {
          if (!ids.has(t.id)) continue
          t.wakeState = failure
            ? { status: 'failed', at, message: String(failure?.message ?? failure).slice(0, 500) }
            : { status: 'sent', at, message: null }
          t.updatedAt = at
        }
      })
    } catch (err) {
      console.warn('[dsh-checklist] could not record wake state:', err?.message ?? err)
    }
    if (failure) {
      console.warn('[dsh-checklist] could not wake source session', sessionId, ':', failure?.message ?? failure)
    }
  }

  // ------------------------------------------------------------- state for the UI

  async function stateForClient() {
    const s = await getState()
    const workspaces = {}
    const wsBySession = {}
    const archived = new Set()
    for (const w of listWorkspaces()) {
      workspaces[w.id] = { title: w.title }
      try {
        for (const id of w.sessionIds) wsBySession[id] = w.id
      } catch {}
    }
    try {
      for (const id of ctx.workspaceRegistry?.archivedSessionIds ?? []) archived.add(id)
    } catch {}

    const ids = [...new Set(s.tasks.map((t) => t.sessionId).filter(Boolean))]
    const titles = {}
    const found = new Set()
    if (ids.length > 0) {
      try {
        const results = await ctx.sessionQuery.readTitleSnapshots(ids, AbortSignal.timeout(4000))
        for (const r of results) {
          if (r && r.status === 'fulfilled') {
            titles[r.sessionId] = r.value?.title?.title ?? ''
            found.add(r.sessionId)
          }
        }
      } catch (err) {
        console.warn('[dsh-checklist] could not read session titles:', err?.message ?? err)
      }
    }
    const sessions = {}
    for (const id of ids) {
      sessions[id] = {
        title: titles[id] || null,
        workspaceId: wsBySession[id] ?? null,
        archived: archived.has(id),
        exists: found.has(id),
      }
    }
    return {
      tasks: s.tasks.map(publicTask),
      sessions,
      workspaces,
      now: nowMs(),
    }
  }

  // ------------------------------------------------------------- agent tools

  const addTool = {
    name: 'checklist_add',
    description:
      'Add one task to the HUMAN\'s shared to-do checklist (待办清单). Use it for things the human must do themselves ' +
      '(provide a key, log in, confirm, send a message, visit a page, etc.) or when the user asks to be reminded — ' +
      'NOT for your own working steps (use todo_write for those). Only the human can tick a task as done. ' +
      'The task is attached to this session and its workspace. With waitForMe=true (default), when the human ticks ' +
      'it you will be woken in THIS session with a message saying what they completed, so you can continue. ' +
      'Set waitForMe=false for record-only items. Keep the title short and written from the human\'s point of view.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Short imperative task title for the human.' },
        note: { type: 'string', description: 'Optional detail, link, or context for the human.' },
        priority: { type: 'string', enum: PRIORITIES, description: 'high, medium (default), or low.' },
        dueAt: { type: 'string', description: 'Optional ISO 8601 date-time with timezone, e.g. 2026-12-20T18:00:00+08:00. Omit for no time limit.' },
        waitForMe: { type: 'boolean', description: 'Default true: wake this session when the human completes the task. False for record-only tasks.' },
      },
      required: ['title'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render(args, value) {
        return [{ type: 'text', text: typeof value?.text === 'string' ? value.text : `已加入待办清单：${args?.title ?? ''}` }]
      },
    },
    async execute(args, exec) {
      const session = exec?.agent?.session
      if (!session || !session.id) throw new Error('该工具只能在带有会话的 Agent 中调用')
      const t = await createTask({
        title: args?.title,
        note: args?.note,
        priority: args?.priority,
        dueAt: args?.dueAt,
        sessionId: session.id,
        workspaceId: workspaceIdForSession(session.id),
        wakeOnDone: args?.waitForMe !== false,
      })
      const bits = [`已加入待办清单 ${t.id}「${t.title}」`, `优先级：${{ high: '高', medium: '中', low: '低' }[t.priority]}`]
      if (t.dueAt) bits.push(`截止：${new Date(t.dueAt).toISOString()}`)
      bits.push(t.wakeOnDone ? '用户勾选完成后会在本会话唤醒你继续。' : '仅记录，不唤醒。')
      return {
        id: t.id,
        title: t.title,
        priority: t.priority,
        dueAt: isoOrNull(t.dueAt),
        waitForMe: t.wakeOnDone,
        text: bits.join('；'),
      }
    },
  }

  const listTool = {
    name: 'checklist_list',
    description:
      'List tasks in the HUMAN\'s shared to-do checklist (待办清单). Returns unfinished tasks by default. ' +
      'Use it to see what is still waiting on the human before asking again, and to find ids for checklist_update.',
    parameters: {
      type: 'object',
      properties: {
        scope: { type: 'string', enum: ['all', 'session', 'workspace'], description: 'all (default), session (this session only), or workspace (this session\'s workspace only).' },
        includeDone: { type: 'boolean', description: 'Also return completed tasks (default false).' },
      },
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render(args, value) {
        const lines = Array.isArray(value?.tasks) ? value.tasks : []
        const text = lines.length === 0
          ? '待办清单里没有符合条件的任务。'
          : lines.map((t) => `- ${t.id}｜${t.done ? '已完成' : ({ high: '高', medium: '中', low: '低' }[t.priority] ?? t.priority)}｜${t.title}${t.dueAt ? `｜截止 ${t.dueAt}` : ''}${t.note ? `｜备注：${t.note}` : ''}`).join('\n')
        return [{ type: 'text', text }]
      },
    },
    async execute(args, exec) {
      const session = exec?.agent?.session
      if (!session || !session.id) throw new Error('该工具只能在带有会话的 Agent 中调用')
      const s = await getState()
      const scope = args?.scope ?? 'all'
      const includeDone = args?.includeDone === true
      const ws = workspaceIdForSession(session.id)
      const tasks = s.tasks.filter((t) => {
        if (!includeDone && t.done) return false
        if (scope === 'session') return t.sessionId === session.id
        if (scope === 'workspace') return t.workspaceId === ws || (ws !== null && t.sessionId === session.id)
        return true
      })
      const out = tasks
        .slice()
        .sort((a, b) => {
          if (a.done !== b.done) return a.done ? 1 : -1
          const rank = { high: 0, medium: 1, low: 2 }
          return (rank[a.priority] ?? 1) - (rank[b.priority] ?? 1) || (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity) || a.createdAt - b.createdAt
        })
        .map((t) => ({
          id: t.id,
          title: t.title,
          note: t.note ?? null,
          priority: t.priority,
          dueAt: isoOrNull(t.dueAt),
          done: t.done === true,
          waitForMe: t.wakeOnDone === true,
          sessionId: t.sessionId ?? null,
        }))
      return { total: out.length, tasks: out }
    },
  }

  const updateTool = {
    name: 'checklist_update',
    description:
      'Update a task in the HUMAN\'s shared to-do checklist (待办清单): change its title, note, priority, due time, or whether it wakes you. ' +
      'You cannot mark a task done — only the human can tick it. Use checklist_list first to find the task id.',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Task id from checklist_list or checklist_add.' },
        title: { type: 'string' },
        note: { type: 'string' },
        priority: { type: 'string', enum: PRIORITIES },
        dueAt: { type: 'string', description: 'New ISO 8601 due time.' },
        clearDue: { type: 'boolean', description: 'Remove the time limit.' },
        waitForMe: { type: 'boolean', description: 'Whether completing the task should wake this session.' },
      },
      required: ['id'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render(args, value) {
        return [{ type: 'text', text: typeof value?.text === 'string' ? value.text : `已更新待办 ${args?.id ?? ''}` }]
      },
    },
    async execute(args) {
      const patch = {}
      if ('title' in (args ?? {})) patch.title = args.title
      if ('note' in (args ?? {})) patch.note = args.note
      if ('priority' in (args ?? {})) patch.priority = args.priority
      if ('dueAt' in (args ?? {})) patch.dueAt = args.dueAt
      if (args?.clearDue === true) patch.dueAt = null
      if ('waitForMe' in (args ?? {})) patch.wakeOnDone = args.waitForMe === true
      const t = await updateTask(args?.id, patch)
      const bits = [`已更新待办 ${t.id}「${t.title}」`]
      bits.push(`优先级：${{ high: '高', medium: '中', low: '低' }[t.priority]}`)
      bits.push(t.dueAt ? `截止：${new Date(t.dueAt).toISOString()}` : '无时间限制')
      bits.push(t.wakeOnDone ? '完成后会唤醒源会话' : '完成后仅记录')
      return { id: t.id, title: t.title, priority: t.priority, dueAt: isoOrNull(t.dueAt), waitForMe: t.wakeOnDone, text: bits.join('；') }
    },
  }

  // ------------------------------------------------------------------ HTTP API

  function sendJson(res, status, body) {
    const payload = JSON.stringify(body)
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'content-length': Buffer.byteLength(payload),
    })
    res.end(payload)
  }

  function readJsonBody(req) {
    return new Promise((resolve, reject) => {
      const chunks = []
      let size = 0
      let failed = false
      req.on('data', (c) => {
        if (failed) return
        size += c.length
        if (size > MAX_BODY) {
          failed = true
          reject(new HttpError(413, '请求体过大'))
          return
        }
        chunks.push(c)
      })
      req.on('end', () => {
        if (failed) return
        try {
          const raw = Buffer.concat(chunks).toString('utf8')
          resolve(raw ? JSON.parse(raw) : {})
        } catch {
          reject(new HttpError(400, '请求体不是有效的 JSON'))
        }
      })
      req.on('error', reject)
    })
  }

  async function handleApi(req, res) {
    const url = new URL(req.url ?? '/', 'http://localhost')
    let sub = url.pathname.startsWith(API_PREFIX) ? url.pathname.slice(API_PREFIX.length) : ''
    if (!sub) sub = '/'
    if (sub.length > 1 && sub.endsWith('/')) sub = sub.slice(0, -1)
    const method = (req.method ?? 'GET').toUpperCase()

    try {
      if (method === 'GET' && (sub === '/' || sub === '/state')) {
        sendJson(res, 200, await stateForClient())
        return
      }
      if (method === 'POST' && sub === '/tasks') {
        const body = await readJsonBody(req)
        const t = await createTask(body)
        sendJson(res, 201, { task: publicTask(t) })
        return
      }
      const mComplete = sub.match(/^\/tasks\/([^/]+)\/complete$/)
      if (method === 'POST' && mComplete) {
        const id = decodeURIComponent(mComplete[1])
        const body = await readJsonBody(req)
        const result = await completeTask(id, body?.done === true, body?.note)
        sendJson(res, 200, { task: publicTask(result.task), wake: result.wake })
        return
      }
      const mTask = sub.match(/^\/tasks\/([^/]+)$/)
      if (mTask) {
        const id = decodeURIComponent(mTask[1])
        if (method === 'PATCH') {
          const body = await readJsonBody(req)
          const t = await updateTask(id, body)
          sendJson(res, 200, { task: publicTask(t) })
          return
        }
        if (method === 'DELETE') {
          await deleteTask(id)
          sendJson(res, 200, { ok: true })
          return
        }
      }
      sendJson(res, 404, { error: '没有这个清单接口' })
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500
      if (status >= 500) console.warn('[dsh-checklist] api error:', err)
      sendJson(res, status, { error: String(err?.message ?? err) })
    }
  }

  // ------------------------------------------------------------------- wiring

  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: API_PREFIX, handler: handleApi }))

  ctx.effect(() => ctx.tools.register(addTool))
  ctx.effect(() => ctx.tools.register(listTool))
  ctx.effect(() => ctx.tools.register(updateTool))

  ctx.effect(() => () => {
    disposed = true
    for (const q of wakeQueue.values()) {
      if (q.timer) clearTimeout(q.timer)
    }
    wakeQueue.clear()
  })

}
