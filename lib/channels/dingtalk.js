/**
 * 钉钉自定义机器人（支持加签）。
 *
 * 安全设置有三种：加签（填 `secret`）、自定义关键词、IP 白名单。
 * 选「关键词」时消息正文必须含关键词，否则返回 `errcode=310000`；
 * 最省事的做法是把 `titlePrefix` 设成那个关键词。插件不做重试与限速。
 *
 * @module dsh-feishu-notify/channels/dingtalk
 */
import crypto from 'node:crypto'
import { postJson } from './shared.js'

export const meta = { id: 'dingtalk', label: '钉钉' }

export function configured(channel) {
  return Array.isArray(channel?.webhooks) && channel.webhooks.length > 0
}

/**
 * 钉钉加签：`sign = urlencode(Base64(HMAC-SHA256(key = secret, msg = `${timestamp}\n${secret}`)))`，
 * `timestamp` 为毫秒。返回值直接拼在 URL 上。
 * @param secret - 加签密钥。
 * @param timestamp - 毫秒时间戳字符串。
 */
export function dingtalkSign(secret, timestamp) {
  const raw = crypto.createHmac('sha256', secret).update(`${timestamp}\n${secret}`).digest('base64')
  return encodeURIComponent(raw)
}

/** 带签名的 URL。 */
export function signedUrl(url, secret, timestamp = String(Date.now())) {
  if (typeof secret !== 'string' || secret === '') return url
  const glue = url.includes('?') ? '&' : '?'
  return `${url}${glue}timestamp=${timestamp}&sign=${dingtalkSign(secret, timestamp)}`
}

/**
 * 渲染钉钉消息体。
 * @param summary - `summarize()` 的产物。
 * @param style - `card`（markdown）或 `text`。
 */
export function payload(summary, style) {
  if (style === 'text') return { msgtype: 'text', text: { content: summary.plain } }
  const lines = [`### ${summary.title}`, ...summary.head.map((line) => `- ${line}`)]
  if (summary.body) lines.push('', `**最终回答**：${summary.body}`)
  if (summary.footer) lines.push('', `> ${summary.footer}`)
  return { msgtype: 'markdown', markdown: { title: summary.title, text: lines.join('\n') } }
}

export async function deliver(channel, summary, { style, timeoutMs, fetchImpl }) {
  const results = []
  for (const raw of channel.webhooks) {
    const url = signedUrl(raw, channel.secret)
    try {
      const result = await postJson(url, {
        payload: payload(summary, style),
        timeoutMs,
        fetchImpl,
        check: (parsed) => ({ ok: parsed?.errcode === 0, code: parsed?.errcode }),
      })
      results.push({ ok: true, target: mask(raw), body: result.body })
    } catch (error) {
      results.push({ ok: false, target: mask(raw), error: String(error?.message ?? error) })
    }
  }
  return results
}

function mask(url) {
  const text = String(url)
  return text.length <= 24 ? text : `${text.slice(0, 22)}…`
}