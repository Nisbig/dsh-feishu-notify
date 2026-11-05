/**
 * 飞书会话目录：让配置页用下拉框挑「群聊 / 单聊」，而不是手抄 chat_id。
 *
 * 两个来源：
 * 1. **机器人所在的群** —— `GET /open-apis/im/v1/chats`（需要 `im:chat:readonly`）；
 * 2. **最近给机器人发过消息的会话** —— 插件从入站事件里攒下来，落盘成 JSON。
 *    单聊没有「列出所有私聊」的接口，只能靠这一条路，所以两者都要有。
 *
 * 本模块只做数据整理与一次 HTTP 调用，不碰 DSH 的服务，方便单测。
 *
 * @module dsh-feishu-notify/chats
 */
import fs from 'node:fs'
import path from 'node:path'
import { tenantToken } from './channels/feishu.js'

/** 会话类型 → 中文标签。 */
export const CHAT_KIND_LABEL = { p2p: '单聊', group: '群聊' }

/** 目录里最多保留多少条（够用就行，别让 JSON 无限长）。 */
export const CHAT_STORE_LIMIT = 50

/**
 * 判断一条会话是单聊还是群聊。
 * 飞书不同接口给的字段名不一致，这里把见过的都认了。
 * @param item - 原始对象。
 * @returns `p2p` 或 `group`。
 */
export function chatKind(item) {
  const mode = String(item?.chat_mode ?? item?.chat_type ?? item?.type ?? '').toLowerCase()
  if (mode === 'p2p' || mode === 'single' || mode === 'private') return 'p2p'
  if (mode === 'group' || mode === 'topic' || mode === 'public' || mode === 'private_group') return 'group'
  // 拿不到类型时按群聊算：群聊是绝大多数用法，且只影响显示文案
  return 'group'
}

/**
 * 把任意来源的一条会话压成统一形状。
 * @param entry - `{ chatId|chat_id, name, kind|chat_mode, source }`。
 * @param options - `source` 默认值、`now` 时间戳。
 * @returns 归一化对象，`chatId` 为空时返回 undefined。
 */
export function normalizeChat(entry, { source = 'known', now = Date.now() } = {}) {
  const chatId = String(entry?.chatId ?? entry?.chat_id ?? '').trim()
  if (chatId === '') return undefined
  const name = String(entry?.name ?? entry?.chat_name ?? '').trim()
  return {
    chatId,
    name,
    kind: entry?.kind === 'p2p' || entry?.kind === 'group' ? entry.kind : chatKind(entry),
    source: String(entry?.source ?? source),
    lastSeen: Number.isFinite(Number(entry?.lastSeen)) ? Number(entry.lastSeen) : now,
  }
}

/**
 * 往目录里记一条会话（同 chatId 覆盖，保留最新的名字）。
 * @param list - 现有目录（不会被修改）。
 * @param entry - 要记的会话。
 * @param options - `now`、`limit`。
 * @returns 新的目录数组（最新在最前）。
 */
export function rememberChat(list, entry, { now = Date.now(), limit = CHAT_STORE_LIMIT } = {}) {
  const next = normalizeChat(entry, { now })
  if (next === undefined) return Array.isArray(list) ? list.slice() : []
  const kept = (Array.isArray(list) ? list : []).filter((item) => item?.chatId !== next.chatId)
  // 名字丢了就沿用旧的（比如从事件里只拿到 chat_id 的那次）
  const previous = (Array.isArray(list) ? list : []).find((item) => item?.chatId === next.chatId)
  if (next.name === '' && typeof previous?.name === 'string') next.name = previous.name
  if (next.source === 'inbound' && previous?.source === 'api' && next.name === '') next.source = previous.source
  return [next, ...kept].slice(0, Math.max(1, limit))
}

/**
 * 读取会话目录文件；不存在或坏了都返回空数组（目录丢了不该影响通知）。
 * @param file - JSON 文件路径。
 */
export function loadChatStore(file) {
  if (typeof file !== 'string' || file === '') return []
  try {
    if (!fs.existsSync(file)) return []
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    const items = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.chats) ? parsed.chats : []
    return items.map((item) => normalizeChat(item)).filter(Boolean)
  } catch {
    return []
  }
}

/**
 * 写回会话目录（失败静默：只是少个下拉候选而已）。
 * @param file - JSON 文件路径。
 * @param list - 目录数组。
 */
export function saveChatStore(file, list) {
  if (typeof file !== 'string' || file === '') return false
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, `${JSON.stringify({ version: 1, chats: list }, null, 2)}\n`, 'utf8')
    return true
  } catch {
    return false
  }
}

/**
 * 把飞书的接口错误翻成人话（权限没开是最常见的一种）。
 * @param error - 捕获到的错误。
 */
export function describeChatsError(error) {
  const text = String(error?.message ?? error)
  if (/99991672|41050|permission|access denied/i.test(text)) {
    return `${text}（需要在飞书开放平台给应用加「获取群组信息」im:chat:readonly 权限并发布版本）`
  }
  return text
}

/**
 * 查单个会话的详情（拿名字与 `chat_mode`，单聊也能查）。
 *
 * 用途：已经配在 `receiveChatIds` 里、但机器人还没跟它通过消息的会话，
 * 列表接口不会返回，靠这个补齐，让下拉里能正确显示「单聊 / 群聊」。
 * @param options - appId / appSecret / chatId / timeoutMs / fetchImpl。
 */
export async function getBotChat({ appId, appSecret, chatId, timeoutMs, fetchImpl }) {
  if (typeof appId !== 'string' || appId === '' || typeof appSecret !== 'string' || appSecret === '') {
    throw new Error('缺少 App ID / App Secret，无法读取会话详情')
  }
  const id = String(chatId ?? '').trim()
  if (id === '') throw new Error('缺少 chatId')
  const doFetch = fetchImpl ?? globalThis.fetch
  const token = await tenantToken(appId, appSecret, doFetch)
  const response = await doFetch(`https://open.feishu.cn/open-apis/im/v1/chats/${encodeURIComponent(id)}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(Number.isFinite(timeoutMs) ? Math.max(1000, timeoutMs) : 10_000),
  })
  const body = await response.json().catch(() => ({}))
  if (body.code !== 0) {
    const error = new Error(`code=${body.code} ${body.msg ?? ''}`.trim())
    error.code = body.code
    throw error
  }
  return normalizeChat({ ...(body.data ?? {}), chat_id: body.data?.chat_id ?? id, source: 'api' })
}

/**
 * 取一个会话的成员名字（单聊用它来显示「钟意」而不是 `oc_xxx`）。
 *
 * 机器人自己不会出现在成员列表里，所以单聊一般只返回对方一个人的名字。
 * @param options - appId / appSecret / chatId / timeoutMs / fetchImpl。
 * @returns `{ names, label }`；拿不到就返回空数组和空串。
 */
export async function listChatMembers({ appId, appSecret, chatId, timeoutMs, fetchImpl }) {
  const id = String(chatId ?? '').trim()
  if (id === '') return { names: [], label: '' }
  if (typeof appId !== 'string' || appId === '' || typeof appSecret !== 'string' || appSecret === '') {
    return { names: [], label: '' }
  }
  const doFetch = fetchImpl ?? globalThis.fetch
  const token = await tenantToken(appId, appSecret, doFetch)
  const query = new URLSearchParams({ member_id_type: 'open_id', page_size: '20' })
  const response = await doFetch(`https://open.feishu.cn/open-apis/im/v1/chats/${encodeURIComponent(id)}/members?${query.toString()}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(Number.isFinite(timeoutMs) ? Math.max(1000, timeoutMs) : 10_000),
  })
  const body = await response.json().catch(() => ({}))
  if (body.code !== 0) throw new Error(`code=${body.code} ${body.msg ?? ''}`.trim())
  const names = (Array.isArray(body.data?.items) ? body.data.items : [])
    .map((item) => (typeof item?.name === 'string' ? item.name.trim() : ''))
    .filter((name) => name !== '')
  return { names, label: names.slice(0, 3).join('、') }
}

/**
 * 拉取「机器人所在的群」。
 *
 * 注意：飞书没有「列出机器人全部单聊」的接口，单聊只能靠入站消息积累（见 `rememberChat`）。
 * @param options - appId / appSecret / timeoutMs / fetchImpl。
 * @returns `{ chats, complete }`，`chats` 已归一化。
 */
export async function listBotChats({ appId, appSecret, timeoutMs, fetchImpl }) {
  if (typeof appId !== 'string' || appId === '' || typeof appSecret !== 'string' || appSecret === '') {
    throw new Error('缺少 App ID / App Secret，无法读取会话列表')
  }
  const doFetch = fetchImpl ?? globalThis.fetch
  const token = await tenantToken(appId, appSecret, doFetch)
  const chats = []
  let pageToken = ''
  let complete = false
  for (let page = 0; page < 5; page += 1) {
    const query = new URLSearchParams({ page_size: '100', user_id_type: 'open_id' })
    if (pageToken !== '') query.set('page_token', pageToken)
    const response = await doFetch(`https://open.feishu.cn/open-apis/im/v1/chats?${query.toString()}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(Number.isFinite(timeoutMs) ? Math.max(1000, timeoutMs) : 10_000),
    })
    const body = await response.json().catch(() => ({}))
    if (body.code !== 0) {
      const error = new Error(`code=${body.code} ${body.msg ?? ''}`.trim())
      error.code = body.code
      throw error
    }
    for (const item of Array.isArray(body.data?.items) ? body.data.items : []) {
      const chat = normalizeChat({ ...item, source: 'api' })
      if (chat !== undefined) chats.push(chat)
    }
    if (body.data?.has_more !== true || typeof body.data?.page_token !== 'string' || body.data.page_token === '') {
      complete = true
      break
    }
    pageToken = body.data.page_token
  }
  return { chats, complete }
}
