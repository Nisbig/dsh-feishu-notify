/**
 * 企业微信群机器人。
 *
 * 安全设置只支持「自定义关键词」与「IP 白名单」——没有加签。
 * 开了关键词时正文必须含关键词；把 `titlePrefix` 设成关键词即可。
 * 每个机器人约 20 条/分钟，插件不做重试与限速。
 *
 * @module dsh-feishu-notify/channels/wecom
 */
import { postJson } from './shared.js'

export const meta = { id: 'wecom', label: '企业微信' }

export function configured(channel) {
  return Array.isArray(channel?.webhooks) && channel.webhooks.length > 0
}

/**
 * 渲染企业微信消息体。
 * @param summary - `summarize()` 的产物。
 * @param style - `card`（markdown）或 `text`。
 */
export function payload(summary, style) {
  if (style === 'text') {
    return { msgtype: 'text', text: { content: summary.plain } }
  }
  const lines = [`**${summary.title}**`, ...summary.head.map((line) => `> ${line}`)]
  if (summary.body) lines.push('', `**最终回答**`, summary.body)
  if (summary.footer) lines.push('', `<font color="comment">${summary.footer}</font>`)
  return { msgtype: 'markdown', markdown: { content: lines.join('\n') } }
}

export async function deliver(channel, summary, { style, timeoutMs, fetchImpl }) {
  const results = []
  for (const url of channel.webhooks) {
    try {
      const result = await postJson(url, {
        payload: payload(summary, style),
        timeoutMs,
        fetchImpl,
        check: (parsed) => ({ ok: parsed?.errcode === 0, code: parsed?.errcode }),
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