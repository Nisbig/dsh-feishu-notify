/**
 * 飞书渠道：两种发送方式
 *
 * 1. `useAppBot: false`（默认）——群自定义机器人 webhook，单向、只能发；
 * 2. `useAppBot: true`——用**应用机器人**（app_id/app_secret）通过
 *    `im/v1/messages` 发到指定会话。和接收 @消息用的是同一个身份，
 *    消息以应用机器人名义出现，不会再出现"群里两个 DSH"的混乱。
 *
 * 注意：机器人安全设置里的「自定义关键词」白名单会校验消息正文，
 * 不含关键词时飞书返回 `code=19024`；把配置项 `titlePrefix` 设成关键词即可（它总在标题里）。
 * 「签名校验」则用 `secret`，与关键词无关。
 *
 * @module dsh-feishu-notify/channels/feishu
 */
import crypto from 'node:crypto'
import { postJson } from './shared.js'
import { toLarkMd, toPlainText } from '../lark-md.js'

/** 渠道元信息。 */
export const meta = { id: 'feishu', label: '飞书 / Lark' }

/** tenant_access_token 缓存（按 appId）。 */
const tokenCache = new Map()

/** 是否已配置可投递目标。 */
export function configured(channel) {
  if (channel?.useAppBot === true) {
    return typeof channel.appId === 'string' && channel.appId !== ''
      && typeof channel.appSecret === 'string' && channel.appSecret !== ''
      && Array.isArray(channel.receiveChatIds) && channel.receiveChatIds.length > 0
  }
  return Array.isArray(channel?.webhooks) && channel.webhooks.length > 0
}

/**
 * 取应用 tenant_access_token（带缓存）。
 * @param appId - 应用 ID。
 * @param appSecret - 应用密钥。
 * @param fetchImpl - 可注入的 fetch（测试用）。
 */
/** 哪些错误值得重试：网络抖动、超时、连接被重置。业务错误（权限、参数）不重试。 */
const RETRYABLE = /ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|EPIPE|fetch failed|socket hang up|network|timeout/i

/**
 * 带一次重试的请求：只对网络类错误重试，避免把「没权限」这种错误也重放一遍。
 * @param doFetch - fetch 实现。
 * @param url - 目标地址。
 * @param init - fetch 参数。
 * @param options - retries（默认 1）/ delayMs（默认 300）。
 * @returns fetch 的响应。
 */
export async function fetchWithRetry(doFetch, url, init, { retries = 1, delayMs = 300 } = {}) {
  let lastError
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await doFetch(url, init)
    } catch (error) {
      lastError = error
      const message = String(error?.message ?? error)
      const retryable = error?.name === 'AbortError' || RETRYABLE.test(message)
      if (!retryable || attempt >= retries) break
      await new Promise((resolve) => setTimeout(resolve, delayMs))
    }
  }
  throw lastError
}

export async function tenantToken(appId, appSecret, fetchImpl) {
  const cached = tokenCache.get(appId)
  if (cached !== undefined && cached.expiresAt > Date.now()) return cached.token
  const doFetch = fetchImpl ?? globalThis.fetch
  const response = await doFetch('https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ app_id: appId, app_secret: appSecret }),
    signal: AbortSignal.timeout(15_000),
  })
  const body = await response.json()
  if (body.code !== 0) throw new Error(`取 tenant_access_token 失败：code=${body.code} ${body.msg}`)
  const token = body.tenant_access_token
  tokenCache.set(appId, { token, expiresAt: Date.now() + Math.max(60, (body.expire ?? 7200) - 120) * 1000 })
  return token
}

/**
 * 飞书加签：HMAC-SHA256(key = `${timestamp}\n${secret}`, msg = '')，Base64。
 * @param secret - 签名密钥。
 * @param timestamp - 秒级时间戳字符串。
 */
export function feishuSign(secret, timestamp) {
  return crypto.createHmac('sha256', `${timestamp}\n${secret}`).update('').digest('base64')
}

/**
 * 渲染飞书消息体。
 *
 * 卡片版式（2026-11-04 调整）：
 *   ┌ 头部：图标 + 结果 + 项目（按结果着色）
 *   │ 正文：项目 / 任务 / 结果
 *   │       ⏱ 耗时 · 工具次数   ← 单独一行带图标
 *   │ ────────────
 *   │ 最终回答
 *   └ 页脚：🕒 时间 · session · 目录
 *
 * @param summary - `summarize()` 的产物。
 * @param style - `card` 或 `text`。
 */
export function payload(summary, style) {
  const meta = []
  if (summary.durationText) meta.push(`耗时 ${summary.durationText}`)
  if (summary.tools > 0) meta.push(`工具 ${summary.tools} 次`)
  // 正文里排除「耗时…」那一行，改由带图标的独立行呈现
  const bodyLines = summary.head.filter((line) => !/^耗时/.test(line))

  if (style === 'text') {
    const lines = [summary.title, ...bodyLines]
    if (meta.length > 0) lines.push(`⏱ ${meta.join(' · ')}`)
    if (summary.body) lines.push('', `最终回答：${toPlainText(summary.body)}`)
    if (summary.time) lines.push('', `🕒 ${summary.time}`)
    return { msg_type: 'text', content: { text: lines.join('\n') } }
  }

  const lines = bodyLines.map((line) => line.replace(/^([^：]+)：/, '**$1**：'))
  if (meta.length > 0) lines.push('', `⏱ ${meta.join(' ｜ ')}`)
  const elements = [{ tag: 'div', text: { tag: 'lark_md', content: lines.join('\n') } }]
  if (summary.body) {
    elements.push({ tag: 'hr' })
    elements.push({ tag: 'div', text: { tag: 'lark_md', content: `**最终回答**\n${toLarkMd(summary.body)}` } })
  }
  const footer = [summary.time ? `🕒 ${summary.time}` : '', summary.footer].filter(Boolean).join('　·　')
  if (footer !== '') elements.push({ tag: 'note', elements: [{ tag: 'plain_text', content: footer }] })
  if (Array.isArray(summary.actions) && summary.actions.length > 0) {
    // 每行最多 3 个按钮：飞书一行塞太多会被挤成一团
    const list = summary.actions.slice(0, 6)
    for (let index = 0; index < list.length; index += 3) {
      elements.push({
        tag: 'action',
        actions: list.slice(index, index + 3).map((item) => ({
          tag: 'button',
          text: { tag: 'plain_text', content: String(item?.text ?? '') },
          type: typeof item?.type === 'string' && item.type !== '' ? item.type : 'default',
          value: item?.value ?? {},
        })),
      })
    }
  }
  return {
    msg_type: 'interactive',
    card: {
      config: { wide_screen_mode: true },
      header: { template: summary.color, title: { tag: 'plain_text', content: summary.title } },
      elements,
    },
  }
}

/**
 * 飞书单条消息的体积上限。
 *
 * 卡片上限大约 30KB，这里留出余量；`maxChars: 0`（不截断）时一份长日志/代码很容易超限，
 * 飞书会**整条拒收**——用户什么也收不到，比收到一条截断的通知糟糕得多。
 */
export const MAX_PAYLOAD_BYTES = 24 * 1024

/** 截断时追加的说明，告诉用户完整内容在哪。 */
export const TRUNCATED_NOTICE = '\n\n…（内容过长，已截断；完整内容在 DSH 里看）'

/**
 * 按体积上限收缩正文，保证这条消息一定能发出去。
 *
 * 先砍「最终回答」，砍没了再砍正文细节行（保留第一行），最多迭代 10 轮。
 * @param summary - `summarize()` 的产物。
 * @param style - `card` 或 `text`。
 * @param limit - 体积上限（字节），默认 {@link MAX_PAYLOAD_BYTES}。
 * @returns `{ payload, truncated }`。
 */
export function fitPayload(summary, style, limit = MAX_PAYLOAD_BYTES) {
  const budget = Number.isFinite(limit) && limit > 0 ? limit : MAX_PAYLOAD_BYTES
  let body = typeof summary.body === 'string' ? summary.body : ''
  let head = Array.isArray(summary.head) ? summary.head : []
  let built = payload({ ...summary, body, head }, style)
  let truncated = false
  for (let round = 0; round < 10; round += 1) {
    const size = Buffer.byteLength(JSON.stringify(built), 'utf8')
    if (size <= budget) break
    truncated = true
    if (body !== '') {
      // 按超出比例收缩，留 10% 余量，避免反复微调
      const ratio = Math.max(0.1, (budget / size) * 0.9)
      const nextLength = Math.floor(body.length * ratio)
      body = nextLength >= 200 ? `${body.slice(0, nextLength).trimEnd()}${TRUNCATED_NOTICE}` : ''
    } else if (head.length > 1) {
      head = head.slice(0, 1)
    } else {
      break
    }
    built = payload({ ...summary, body, head }, style)
  }
  return { payload: built, truncated }
}

/**
 * 投递（webhook 模式或应用机器人模式）。
 * @returns `[{ ok, target?, error?, body? }]`
 */
export async function deliver(channel, summary, { style, timeoutMs, fetchImpl }) {
  if (channel?.useAppBot === true) return deliverViaApp(channel, summary, style, timeoutMs, fetchImpl)

  const results = []
  for (const url of channel.webhooks) {
    try {
      const fitted = fitPayload(summary, style)
      const body = fitted.payload
      if (channel.secret) {
        const timestamp = String(Math.floor(Date.now() / 1000))
        body.timestamp = timestamp
        body.sign = feishuSign(channel.secret, timestamp)
      }
      const result = await postJson(url, {
        payload: body,
        timeoutMs,
        fetchImpl,
        check: (parsed) => {
          const code = parsed?.code ?? parsed?.StatusCode
          return { ok: code === undefined || code === 0, code }
        },
      })
      results.push({ ok: true, target: mask(url), body: result.body, truncated: fitted.truncated })
    } catch (error) {
      results.push({ ok: false, target: mask(url), error: String(error?.message ?? error) })
    }
  }
  return results
}

/**
 * 用应用机器人把消息发到指定会话（和接收 @消息同一个身份）。
 * @param channel - 含 appId / appSecret / receiveChatIds。
 */
async function deliverViaApp(channel, summary, style, timeoutMs, fetchImpl) {
  const doFetch = fetchImpl ?? globalThis.fetch
  const results = []
  let token
  try {
    token = await tenantToken(channel.appId, channel.appSecret, doFetch)
  } catch (error) {
    return [{ ok: false, target: 'app-token', error: String(error?.message ?? error) }]
  }

  const fitted = fitPayload(summary, style)
  const body = fitted.payload
  // im/v1/messages 的 content 必须是 **JSON 字符串**（不是对象），卡片也一样
  const content = typeof body.content === 'string' ? body.content : JSON.stringify(body.card ?? body.content ?? {})
  for (const chatId of channel.receiveChatIds) {
    try {
      const response = await fetchWithRetry(doFetch, `https://open.feishu.cn/open-apis/im/v1/messages?receive_id_type=chat_id`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ receive_id: chatId, msg_type: body.msg_type, content }),
        signal: AbortSignal.timeout(Number.isFinite(timeoutMs) ? timeoutMs : 8000),
      })
      const parsed = await response.json().catch(() => ({}))
      if (parsed.code !== 0) throw new Error(`code=${parsed.code} ${parsed.msg ?? ''}`.trim())
      results.push({ ok: true, target: `app:${chatId}`, body: `message_id=${parsed.data?.message_id ?? ''}`, truncated: fitted.truncated })
    } catch (error) {
      results.push({ ok: false, target: `app:${chatId}`, error: String(error?.message ?? error) })
    }
  }
  return results
}

/**
 * 取机器人自己的信息（`open_id` 用来判断群里有没有 @ 我）。
 * @param options - appId / appSecret / timeoutMs / fetchImpl。
 * @returns `{ openId, name }`。
 */
export async function fetchBotInfo({ appId, appSecret, timeoutMs, fetchImpl } = {}) {
  if (typeof appId !== 'string' || appId === '' || typeof appSecret !== 'string' || appSecret === '') {
    throw new Error('缺少 App ID / App Secret')
  }
  const doFetch = fetchImpl ?? globalThis.fetch
  const token = await tenantToken(appId, appSecret, doFetch)
  const response = await doFetch('https://open.feishu.cn/open-apis/bot/v3/info', {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(Number.isFinite(timeoutMs) ? Math.max(1000, timeoutMs) : 10_000),
  })
  const body = await response.json().catch(() => ({}))
  if (body.code !== 0) throw new Error(`取机器人信息失败：code=${body.code} ${body.msg ?? ''}`.trim())
  return {
    openId: typeof body.bot?.open_id === 'string' ? body.bot.open_id : '',
    name: typeof body.bot?.app_name === 'string' ? body.bot.app_name : '',
  }
}

/**
 * 下载消息里的附件（图片 / 文件 / 语音）。
 *
 * 飞书给的是 `image_key` / `file_key`，要带上 tenant token 再取一次二进制。
 * @param options - appId / appSecret / messageId / key / type（image | file）/ timeoutMs / fetchImpl。
 * @returns `{ buffer, contentType }`；失败抛错（错误信息带飞书的 code/msg）。
 */
export async function downloadResource({ appId, appSecret, messageId, key, type = 'image', timeoutMs, fetchImpl } = {}) {
  if (typeof appId !== 'string' || appId === '' || typeof appSecret !== 'string' || appSecret === '') {
    throw new Error('缺少 App ID / App Secret')
  }
  if (typeof messageId !== 'string' || messageId === '' || typeof key !== 'string' || key === '') {
    throw new Error('缺少 message_id / file_key')
  }
  const doFetch = fetchImpl ?? globalThis.fetch
  const token = await tenantToken(appId, appSecret, doFetch)
  const kind = type === 'file' ? 'file' : 'image'
  const url = `https://open.feishu.cn/open-apis/im/v1/messages/${encodeURIComponent(messageId)}/resources/${encodeURIComponent(key)}?type=${kind}`
  const response = await doFetch(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(Number.isFinite(timeoutMs) ? Math.max(1000, timeoutMs) : 30_000),
  })
  const contentType = response.headers?.get?.('content-type') ?? 'application/octet-stream'
  if (contentType.includes('application/json')) {
    const body = await response.json().catch(() => ({}))
    throw new Error(`code=${body.code} ${body.msg ?? ''}`.trim())
  }
  if (typeof response.arrayBuffer !== 'function') throw new Error('响应不带二进制内容')
  const buffer = Buffer.from(await response.arrayBuffer())
  if (buffer.length === 0) throw new Error('下载到空文件')
  return { buffer, contentType }
}

/**
 * 用应用机器人发送**任意**消息体（审批卡片这类自带 element 的走这里）。
 *
 * 与 `deliver()` 的区别：不经过 `summarize()`，直接把 `{ msg_type, card | content }` 发出去。
 * @param channel - 含 appId / appSecret / receiveChatIds。
 * @param body - `{ msg_type, card?, content? }`。
 * @param options - chatIds（默认 channel.receiveChatIds）、timeoutMs、fetchImpl。
 * @returns `[{ ok, target, messageId?, error? }]`
 */
export async function sendRaw(channel, body, { chatIds, timeoutMs, fetchImpl } = {}) {
  const doFetch = fetchImpl ?? globalThis.fetch
  const targets = Array.isArray(chatIds) && chatIds.length > 0 ? chatIds : (channel?.receiveChatIds ?? [])
  const results = []
  if (channel?.appId === '' || channel?.appSecret === '') {
    return [{ ok: false, target: 'app-token', error: '缺少 App ID / App Secret' }]
  }
  let token
  try {
    token = await tenantToken(channel.appId, channel.appSecret, doFetch)
  } catch (error) {
    return [{ ok: false, target: 'app-token', error: String(error?.message ?? error) }]
  }
  const msgType = body?.msg_type ?? 'interactive'
  const content = typeof body?.content === 'string' ? body.content : JSON.stringify(body?.card ?? body?.content ?? {})
  for (const chatId of targets) {
    try {
      const response = await fetchWithRetry(doFetch, 'https://open.feishu.cn/open-apis/im/v1/messages?receive_id_type=chat_id', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ receive_id: chatId, msg_type: msgType, content }),
        signal: AbortSignal.timeout(Number.isFinite(timeoutMs) ? timeoutMs : 10_000),
      })
      const parsed = await response.json().catch(() => ({}))
      if (parsed.code !== 0) throw new Error(`code=${parsed.code} ${parsed.msg ?? ''}`.trim())
      results.push({ ok: true, target: `app:${chatId}`, messageId: parsed.data?.message_id ?? '' })
    } catch (error) {
      results.push({ ok: false, target: `app:${chatId}`, error: String(error?.message ?? error) })
    }
  }
  return results
}

/** 日志里不写完整地址。 */
function mask(url) {
  const text = String(url)
  return text.length <= 24 ? text : `${text.slice(0, 22)}…`
}