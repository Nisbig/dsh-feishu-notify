/**
 * 接收飞书事件回调（@机器人下发指令）。
 *
 * 只依赖 Node 内建模块：验签用 sha256，解密用 AES-256-CBC，都是 `node:crypto` 自带的。
 *
 * 协议要点（飞书开放平台「事件订阅」）：
 *   - 首次配置会用 `challenge` 做 URL 校验，必须原样回 `{"challenge": "..."}`；
 *   - 若配置了 Encrypt Key，请求体是 `{"encrypt": "<base64>"}`，需要解密；
 *   - 请求头带 `X-Lark-Request-Timestamp` / `X-Lark-Request-Nonce` / `X-Lark-Signature`，
 *     签名 = sha256(timestamp + nonce + encryptKey + body)。
 *
 * @module dsh-feishu-notify/inbound
 */
import crypto from 'node:crypto'

/** 事件类型：接收消息（群里 @机器人）。 */
export const MESSAGE_EVENT = 'im.message.receive_v1'

/** 交互卡片按钮点击事件（v2）。 */
export const CARD_ACTION_EVENT = 'card.action.trigger'

/**
 * 计算飞书签名。
 * @param options - timestamp、nonce、encryptKey、body（原始字符串）。
 * @returns 十六进制签名。
 */
export function computeSignature({ timestamp, nonce, encryptKey, body }) {
  return crypto.createHash('sha256').update(`${timestamp}${nonce}${encryptKey}${body}`, 'utf8').digest('hex')
}

/**
 * 常量时间比较两个字符串签名。
 * @param actual - 请求头里的签名。
 * @param expected - 自己算出来的签名。
 */
export function sameSignature(actual, expected) {
  if (typeof actual !== 'string' || typeof expected !== 'string') return false
  const a = Buffer.from(actual, 'utf8')
  const b = Buffer.from(expected, 'utf8')
  if (a.length !== b.length) return false
  return crypto.timingSafeEqual(a, b)
}

/**
 * 可能用到的签名算法（官方是第一种；第二种是没有 Encrypt Key 时的变体，
 * 一起接受可以少踩一次“公式差异导致 401”的坑）。
 * @param options - timestamp、nonce、encryptKey、body。
 * @returns 候选签名数组。
 */
export function signatureCandidates({ timestamp, nonce, encryptKey, body }) {
  const withKey = computeSignature({ timestamp, nonce, encryptKey, body })
  const withoutKey = computeSignature({ timestamp, nonce, encryptKey: '', body })
  return withKey === withoutKey ? [withKey] : [withKey, withoutKey]
}

/**
 * 请求头签名是否命中任一候选。
 * @param actual - `X-Lark-Signature`。
 * @param candidates - `signatureCandidates()` 的结果。
 */
export function signatureValid(actual, candidates) {
  return candidates.some((candidate) => sameSignature(actual, candidate))
}

/**
 * 解密 `{"encrypt": ...}` 里的内容。
 * 飞书用 AES-256-CBC，key = sha256(encryptKey)，IV 是密文前 16 字节。
 * @param encrypt - base64 密文。
 * @param encryptKey - 事件订阅的 Encrypt Key。
 * @returns 解析后的对象。
 */
export function decryptPayload(encrypt, encryptKey) {
  if (typeof encrypt !== 'string' || encrypt === '') throw new Error('缺少 encrypt 字段')
  if (typeof encryptKey !== 'string' || encryptKey === '') throw new Error('缺少 Encrypt Key，无法解密')
  const raw = Buffer.from(encrypt, 'base64')
  if (raw.length <= 16) throw new Error('密文长度不合法')
  const key = crypto.createHash('sha256').update(encryptKey, 'utf8').digest()
  const iv = raw.subarray(0, 16)
  const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv)
  const plain = Buffer.concat([decipher.update(raw.subarray(16)), decipher.final()]).toString('utf8')
  return JSON.parse(plain)
}

/**
 * 把请求体规整成统一形状。
 * @param body - 已解析的 JSON 对象。
 * @param encryptKey - 可选，配置了才会解密。
 * @returns `{ kind: 'challenge', challenge }` 或 `{ kind: 'event', eventType, event }`。
 */
export function parseCallbackPayload(body, encryptKey) {
  if (body === null || typeof body !== 'object') throw new Error('请求体不是对象')
  const payload = typeof body.encrypt === 'string' ? decryptPayload(body.encrypt, encryptKey) : body
  const token = payload.header?.token ?? payload.token ?? ''
  if (typeof payload.challenge === 'string') return { kind: 'challenge', challenge: payload.challenge, token }
  const eventType = payload.header?.event_type ?? payload.event?.type ?? ''
  const event = payload.event ?? payload
  if (eventType === '') throw new Error('缺少事件类型')
  return { kind: 'event', eventType, event, token }
}

/**
 * 从消息事件里抽出「谁在哪个群说了什么」。
 * @param event - `im.message.receive_v1` 的 event。
 * @returns `{ chatId, chatType, userId, text, messageId }`；不是文本消息时 text 为空串。
 */
export function extractMessage(event) {
  const message = event?.message ?? {}
  const chatId = message.chat_id ?? ''
  const chatType = message.chat_type ?? ''
  const userId = event?.sender?.sender_id?.open_id ?? event?.sender?.sender_id?.user_id ?? ''
  const messageId = message.message_id ?? ''
  const msgType = typeof message.message_type === 'string' ? message.message_type : 'text'
  let content = {}
  if (typeof message.content === 'string') {
    try {
      content = JSON.parse(message.content) ?? {}
    } catch {
      content = {}
    }
  }
  let text = typeof content.text === 'string' ? content.text : ''
  // 富文本（post）：把各段文字拼起来，至少别把内容丢了
  if (text === '' && content !== null && typeof content === 'object' && msgType === 'post') {
    text = collectPostText(content)
  }
  // 去掉 @机器人 留下的占位符（@_user_1 之类），同时把 @ 了谁记下来
  const mentions = Array.isArray(message.mentions) ? message.mentions : []
  for (const mention of mentions) {
    if (typeof mention?.key === 'string') text = text.split(mention.key).join(' ')
  }
  const mentioned = mentions
    .map((mention) => ({
      openId: typeof mention?.id?.open_id === 'string' ? mention.id.open_id : '',
      userId: typeof mention?.id?.user_id === 'string' ? mention.id.user_id : '',
      name: typeof mention?.name === 'string' ? mention.name : '',
    }))
    .filter((item) => item.openId !== '' || item.userId !== '' || item.name !== '')
  return {
    chatId,
    chatType,
    userId,
    text: text.replace(/\s+/g, ' ').trim(),
    messageId,
    msgType,
    mentioned,
    // 附件类消息才有：飞书给的是 key，要再调一次接口下载
    fileKey: typeof content.file_key === 'string' ? content.file_key : '',
    imageKey: typeof content.image_key === 'string' ? content.image_key : '',
    fileName: typeof content.file_name === 'string' ? content.file_name : '',
    fileSize: Number.isFinite(Number(content.file_size)) ? Number(content.file_size) : 0,
    durationMs: Number.isFinite(Number(content.duration)) ? Number(content.duration) : 0,
  }
}

/** 把 `post` 富文本里的文字段拼成一个字符串。 */
function collectPostText(content) {
  const parts = []
  const walk = (node) => {
    if (typeof node === 'string') {
      parts.push(node)
      return
    }
    if (Array.isArray(node)) {
      for (const item of node) walk(item)
      return
    }
    if (node !== null && typeof node === 'object') {
      if (typeof node.text === 'string') parts.push(node.text)
      if (typeof node.content === 'string') parts.push(node.content)
      if (Array.isArray(node.content)) walk(node.content)
      if (Array.isArray(node.elements)) walk(node.elements)
      if (Array.isArray(node.lines)) walk(node.lines)
    }
  }
  walk(content)
  return parts.join(' ')
}

/** 判断一条消息是不是「带附件」。 */
export function isAttachmentMessage(message) {
  const type = typeof message?.msgType === 'string' ? message.msgType : ''
  return type === 'image' || type === 'file' || type === 'audio' || type === 'media'
}

/**
 * 从消息文本里取出指令正文。
 * @param text - 已去掉 @ 占位符的文本。
 * @param prefix - 指令前缀，例如 `#dsh`。
 * @returns 指令正文；不以该前缀开头时返回空串。
 */
/**
 * 从消息文本里取出指令正文。
 * @param text - 已去掉 @ 占位符的文本。
 * @param prefix - 指令前缀，例如 `#dsh`。
 * @param options - `requirePrefix`（默认 true）：为 false 时整条消息都当作指令。
 * @returns 指令正文；需要前缀但没带时返回空串。
 */
export function extractCommand(text, prefix, { requirePrefix = true } = {}) {
  if (typeof text !== 'string') return ''
  const trimmed = text.trim()
  if (trimmed === '') return ''
  // 直发模式：不需要前缀，整条消息就是指令
  if (requirePrefix !== true) return trimmed
  if (prefix !== '' && !trimmed.startsWith(prefix)) return ''
  return trimmed.slice(prefix.length).trim()
}

/**
 * 白名单与限流检查。
 * @param options - config（inbound 配置）、chatId、userId、now。
 * @returns `{ ok, reason }`
 */
export function authorize({ inbound, chatId, userId }) {
  if (inbound.enabled !== true) return { ok: false, reason: 'inbound 未启用' }
  if (inbound.allowedChatIds.length === 0 && inbound.allowedUserIds.length === 0) {
    return { ok: false, reason: '白名单为空：请先配置 allowedChatIds 或 allowedUserIds' }
  }
  if (inbound.allowedChatIds.length > 0 && !inbound.allowedChatIds.includes(chatId)) {
    return { ok: false, reason: `群 ${chatId} 不在白名单` }
  }
  if (inbound.allowedUserIds.length > 0 && !inbound.allowedUserIds.includes(userId)) {
    return { ok: false, reason: `发送者 ${userId} 不在白名单` }
  }
  return { ok: true, reason: '' }
}

/**
 * 简单滑动窗口限流器（每个 key 独立 60 秒窗口）。
 * @param maxPerMinute - 每分钟允许条数；`<= 0` 或非数字表示**不限制**。
 */
export function createRateLimiter(maxPerMinute) {
  const hits = new Map()
  const limit = Number.isFinite(Number(maxPerMinute)) ? Number(maxPerMinute) : 0
  const unlimited = limit <= 0
  return {
    /** 当前是否处于「不限制」模式（配置页/日志用）。 */
    unlimited,
    /**
     * @param key - 通常是 chatId。
     * @param now - 当前时间戳（便于测试）。
     * @returns `{ ok, retryAfterMs }`
     */
    take(key, now = Date.now()) {
      if (unlimited) return { ok: true, retryAfterMs: 0 }
      const windowStart = now - 60_000
      const list = (hits.get(key) ?? []).filter((time) => time > windowStart)
      if (list.length >= limit) {
        const retryAfterMs = Math.max(0, list[0] + 60_000 - now)
        hits.set(key, list)
        return { ok: false, retryAfterMs }
      }
      list.push(now)
      hits.set(key, list)
      return { ok: true, retryAfterMs: 0 }
    },
    /** 清空（测试或热重载用）。 */
    reset() {
      hits.clear()
    },
  }
}