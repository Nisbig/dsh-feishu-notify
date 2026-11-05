/**
 * 「在飞书里直接批准」——把 DSH 的工具审批搬到手机上。
 *
 * 原理（都是宿主给的正式扩展点，不是 hack）：
 * - 宿主广播瀑布事件 `approval/request`，监听器可以**扣住**请求，等用户决定后返回
 *   `'allowed-once' | 'rejected' | 'cancelled' | 'unavailable'`；调 `next()` 表示交还给 GUI。
 * - 飞书侧用交互卡片按钮，回调走长连接（`card.action.trigger`），不需要公网。
 * - 按钮点不动时还能用文字回（`允许` / `拒绝`），复用已有的入站指令链路。
 *
 * 本模块只放**纯逻辑**（待决登记、回复解析、卡片拼装），不碰网络与 DSH 服务，方便单测。
 *
 * @module dsh-feishu-notify/interactions
 */

/** 默认等待时长（毫秒）。超时后交还 GUI，绝不会把 agent 卡死。 */
export const DEFAULT_APPROVAL_TIMEOUT_MS = 60_000

/** 同时挂起的审批上限（正常一轮只会有一个，留点余量）。 */
export const MAX_PENDING = 5

/** 允许类回复。`允许 2` 可指定第 2 个待决项。 */
const ALLOW_REPLY = /^(?:允许|同意|可以|好|行|准|ok|yes|y|allow|approve)\s*(\d{0,2})$/i

/** 拒绝类回复。 */
const DENY_REPLY = /^(?:拒绝|不同意|不行|不许|no|n|deny|reject)\s*(\d{0,2})$/i

/**
 * 把一条文字回复解析成审批动作。
 * @param text - 用户在飞书里打的话。
 * @returns `{ outcome, index? }` 或 undefined（不是审批回复）。
 */
export function parseApprovalReply(text) {
  if (typeof text !== 'string') return undefined
  const value = text.trim()
  if (value === '') return undefined
  // 单字符速记：1 = 允许，2 = 拒绝
  if (value === '1') return { outcome: 'allowed-once' }
  if (value === '2') return { outcome: 'rejected' }
  const allow = value.match(ALLOW_REPLY)
  if (allow !== null) {
    const index = allow[1] === '' ? undefined : Number(allow[1])
    return { outcome: 'allowed-once', ...(index === undefined ? {} : { index }) }
  }
  const deny = value.match(DENY_REPLY)
  if (deny !== null) {
    const index = deny[1] === '' ? undefined : Number(deny[1])
    return { outcome: 'rejected', ...(index === undefined ? {} : { index }) }
  }
  return undefined
}

/**
 * 判断点击/回复的人是否有权操作。
 * @param byUserId - 操作者 open_id。
 * @param allowedUserIds - 允许名单；为空表示不限制（由白名单那条链路保证）。
 */
export function mayDecide(byUserId, allowedUserIds) {
  if (!Array.isArray(allowedUserIds) || allowedUserIds.length === 0) return true
  return typeof byUserId === 'string' && allowedUserIds.includes(byUserId)
}

/**
 * 待决审批登记处。
 * `register()` 返回一个 promise，结果为 outcome 字符串；超时或取消时为 undefined（调用方应回落 `next()`）。
 * @param options - timeoutMs / maxPending / now。
 */
export function createApprovalHub({ timeoutMs = DEFAULT_APPROVAL_TIMEOUT_MS, maxPending = MAX_PENDING, now = () => Date.now() } = {}) {
  /** id → { id, index, entry, settle, timer } */
  const pending = new Map()
  let sequence = 0

  /** 让某个待决项落定（幂等）。 */
  function settle(id, outcome) {
    const record = pending.get(id)
    if (record === undefined) return undefined
    pending.delete(id)
    if (record.timer !== undefined) clearTimeout(record.timer)
    record.resolve(outcome)
    // 重排 index，保持「第 N 个」始终连续
    let index = 1
    for (const item of [...pending.values()].sort((a, b) => a.createdAt - b.createdAt)) item.index = index++
    return record
  }

  return {
    /** 当前挂起数量。 */
    get size() {
      return pending.size
    },
    /**
     * 登记一次待决审批。
     * @param entry - `{ id, toolName, reason, cwd, project, sessionId, chatId }`。
     * @returns `{ id, index, promise, timeoutMs }`；已满时返回 undefined。
     */
    register(entry) {
      if (pending.size >= maxPending) return undefined
      const id = String(entry.id)
      if (pending.has(id)) return undefined
      sequence += 1
      let resolve
      const promise = new Promise((done) => { resolve = done })
      const record = {
        id,
        index: pending.size + 1,
        createdAt: now(),
        toolName: entry.toolName ?? '',
        reason: entry.reason ?? '',
        cwd: entry.cwd ?? '',
        project: entry.project ?? '',
        sessionId: entry.sessionId ?? '',
        chatId: entry.chatId ?? '',
        resolve,
        timer: undefined,
      }
      record.timer = setTimeout(() => settle(id, undefined), Math.max(1000, timeoutMs))
      if (typeof record.timer.unref === 'function') record.timer.unref()
      pending.set(id, record)
      return { id, index: record.index, promise, timeoutMs: Math.max(1000, timeoutMs) }
    },
    /**
     * 按 id 落定（卡片按钮走这条）。
     * @param options - byUserId / allowedUserIds。
     * @returns `{ ok, outcome?, reason? }`
     */
    resolveById(id, outcome, { byUserId, allowedUserIds } = {}) {
      if (!mayDecide(byUserId, allowedUserIds)) return { ok: false, reason: 'not-allowed' }
      if (!pending.has(String(id))) return { ok: false, reason: 'unknown' }
      const record = settle(String(id), outcome)
      return {
        ok: true,
        outcome,
        index: record?.index,
        toolName: record?.toolName ?? '',
        project: record?.project ?? '',
      }
    },
    /**
     * 放弃等待（发送失败 / turn 被中止时用），promise 解析为 undefined，调用方回落 `next()`。
     * @param id - 待决 id。
     */
    abandon(id) {
      const record = pending.get(String(id))
      if (record === undefined) return false
      settle(String(id), undefined)
      return true
    },
    /**
     * 按文字回复落定（文本兜底走这条）。
     * @param options - byUserId / allowedUserIds。
     * @returns `{ ok, outcome?, reason? }`
     */
    resolveByText(text, { byUserId, allowedUserIds } = {}) {
      const action = parseApprovalReply(text)
      if (action === undefined) return undefined
      if (!mayDecide(byUserId, allowedUserIds)) return { ok: false, reason: 'not-allowed' }
      if (pending.size === 0) return { ok: false, reason: 'none' }
      const all = [...pending.values()].sort((a, b) => a.createdAt - b.createdAt)
      const target = action.index === undefined ? all[all.length - 1] : all[action.index - 1]
      if (target === undefined) return { ok: false, reason: 'bad-index' }
      settle(target.id, action.outcome)
      return { ok: true, outcome: action.outcome, id: target.id, index: target.index }
    },
    /** 列出当前待决（配置页/调试用）。 */
    list() {
      return [...pending.values()].sort((a, b) => a.createdAt - b.createdAt).map((record) => ({
        id: record.id, index: record.index, toolName: record.toolName, project: record.project, createdAt: record.createdAt,
      }))
    },
    /** 全部取消（插件卸载时调用，避免 promise 永远挂着）。 */
    cancelAll() {
      for (const id of [...pending.keys()]) settle(id, undefined)
    },
  }
}

/**
 * 拼「等待你批准」卡片（带按钮）。
 * @param options - pending、timeoutMs、titlePrefix。
 */
export function approvalCard({ pending, timeoutMs = DEFAULT_APPROVAL_TIMEOUT_MS, titlePrefix = 'DSH' }) {
  const lines = []
  if (pending.toolName) lines.push(`**工具**：\`${pending.toolName}\``)
  if (pending.project) lines.push(`**项目**：${pending.project}`)
  if (pending.reason) lines.push(`**原因**：${pending.reason}`)
  if (pending.cwd) lines.push(`**目录**：\`${pending.cwd}\``)
  const seconds = Math.round(Math.max(1000, timeoutMs) / 1000)
  return {
    msg_type: 'interactive',
    card: {
      config: { wide_screen_mode: true, update_multi: true },
      header: { template: 'orange', title: { tag: 'plain_text', content: `${titlePrefix} · 🔐 等待你批准` } },
      elements: [
        { tag: 'div', text: { tag: 'lark_md', content: lines.join('\n') } },
        {
          tag: 'action',
          actions: [
            {
              tag: 'button',
              text: { tag: 'plain_text', content: '✅ 允许一次' },
              type: 'primary',
              value: { kind: 'approval', id: String(pending.id), outcome: 'allowed-once' },
            },
            {
              tag: 'button',
              text: { tag: 'plain_text', content: '❌ 拒绝' },
              type: 'danger',
              value: { kind: 'approval', id: String(pending.id), outcome: 'rejected' },
            },
          ],
        },
        {
          tag: 'note',
          elements: [{ tag: 'plain_text', content: `点按钮即可；也可以在飞书回复「允许」或「拒绝」。${seconds} 秒内有效，超时自动回到电脑上处理。` }],
        },
      ],
    },
  }
}

/**
 * 点完按钮后把卡片改成只读的结果卡（飞书支持在回调里直接更新）。
 * @param options - pending、outcome、byUserId。
 */
export function approvalResultCard({ pending, outcome, byUserId = '' }) {
  const label = outcome === 'allowed-once'
    ? '✅ 已允许（仅这一次）'
    : outcome === 'rejected'
      ? '❌ 已拒绝'
      : '⌛ 已失效'
  const lines = []
  if (pending.toolName) lines.push(`**工具**：\`${pending.toolName}\``)
  if (pending.project) lines.push(`**项目**：${pending.project}`)
  lines.push(`**结果**：${label}${byUserId ? `（by ${byUserId}）` : ''}`)
  return {
    config: { wide_screen_mode: true, update_multi: true },
    header: { template: outcome === 'allowed-once' ? 'green' : 'red', title: { tag: 'plain_text', content: `DSH · ${label}` } },
    elements: [{ tag: 'div', text: { tag: 'lark_md', content: lines.join('\n') } }],
  }
}