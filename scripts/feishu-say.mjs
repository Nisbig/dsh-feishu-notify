/**
 * 让应用机器人往群里发一条消息（用于确认「哪个 bot 才是 DSH 的」以及验证发消息权限）。
 *
 *   node scripts/feishu-say.mjs oc_xxx "要发送的文本"
 *
 * 需要权限：im:message:send_as_bot（以应用身份发消息）。
 */
import { loadEnvSources } from '../lib/env.js'

const API = 'https://open.feishu.cn/open-apis'
const chatId = process.argv[2]
const text = process.argv[3] ?? 'DSH 长连接已就绪'
if (!chatId) {
  console.error('用法：node scripts/feishu-say.mjs oc_xxx "文本"')
  process.exit(2)
}

const { values } = loadEnvSources()
const appId = values.DSH_NOTIFY_FEISHU_APP_ID ?? ''
const appSecret = values.DSH_NOTIFY_FEISHU_APP_SECRET ?? ''

const tokenResponse = await fetch(`${API}/auth/v3/tenant_access_token/internal`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ app_id: appId, app_secret: appSecret }),
  signal: AbortSignal.timeout(15000),
})
const tokenBody = await tokenResponse.json()
if (tokenBody.code !== 0) {
  console.error(`取 token 失败：code=${tokenBody.code} msg=${tokenBody.msg}`)
  process.exit(1)
}

const response = await fetch(`${API}/im/v1/messages?receive_id_type=chat_id`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${tokenBody.tenant_access_token}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ receive_id: chatId, msg_type: 'text', content: JSON.stringify({ text }) }),
  signal: AbortSignal.timeout(20000),
})
const body = await response.json()
if (body.code !== 0) {
  console.log(`⚠️ 发送失败：code=${body.code} msg=${body.msg}`)
  console.log('   需要权限 im:message:send_as_bot（以应用身份发消息），且应用机器人要在这个群里。')
  process.exit(1)
}
console.log(`✅ 已发送，message_id=${body.data?.message_id}`)
console.log(`   发送者 open_id=${body.data?.sender?.id ?? '(未返回)'}，type=${body.data?.sender?.sender_type ?? ''}`)