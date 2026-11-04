/**
 * 通用 Webhook：把中性字段原样 POST 出去，方便接自建服务。
 * @module dsh-feishu-notify/channels/webhook
 */
import { postJson } from './shared.js'

export const meta = { id: 'webhook', label: '通用 Webhook' }

export function configured(channel) {
  return Array.isArray(channel?.webhooks) && channel.webhooks.length > 0
}

/**
 * 渲染通用 JSON。
 * @param summary - `summarize()` 的产物。
 * @param style - 仅影响是否附带正文。
 */
export function payload(summary, style) {
  return {
    title: summary.title,
    text: style === 'text' ? summary.plain : [summary.title, ...summary.head].join('\n'),
    kind: summary.action ? 'action' : 'turn',
    body: style === 'text' ? undefined : summary.body,
    footer: summary.footer,
  }
}

export async function deliver(channel, summary, { style, timeoutMs, fetchImpl }) {
  const results = []
  const headers = channel.secret ? { 'X-Feishu-Notify-Secret': channel.secret } : undefined
  for (const url of channel.webhooks) {
    try {
      const result = await postJson(url, {
        payload: payload(summary, style),
        headers,
        timeoutMs,
        fetchImpl,
        check: (_parsed, status) => ({ ok: status >= 200 && status < 300 }),
      })
      results.push({ ok: true, target: mask(url), body: result.body })
    } catch (error) {
      results.push({ ok: false, target: mask(url), error: String(error?.message ?? error) })
    }
  }
  return results
}

function mask(url) {
  const text = String(url)
  return text.length <= 24 ? text : `${text.slice(0, 22)}…`
}