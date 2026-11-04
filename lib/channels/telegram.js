/**
 * Telegram Bot API（sendMessage）。
 * @module dsh-feishu-notify/channels/telegram
 */
import { postJson } from './shared.js'

export const meta = { id: 'telegram', label: 'Telegram' }

export function configured(channel) {
  return typeof channel?.botToken === 'string' && channel.botToken !== '' && Array.isArray(channel?.chatIds) && channel.chatIds.length > 0
}

/**
 * 渲染 Telegram 消息体（纯文本，避免 Markdown 转义坑）。
 * @param summary - `summarize()` 的产物。
 */
export function payload(summary) {
  return { text: summary.plain.slice(0, 4000), disable_web_page_preview: true }
}

export async function deliver(channel, summary, { timeoutMs, fetchImpl }) {
  const results = []
  const endpoint = `https://api.telegram.org/bot${channel.botToken}/sendMessage`
  for (const chatId of channel.chatIds) {
    try {
      const result = await postJson(endpoint, {
        payload: { chat_id: chatId, ...payload(summary) },
        timeoutMs,
        fetchImpl,
        check: (parsed) => ({ ok: parsed?.ok === true, code: parsed?.error_code }),
      })
      results.push({ ok: true, target: `chat ${chatId}`, body: result.body })
    } catch (error) {
      results.push({ ok: false, target: `chat ${chatId}`, error: String(error?.message ?? error) })
    }
  }
  return results
}