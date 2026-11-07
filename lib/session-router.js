/**
 * 多任务路由：在飞书里把一句话发给**指定的那个会话**。
 *
 * 用法（在飞书里发）：
 *   `列表`               → 回一份编号清单（只列正在跑的会话）
 *   `2 帮我看下日志`      → 交给清单里的第 2 个
 *   `#2 帮我看下日志`     → 同上（带井号更清楚）
 *
 * 编号只在最近的清单快照里有效（默认 10 分钟），过期就重新发「列表」——
 * 因为会话会开开关关，编号必须绑定到发清单那一刻的顺序。
 *
 * 本模块只做解析与格式化，不碰 DSH 服务，方便单测。
 *
 * @module dsh-feishu-notify/session-router
 */

/** 请求清单的命令（中英文都认）。 */
const LIST_COMMANDS = new Set(['列表', '会话', '会话列表', 'ls', 'list', '/list', '/sessions', 'sessions'])

/** 要帮助的命令。 */
const HELP_COMMANDS = new Set(['帮助', 'help', '/help', '?', '？', '用法', '说明'])

/** 编号前缀：`2 xxx` 或 `#2 xxx`。 */
const ROUTE_PATTERN = /^(?:#|＃)?(\d{1,2})[\s、.。:：]+([\s\S]+)$/

/**
 * 解析一条飞书消息的意图。
 * @param text - 已去掉指令前缀的正文。
 * @returns `{ kind: 'list' }` / `{ kind: 'route', index, text }` / undefined。
 */
export function parseRoute(text) {
  if (typeof text !== 'string') return undefined
  const value = text.trim()
  if (value === '') return undefined
  if (LIST_COMMANDS.has(value.toLowerCase())) return { kind: 'list' }
  if (HELP_COMMANDS.has(value.toLowerCase())) return { kind: 'help' }
  const match = value.match(ROUTE_PATTERN)
  if (match === null) return undefined
  const index = Number(match[1])
  const rest = match[2].trim()
  if (!Number.isFinite(index) || index < 1 || rest === '') return undefined
  return { kind: 'route', index, text: rest }
}

/**
 * 把会话列表渲染成飞书里能看的清单。
 * @param sessions - `[{ id, label, status }]`。
 * @returns 纯文本（可直接当消息正文）。
 */
export function formatSessionList(sessions) {
  const list = Array.isArray(sessions) ? sessions : []
  if (list.length === 0) return '现在没有正在运行的会话。'
  const lines = ['可指定的会话（回复「编号 + 内容」即可指定）：']
  list.forEach((session, index) => {
    const label = session.label !== undefined && session.label !== '' ? session.label : session.id.slice(-6)
    const state = session.live === false
      ? '（未运行，会尝试唤醒）'
      : session.status !== undefined && session.status !== ''
        ? `（${session.status}）`
        : ''
    const hint = session.hint !== undefined && session.hint !== '' ? ` · ${session.hint}` : ''
    lines.push(`${index + 1}. ${label}${state}${hint}`)
  })
  lines.push('', '例：`2 帮我看下构建日志`')
  return lines.join('\n')
}

/**
 * 飞书里的「帮助」回执：一份能照着做的用法说明。
 * @param options - maxPerMinute（限流，用于提示）/ prefix（指令前缀，可选）。
 * @returns 纯文本。
 */
export function formatHelp({ maxPerMinute, prefix } = {}) {
  const lines = [
    '我可以这样用：',
    '',
    '【发指令】',
    '· 直接发一句话 → 交给默认会话（配置页里选的那个）',
    '· 发「列表」→ 收到正在跑的会话编号',
    '· 发「2 帮我跑测试」→ 只交给第 2 个会话（编号 10 分钟内有效）',
    '',
    '【审批】',
    '· 需要你批准时，会收到带「允许 / 拒绝」按钮的卡片，点一下就行',
    '· 也可以直接回「允许」或「拒绝」',
    '',
    '【提问】',
    '· 选择题：点按钮，或回编号（`1`、`3`），多选回 `1 3`',
    '· 想自己写答案：直接回一段文字，会当成自定义回答',
    '',
    '【其他】',
    '· 发「帮助」→ 就是这一份说明',
  ]
  if (typeof prefix === 'string' && prefix !== '') lines.push(`· 当前还要带前缀：${prefix} 列表`)
  if (typeof maxPerMinute === 'number' && maxPerMinute > 0) lines.push(`· 限流：每分钟最多 ${maxPerMinute} 条`)
  return lines.join('\n')
}

/**
 * 按编号在清单里取会话。
 * @param sessions - 当时的清单。
 * @param index - 1 起的编号。
 * @returns 会话对象或 undefined。
 */
export function resolveRoute(sessions, index) {
  const list = Array.isArray(sessions) ? sessions : []
  if (!Number.isFinite(index) || index < 1) return undefined
  return list[index - 1]
}

/**
 * 清单快照：记住「发清单那一刻」的顺序，10 分钟内有效。
 * @param options - ttlMs / now。
 */
export function createSessionRoster({ ttlMs = 10 * 60_000, now = () => Date.now() } = {}) {
  let snapshot
  return {
    /** 记下刚发出去的清单。 */
    remember(sessions) {
      snapshot = { sessions: Array.isArray(sessions) ? sessions.slice() : [], at: now() }
      return snapshot.sessions.length
    },
    /** 取回仍然有效的清单（过期返回 undefined）。 */
    current() {
      if (snapshot === undefined) return undefined
      if (now() - snapshot.at > ttlMs) return undefined
      return snapshot.sessions
    },
    /** 按编号取会话。 */
    pick(index) {
      const sessions = this.current()
      if (sessions === undefined) return undefined
      return resolveRoute(sessions, index)
    },
    /** 清空（卸载时）。 */
    clear() {
      snapshot = undefined
    },
  }
}