/**
 * 用「应用机器人」身份发一条真实通知（验证统一发送）。
 *
 *   node scripts/test-app-send.mjs            # 发到 .env 里配置的所有会话
 *
 * 读 DSH_NOTIFY_FEISHU_* 变量，走 channels/feishu 的 app 模式，与插件运行时的路径完全一致。
 */
import { loadEnvSources, applyEnv } from '../lib/env.js'
import { resolveConfig, configuredChannels } from '../lib/config.js'
import { describe } from '../lib/notify.js'
import { summarize } from '../lib/channels/shared.js'
import * as feishu from '../lib/channels/feishu.js'

const { values } = loadEnvSources()
const { config } = applyEnv(resolveConfig({}), values)
const channel = config.channels.feishu

console.log(`useAppBot: ${channel.useAppBot}`)
console.log(`receiveChatIds: ${channel.receiveChatIds.join(', ') || '(空)'}`)
console.log(`configured: ${configuredChannels(config).includes('feishu')}`)

if (!feishu.configured(channel)) {
  console.error('飞书渠道未配置（需要 useAppBot=true + appId/appSecret + receiveChatIds）')
  process.exit(2)
}

const info = describe({
  reasonKind: 'completed',
  state: {
    sessionId: 'session-app-test',
    sessionStart: Date.now() - 102000,
    turnStart: Date.now() - 102000,
    tools: 3,
    lastUser: '统一发送方式验证',
    lastAssistant: '这条通知由【应用机器人】身份发出，后续 @消息 也走同一个身份。',
    cwd: process.cwd(),
  },
  endTime: Date.now(),
  startedAt: Date.now() - 102000,
  maxChars: 400,
})

const results = await feishu.deliver(channel, summarize(info), { style: config.format, timeoutMs: config.timeoutMs })
for (const result of results) {
  console.log(`${result.ok ? '✅' : '❌'} ${result.target} ${result.ok ? result.body : result.error}`)
}
process.exit(results.every((item) => item.ok) ? 0 : 1)