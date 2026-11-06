/**
 * 会话索引：从磁盘列出**这个项目里所有历史对话**（不只是当前在跑的）。
 *
 * DSH 把每个会话的投影缓存写在
 *   `<DSH_HOME>/storages/session_projcache/sessions/session-<uuid>.json`
 * 里面已经有现成的标题（`record.rows.title.val`）和第一句用户消息
 * （`record.rows.titleInput.val.first.text`），所以不用去解析对话内容。
 *
 * 本模块只读文件、只做整理，方便单测。
 *
 * @module dsh-feishu-notify/session-index
 */
import fs from 'node:fs'
import path from 'node:path'

/** 默认最多列多少个会话。 */
export const DEFAULT_LIMIT = 50

/**
 * 从一份投影缓存里抽出「标题 / 第一句用户消息 / 工作目录 / 创建时间」。
 * @param data - 解析后的 JSON。
 * @returns `{ title, cwd, createdAt, model }`；拿不到就返回空串/undefined。
 */
export function readSessionMeta(data) {
  const rows = data?.record?.rows ?? {}
  const identity = data?.record?.identity ?? {}
  const title = typeof rows?.title?.val === 'string' ? rows.title.val.trim() : ''
  const firstMessage = typeof rows?.titleInput?.val?.first?.text === 'string'
    ? rows.titleInput.val.first.text.trim()
    : ''
  const lastUsed = rows?.modelSelection?.val?.lastUsed
  const model = lastUsed !== null && typeof lastUsed === 'object' && typeof lastUsed?.provider === 'string' && typeof lastUsed?.model === 'string'
    ? {
        provider: lastUsed.provider,
        model: lastUsed.model,
        ...(typeof lastUsed.reasoningEffort === 'string' ? { reasoningEffort: lastUsed.reasoningEffort } : {}),
      }
    : undefined
  return {
    title: title !== '' ? title : firstMessage,
    cwd: typeof identity.cwd === 'string' ? identity.cwd : '',
    createdAt: Number.isFinite(Number(identity.createdAt)) ? Number(identity.createdAt) : 0,
    model,
  }
}

/**
 * 读某个会话上次用的模型（唤醒休眠会话时必须带上，否则 prompt 里的
 * `{{model}}` 没有值，整轮直接失败）。
 * @param options - dir / id。
 * @returns `{ provider, model, reasoningEffort? }` 或 undefined。
 */
export function readSessionModel({ dir, id } = {}) {
  if (typeof dir !== 'string' || dir === '' || typeof id !== 'string' || id === '') return undefined
  const padded = id.startsWith('session-') ? id : `session-${id}`
  try {
    const data = JSON.parse(fs.readFileSync(path.join(dir, `${padded}.json`), 'utf8'))
    return readSessionMeta(data).model
  } catch {
    return undefined
  }
}

/**
 * 读「已归档」的会话 id（`<DSH_HOME>/storages/workspace.json`）。
 * 归档清单里的 id 有的带 `session-` 前缀有的不带，统一去掉前缀再比。
 * @param file - workspace.json 路径。
 * @returns 归一化后的 id 集合（去掉 `session-`）。
 */
export function readArchivedIds(file) {
  const out = new Set()
  if (typeof file !== 'string' || file === '') return out
  let data
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return out
  }
  const ids = data?.global?.archivedSessionIds
  if (!Array.isArray(ids)) return out
  for (const id of ids) {
    if (typeof id === 'string' && id !== '') out.add(normalizeSessionId(id))
  }
  return out
}

/** 去掉 `session-` 前缀，方便两种写法互相比。 */
export function normalizeSessionId(id) {
  const value = String(id ?? '')
  return value.startsWith('session-') ? value.slice('session-'.length) : value
}

/**
 * 读工作区分组（`workspace.json` 的 `tables.workspaces`）。
 * 每个工作区带 `path` / `title` / `sessionIds`，就是左侧栏的分组。
 * @param file - workspace.json 路径。
 * @returns `[{ id, path, title, sessionIds }]`。
 */
export function readWorkspaces(file) {
  if (typeof file !== 'string' || file === '') return []
  let data
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return []
  }
  const table = data?.tables?.workspaces
  if (table === null || typeof table !== 'object') return []
  return Object.entries(table).map(([id, value]) => ({
    id,
    path: typeof value?.path === 'string' ? value.path : '',
    title: typeof value?.title === 'string' ? value.title : '',
    sessionIds: Array.isArray(value?.sessionIds) ? value.sessionIds.filter((item) => typeof item === 'string') : [],
  }))
}

/**
 * 找「当前这个项目对应的那个工作区」。
 * @param workspaces - `readWorkspaces()` 的结果。
 * @param options - cwd（项目目录）/ sessionId（用来反查）。
 * @returns 工作区或 undefined。
 */
export function pickWorkspace(workspaces, { cwd, sessionId } = {}) {
  const list = Array.isArray(workspaces) ? workspaces : []
  const wantedSession = typeof sessionId === 'string' && sessionId !== '' ? normalizeSessionId(sessionId) : ''
  if (wantedSession !== '') {
    const bySession = list.find((item) => item.sessionIds.some((id) => normalizeSessionId(id) === wantedSession))
    if (bySession !== undefined) return bySession
  }
  const wantedPath = typeof cwd === 'string' && cwd !== '' ? path.resolve(cwd).toLowerCase() : ''
  if (wantedPath !== '') {
    return list.find((item) => item.path !== '' && path.resolve(item.path).toLowerCase() === wantedPath)
  }
  return undefined
}

/**
 * 列出目录里的所有会话。
 * @param options - dir / limit / cwd（只保留这个目录下的）/ exclude（要跳过的 id 集合）。
 * @returns `[{ id, title, cwd, updatedAt }]`，按更新时间倒序。
 */
export function listSessionIndex({ dir, limit = DEFAULT_LIMIT, cwd, excludeIds } = {}) {
  if (typeof dir !== 'string' || dir === '') return []
  let names
  try {
    names = fs.readdirSync(dir)
  } catch {
    return []
  }
  const wanted = typeof cwd === 'string' && cwd !== '' ? path.resolve(cwd).toLowerCase() : ''
  const exclude = excludeIds instanceof Set ? excludeIds : new Set()
  const sessions = []
  for (const name of names) {
    if (!name.startsWith('session-') || !name.endsWith('.json')) continue
    const id = name.slice(0, -'.json'.length)
    if (exclude.has(normalizeSessionId(id))) continue
    const full = path.join(dir, name)
    let data
    let stat
    try {
      stat = fs.statSync(full)
      data = JSON.parse(fs.readFileSync(full, 'utf8'))
    } catch {
      continue
    }
    const meta = readSessionMeta(data)
    if (wanted !== '' && meta.cwd !== '' && path.resolve(meta.cwd).toLowerCase() !== wanted) continue
    sessions.push({
      id,
      title: meta.title,
      cwd: meta.cwd,
      updatedAt: stat.mtimeMs,
      createdAt: meta.createdAt,
    })
  }
  return sessions.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, Math.max(1, limit))
}