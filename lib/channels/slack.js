/**
 * Slack Incoming Webhook。
 * @module dsh-feishu-notify/channels/slack
 */
import { colorValue, postJson } from './shared.js'

export const meta = { id: 'slack', label: 'Slack' }

export function configured(channel) {
  return Array.isArray(channel?.webhooks) && channel.webhooks.length > 0
}

/**
 * 渲染 Slack 消息体（blocks + 彩色附件）。
 * @param summary - `summarize()` 的产物。
 * @param style - `card`（blocks）或 `text`。
 */
export function payload(summary, style) {
  if (style === 'text') return { text: summary.plain }
  const blocks = [{ type: 'header', text: { type: 'plain_text', text: summary.title, emoji: true } }]
  blocks.push({ type: 'section', text: { type: 'mrkdwn', text: summary.head.join('\n') } })
  if (summary.body) blocks.push({ type: 'section', text: { type: 'mrkdwn', text: `*最终回答*\n${summary.body}` } })
  if (summary.footer) blocks.push({ type: 'context', elements: [{ type: 'mrkdwn', text: summary.footer }] })
  return {
    text: summary.plain,
    attachments: [{ color: `#${colorValue(summary.color).toString(16).padStart(6, '0')}`, blocks }],
  }
}

export async function deliver(channel, summary, { style, timeoutMs, fetchImpl }) {
  const results = []
  for (const url of channel.webhooks) {
    try {
      const result = await postJson(url, {
        payload: payload(summary, style),
        timeoutMs,
        fetchImpl,
        check: (_parsed, status, text) => ({ ok: status >= 200 && status < 300 && (text.trim() === '' || text.trim() === 'ok') }),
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