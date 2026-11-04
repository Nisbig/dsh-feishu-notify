/**
 * 端到端测试：用当前源码（不经过桌面端进程里缓存的旧模块）驱动一次真实投递。
 *
 *   node scripts/e2e-live.mjs
 *
 * 只发一条**真实的**「任务完成」通知，会真的往配置里的飞书群发消息。
 *
 * 注意：这里**不会**伪造 `approval/asked` 之类的“需要你处理”事件。
 * 以前为了看卡片样式造过一次假审批，结果群里收到一条其实没事的“等待你确认”——
 * 那种误导不应该出现在测试脚本里。
 */
import fs from 'node:fs'
import { apply, VERSION } from '../lib/index.js'
import { loadEnvSources } from '../lib/env.js'

const patchPath = `${process.env.USERPROFILE ?? ''}\\.dsh\\profiles\\desktop\\cordis.patch.yml`

// 优先用 .env 里的地址（迁移之后配置就在那儿），其次才读 profile patch。
function readLiveChannel() {
  const { values, files } = loadEnvSources()
  const envWebhook = values.DSH_NOTIFY_FEISHU_WEBHOOKS
  if (typeof envWebhook === 'string' && envWebhook !== '') {
    const source = Object.keys(values).length > 0 ? '.env' : 'env'
    return { webhook: envWebhook.split(',')[0].trim(), secret: values.DSH_NOTIFY_FEISHU_SECRET ?? '', source, files }
  }
  const text = fs.readFileSync(patchPath, 'utf8')
  const webhook = text.match(/webhooks?:\s*\n\s*-\s*(\S+)/)?.[1]
  const secret = text.match(/secret:\s*'([^']*)'/)?.[1] ?? ''
  if (!webhook) throw new Error('patch 和 .env 里都没找到 webhook')
  return { webhook, secret, source: 'cordis.patch.yml', files }
}

const live = readLiveChannel()
console.log(`plugin ${VERSION} · 来源 ${live.source} · target ${live.webhook.slice(0, 40)}…`)

// 包一层 fetch，把真实响应打出来（插件本身只写日志文件）
const realFetch = globalThis.fetch
let deliveries = 0
globalThis.fetch = async (url, init) => {
  const response = await realFetch(url, init)
  const body = await response.clone().text()
  deliveries += 1
  console.log(`POST ${String(url).slice(0, 48)}… → HTTP ${response.status} ${body.slice(0, 120)}`)
  return response
}

const handlers = new Map()
const ctx = {
  on(event, handler) {
    handlers.set(event, [...(handlers.get(event) ?? []), handler])
    return () => {}
  },
  effect(callback) {
    return callback()
  },
  get(service) {
    if (service === 'agents') {
      const agent = { id: 'session-e2e' }
      return { get: (id) => (id === agent.id ? agent : undefined), roots: () => [agent] }
    }
    return undefined
  },
  logger: { info: () => {}, warn: () => {} },
}

apply(ctx, {
  channels: { feishu: { enabled: true, webhooks: [live.webhook], secret: live.secret } },
  events: ['completed', 'error', 'blocked'],
  notifyApprovals: true,
  format: 'card',
  logFile: '',
})

const emit = (event) => {
  for (const handler of handlers.get('session/event') ?? []) handler({ id: 'session-e2e', header: { cwd: process.cwd() } }, event)
}

emit({ type: 'working-directory/change', time: Date.now(), data: { cwd: process.cwd() } })
emit({ type: 'turn/start', time: Date.now() - 42000, data: { turn: 1 } })
emit({ type: 'user/message', time: Date.now() - 41900, data: { content: [{ type: 'text', text: '端到端测试：验证 0.3.1 源码能真的发出来' }], source: { kind: 'user' } } })
emit({ type: 'tool/call', time: Date.now() - 30000, data: { turn: 1, step: 1, callId: 'c1', name: 'pwsh', arguments: '{}' } })
emit({ type: 'assistant/message', time: Date.now() - 1000, data: { turn: 1, step: 2, message: { content: [{ type: 'text', text: '这是由 scripts/e2e-live.mjs 直接驱动源码发出的测试消息。' }] } } })
emit({ type: 'turn/end', time: Date.now(), data: { turn: 1, reason: { kind: 'completed' } } })

await new Promise((resolve) => setTimeout(resolve, 2500))
console.log(`done：共触发 ${deliveries} 次真实投递`)
process.exit(deliveries > 0 ? 0 : 1)