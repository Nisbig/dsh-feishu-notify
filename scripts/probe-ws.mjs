/**
 * 长连接连通性探测：用 .env 里的应用凭据连一次飞书 WebSocket，看能不能握手成功。
 *
 *   node scripts/probe-ws.mjs           # 连 20 秒，打印状态与收到的事件
 *
 * 需要飞书后台「事件与回调 → 事件配置」已经选择「使用长连接接收事件」。
 * 这个脚本不会执行任何指令，只打印收到的事件类型。
 */
import { startWsInbound, loadSdk } from '../lib/inbound-ws.js'
import { loadEnvSources } from '../lib/env.js'
import { extractMessage } from '../lib/inbound.js'

const { values } = loadEnvSources()
const appId = values.DSH_NOTIFY_FEISHU_APP_ID ?? ''
const appSecret = values.DSH_NOTIFY_FEISHU_APP_SECRET ?? ''
const encryptKey = values.DSH_NOTIFY_FEISHU_ENCRYPT_KEY ?? ''
const verifyToken = values.DSH_NOTIFY_FEISHU_VERIFY_TOKEN ?? ''

if (appId === '' || appSecret === '') {
  console.error('缺少 DSH_NOTIFY_FEISHU_APP_ID / _APP_SECRET')
  process.exit(2)
}

console.log(`app_id: ${appId}`)
try {
  loadSdk()
  console.log('SDK: 已加载')
} catch (error) {
  console.error(error.message)
  process.exit(1)
}

const started = Date.now()
const handle = startWsInbound({
  appId,
  appSecret,
  encryptKey,
  verificationToken: verifyToken,
  onMessage: async (event, via) => {
    const message = extractMessage(event)
    console.log(`[${via}] 收到消息：chat=${message.chatId} user=${message.userId} text=${JSON.stringify(message.text)}`)
    return { ok: true }
  },
  log: (line) => console.log(`[log] ${line}`),
})

// 每 5 秒打印一次连接状态
const timer = setInterval(() => {
  const status = handle.client?.getConnectionStatus?.()
  console.log(`[${Math.round((Date.now() - started) / 1000)}s] 连接状态: ${JSON.stringify(status)}`)
}, 5000)

setTimeout(() => {
  clearInterval(timer)
  console.log(`\n结束（${Math.round((Date.now() - started) / 1000)}s）。在这期间如果你在群里 @ 了机器人，上面应该有「收到消息」。`)
  handle.stop()
  process.exit(0)
}, 20_000)