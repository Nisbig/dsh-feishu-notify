/**
 * 用一条**伪造的飞书消息事件**走一遍公网回调链路（验签 + Token + 白名单 + dry-run）。
 *
 *   node scripts/simulate-message.mjs <公网地址> [指令]
 *   node scripts/simulate-message.mjs https://xxx.loca.lt "列出当前目录"
 *
 * 这不是真飞书，只是把飞书会发的那份 JSON 按官方算法签名后 POST 过去，
 * 用来在没有真实 @ 消息时验证链路（dry-run 下不会执行任何东西）。
 */
import crypto from 'node:crypto'
import { loadEnvSources } from '../lib/env.js'

const base = (process.argv[2] ?? '').replace(/\/+$/, '')
const command = process.argv[3] ?? '列出当前目录'
if (base === '') {
  console.error('用法：node scripts/simulate-message.mjs <公网地址> [指令]')
  process.exit(2)
}

const { values } = loadEnvSources()
const encryptKey = values.DSH_NOTIFY_FEISHU_ENCRYPT_KEY ?? ''
const verifyToken = values.DSH_NOTIFY_FEISHU_VERIFY_TOKEN ?? ''
const appId = values.DSH_NOTIFY_FEISHU_APP_ID ?? ''
const argOf = (flag) => {
  const index = process.argv.indexOf(flag)
  return index >= 0 ? process.argv[index + 1] : undefined
}
const chatId = (argOf('--chat') ?? (values.DSH_NOTIFY_INBOUND_ALLOWED_CHATS ?? '')).split(',')[0].trim()
const userId = (argOf('--user') ?? (values.DSH_NOTIFY_INBOUND_ALLOWED_USERS ?? '')).split(',')[0].trim()

if (chatId === '' || userId === '') {
  console.error('需要 --chat oc_xxx --user ou_xxx（或 .env 里的 ALLOWED_CHATS / ALLOWED_USERS）')
  process.exit(2)
}

/** 组一条 im.message.receive_v1 事件（结构按飞书 v2 文档）。 */
function buildEvent() {
  return {
    schema: '2.0',
    header: {
      event_id: `evt-${Date.now()}`,
      event_type: 'im.message.receive_v1',
      create_time: String(Date.now()),
      token: verifyToken,
      app_id: appId,
      tenant_key: 'simulated',
    },
    event: {
      sender: { sender_id: { open_id: userId }, sender_type: 'user' },
      message: {
        message_id: `om-${Date.now()}`,
        chat_id: chatId,
        chat_type: 'group',
        message_type: 'text',
        create_time: String(Date.now()),
        content: JSON.stringify({ text: `@_user_1 #dsh ${command}` }),
        mentions: [{ key: '@_user_1', name: 'DeepSeek', id: { open_id: 'ou_bot' } }],
      },
    },
  }
}

const body = JSON.stringify(buildEvent())
const timestamp = String(Math.floor(Date.now() / 1000))
const nonce = String(Date.now())
const headers = { 'Content-Type': 'application/json' }
if (encryptKey !== '') {
  headers['X-Lark-Request-Timestamp'] = timestamp
  headers['X-Lark-Request-Nonce'] = nonce
  headers['X-Lark-Signature'] = crypto.createHash('sha256').update(`${timestamp}${nonce}${encryptKey}${body}`, 'utf8').digest('hex')
}

console.log(`POST ${base}/plugins/feishu-notify/callback`)
console.log(`  chat_id: ${chatId}`)
console.log(`  open_id: ${userId}`)
console.log(`  指令   : ${command}`)

const response = await fetch(`${base}/plugins/feishu-notify/callback`, {
  method: 'POST',
  headers,
  body,
  signal: AbortSignal.timeout(20000),
})
console.log(`HTTP ${response.status} ${(await response.text()).slice(0, 300)}`)