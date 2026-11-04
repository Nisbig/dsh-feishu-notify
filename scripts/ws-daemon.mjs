/**
 * 长连接常驻客户端：让飞书后台「验证连接状态」能看到一个在线客户端。
 *
 *   node scripts/ws-daemon.mjs                # 常驻，Ctrl+C 退出
 *   node scripts/ws-daemon.mjs --allow-inbound  # 顺带真的处理 @消息（默认只打印）
 *
 * 用途：
 *   1. 在飞书后台切换到「使用长连接接收事件」之前，先把它跑起来，点验证才会成功；
 *   2. 排查时用它观察事件是否到达，不依赖 DSH 是否重启。
 *
 * 注意：同一个应用同时只应有一个长连接客户端在消费事件。DSH 里启用 ws 模式后，
 * 请停掉这个脚本，避免两边抢同一条连接。
 */
import { startWsInbound, loadSdk } from '../lib/inbound-ws.js'
import { loadEnvSources } from '../lib/env.js'
import { extractMessage, extractCommand } from '../lib/inbound.js'
import { resolveConfig, resolveInbound } from '../lib/config.js'

const args = process.argv.slice(2)
const allowInbound = args.includes('--allow-inbound')

const { values } = loadEnvSources()
const appId = values.DSH_NOTIFY_FEISHU_APP_ID ?? ''
const appSecret = values.DSH_NOTIFY_FEISHU_APP_SECRET ?? ''
const encryptKey = values.DSH_NOTIFY_FEISHU_ENCRYPT_KEY ?? ''
const verifyToken = values.DSH_NOTIFY_FEISHU_VERIFY_TOKEN ?? ''

if (appId === '' || appSecret === '') {
  console.error('缺少 DSH_NOTIFY_FEISHU_APP_ID / _APP_SECRET')
  process.exit(2)
}

loadSdk()
const inbound = resolveInbound({})
const prefix = values.DSH_NOTIFY_INBOUND_PREFIX ?? inbound.commandPrefix
const allowedChats = (values.DSH_NOTIFY_INBOUND_ALLOWED_CHATS ?? '').split(',').map((s) => s.trim()).filter(Boolean)
const allowedUsers = (values.DSH_NOTIFY_INBOUND_ALLOWED_USERS ?? '').split(',').map((s) => s.trim()).filter(Boolean)

console.log(`app_id: ${appId}`)
console.log(`模式: ${allowInbound ? '处理 @消息（按白名单/前缀/dry-run 打印）' : '只观察事件'}`)
console.log('正在建立长连接…（保持窗口别关，飞书后台点“验证连接状态”应能成功）')

const started = Date.now()
const handle = startWsInbound({
  appId,
  appSecret,
  encryptKey,
  verificationToken: verifyToken,
  onMessage: async (event, via) => {
    const message = extractMessage(event)
    const command = extractCommand(message.text, prefix)
    console.log(`\n[${via}] 事件到达：chat=${message.chatId} user=${message.userId}`)
    console.log(`      text=${JSON.stringify(message.text)}  指令=${JSON.stringify(command)}`)
    if (!allowInbound) return { ok: true, observed: true }
    if (allowedChats.length > 0 && !allowedChats.includes(message.chatId)) return { ok: true, rejected: 'chat' }
    if (allowedUsers.length > 0 && !allowedUsers.includes(message.userId)) return { ok: true, rejected: 'user' }
    if (command === '') return { ok: true, ignored: 'no-prefix' }
    console.log('      → dry-run：这里会交给 DSH 执行（本脚本不执行）')
    return { ok: true, dryRun: true, command }
  },
  log: (line) => console.log(`[log] ${line}`),
})

setInterval(() => {
  const status = handle.client?.getConnectionStatus?.()
  console.log(`[${Math.round((Date.now() - started) / 1000)}s] 连接状态: ${JSON.stringify(status)}`)
}, 30_000)

process.on('SIGINT', () => {
  console.log('\n退出')
  handle.stop()
  process.exit(0)
})