/**
 * 邮件（SMTP）渠道。
 * @module dsh-feishu-notify/channels/email
 */
import { sendMail } from '../smtp.js'

export const meta = { id: 'email', label: '邮件 (SMTP)' }

export function configured(channel) {
  return typeof channel?.host === 'string' && channel.host !== '' && Array.isArray(channel?.to) && channel.to.length > 0
}

/**
 * 渲染邮件正文（纯文本）。
 * @param summary - `summarize()` 的产物。
 */
export function payload(summary) {
  return {
    subject: `${summary.title}`.slice(0, 180),
    text: [summary.plain, summary.footer ? `\n${summary.footer}` : ''].join('\n').trim(),
  }
}

export async function deliver(channel, summary, { timeoutMs, sendMailImpl }) {
  const send = sendMailImpl ?? sendMail
  try {
    const { subject, text } = payload(summary)
    const result = await send({
      host: channel.host,
      port: channel.port,
      secure: channel.secure === true,
      user: channel.user,
      pass: channel.pass,
      from: channel.user,
      to: channel.to,
      subject,
      text,
      timeoutMs: Math.max(timeoutMs ?? 8000, 10000),
    })
    return [{ ok: true, target: `mail ${channel.to.length} 人`, body: `accepted=${result.accepted}` }]
  } catch (error) {
    return [{ ok: false, target: `mail ${channel.to.length} 人`, error: String(error?.message ?? error) }]
  }
}