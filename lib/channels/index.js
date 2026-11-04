/**
 * 渠道注册表与统一分发。
 * @module dsh-feishu-notify/channels
 */
import * as feishu from './feishu.js'
import * as wecom from './wecom.js'
import * as dingtalk from './dingtalk.js'
import * as slack from './slack.js'
import * as discord from './discord.js'
import * as telegram from './telegram.js'
import * as email from './email.js'
import * as webhook from './webhook.js'
import { summarize } from './shared.js'
import { CHANNEL_DEFS, configuredChannels } from '../config.js'

/** id → 渠道模块。 */
export const CHANNELS = { feishu, wecom, dingtalk, slack, discord, telegram, email, webhook }

/**
 * 把一条通知派发给所有已启用的渠道。
 * @param config - 归一化配置。
 * @param info - `describe()` / `describeAction()` 的产物。
 * @param options - timeoutMs / fetchImpl / sendMailImpl / only（只发某个渠道，用于“发送测试”）。
 * @returns `[{ channel, label, ok, results }]`，按渠道聚合。
 */
export async function dispatch(config, info, options = {}) {
  const summary = summarize({ ...info, includeDetails: config.includeDetails !== false })
  const style = config.format === 'text' ? 'text' : 'card'
  const outcomes = []
  const allowed = configuredChannels(config)
  for (const def of CHANNEL_DEFS) {
    if (options.only !== undefined && options.only !== def.id) continue
    const channel = config.channels[def.id]
    const module = CHANNELS[def.id]
    if (module === undefined) continue
    if (channel?.enabled !== true) {
      outcomes.push({ channel: def.id, label: def.label, ok: false, skipped: 'disabled', results: [] })
      continue
    }
    if (!allowed.includes(def.id)) {
      outcomes.push({ channel: def.id, label: def.label, ok: false, skipped: 'unconfigured', results: [] })
      continue
    }
    const results = await module.deliver(channel, summary, {
      style,
      timeoutMs: config.timeoutMs,
      fetchImpl: options.fetchImpl,
      sendMailImpl: options.sendMailImpl,
    })
    outcomes.push({ channel: def.id, label: def.label, ok: results.length > 0 && results.every((item) => item.ok), results })
  }
  return outcomes
}

export { summarize }