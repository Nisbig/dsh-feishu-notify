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
 * @returns `{ title, cwd, createdAt }`；拿不到就返回空串/undefined。
 */
export function readSessionMeta(data) {
  const rows = data?.record?.rows ?? {}
  const identity = data?.record?.identity ?? {}
  const title = typeof rows?.title?.val === 'string' ? rows.title.val.trim() : ''
  const firstMessage = typeof rows?.titleInput?.val?.first?.text === 'string'
    ? rows.titleInput.val.first.text.trim()
    : ''
  return {
    title: title !== '' ? title : firstMessage,
    cwd: typeof identity.cwd === 'string' ? identity.cwd : '',
    createdAt: Number.isFinite(Number(identity.createdAt)) ? Number(identity.createdAt) : 0,
  }
}

/**
 * 列出目录里的所有会话。
 * @param options - dir / limit / cwd（只保留这个目录下的会话）。
 * @returns `[{ id, title, cwd, updatedAt }]`，按更新时间倒序。
 */
export function listSessionIndex({ dir, limit = DEFAULT_LIMIT, cwd } = {}) {
  if (typeof dir !== 'string' || dir === '') return []
  let names
  try {
    names = fs.readdirSync(dir)
  } catch {
    return []
  }
  const wanted = typeof cwd === 'string' && cwd !== '' ? path.resolve(cwd).toLowerCase() : ''
  const sessions = []
  for (const name of names) {
    if (!name.startsWith('session-') || !name.endsWith('.json')) continue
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
      id: name.slice(0, -'.json'.length),
      title: meta.title,
      cwd: meta.cwd,
      updatedAt: stat.mtimeMs,
      createdAt: meta.createdAt,
    })
  }
  return sessions.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, Math.max(1, limit))
}