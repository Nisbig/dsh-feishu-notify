/**
 * 飞书 / Lark 群自定义机器人。
 *
 * 注意：机器人安全设置里的「自定义关键词」白名单会校验消息正文，
 * 不含关键词时飞书返回 `code=19024`；把配置项 `titlePrefix` 设成关键词即可（它总在标题里）。
 * 「签名校验」则用 `secret`，与关键词无关。
 *
 * @module dsh-feishu-notify/channels/feishu
 */
import crypto from 'node:crypto'
import { postJson } from './shared.js'

/** 渠道元信息。 */
export const meta = { id: 'feishu', label: '飞书 / Lark' }

/** 是否已配置可投递目标。 */
export function configured(channel) {
  return Array.isArray(channel?.webhooks) && channel.webhooks.length > 0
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
 * @param summary - `summarize()` 的产物。
 * @param style - `card` 或 `text`。
 */
export function payload(summary, style) {
  if (style === 'text') {
    const lines = [summary.title, ...summary.head]
    if (summary.body) lines.push('', `最终回答：${summary.body}`)
    return { msg_type: 'text', content: { text: lines.join('\n') } }
  }
  const lines = summary.head.map((line) => line.replace(/^([^：]+)：/, '**$1**：'))
  const elements = [{ tag: 'div', text: { tag: 'lark_md', content: lines.join('\n') } }]
  if (summary.body) {
    elements.push({ tag: 'hr' })
    elements.push({ tag: 'div', text: { tag: 'lark_md', content: `**最终回答**\n${summary.body}` } })
  }
  if (summary.footer) elements.push({ tag: 'note', elements: [{ tag: 'plain_text', content: summary.footer }] })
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
 * 投递到所有飞书机器人。
 * @returns `[{ ok, target?, error?, body? }]`
 */
export async function deliver(channel, summary, { style, timeoutMs, fetchImpl }) {
  const results = []
  for (const url of channel.webhooks) {
    try {
      const body = payload(summary, style)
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
      results.push({ ok: true, target: mask(url), body: result.body })
    } catch (error) {
      results.push({ ok: false, target: mask(url), error: String(error?.message ?? error) })
    }
  }
  return results
}

/** 日志里不写完整地址。 */
function mask(url) {
  const text = String(url)
  return text.length <= 24 ? text : `${text.slice(0, 22)}…`
}