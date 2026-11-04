/**
 * Discord Webhook。
 * @module dsh-feishu-notify/channels/discord
 */
import { colorValue, postJson } from './shared.js'

export const meta = { id: 'discord', label: 'Discord' }

export function configured(channel) {
  return Array.isArray(channel?.webhooks) && channel.webhooks.length > 0
}

/**
 * 渲染 Discord 消息体（embed）。
 * @param summary - `summarize()` 的产物。
 * @param style - `card`（embed）或 `text`。
 */
export function payload(summary, style) {
  if (style === 'text') return { content: summary.plain.slice(0, 1900) }
  const embed = {
    title: summary.title.slice(0, 256),
    description: [...summary.head, ...(summary.body ? ['', `**最终回答**`, summary.body] : [])].join('\n').slice(0, 3800),
    color: colorValue(summary.color),
  }
  if (summary.footer) embed.footer = { text: summary.footer.slice(0, 2000) }
  return { embeds: [embed] }
}

export async function deliver(channel, summary, { style, timeoutMs, fetchImpl }) {
  const results = []
  for (const url of channel.webhooks) {
    try {
      const result = await postJson(url, {
        payload: payload(summary, style),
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