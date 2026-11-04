/**
 * 用应用凭据读某个群最近的消息（只读），用来排查事件为什么没到。
 *
 *   node scripts/feishu-messages.mjs oc_xxx [条数]
 *
 * 需要权限：im:message 或 im:message:readonly（读消息）。
 */
import { loadEnvSources } from '../lib/env.js'

const API = 'https://open.feishu.cn/open-apis'
const chatId = process.argv[2]
const limit = Number(process.argv[3] ?? 6)
if (!chatId) {
  console.error('用法：node scripts/feishu-messages.mjs oc_xxx [条数]')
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
const token = tokenBody.tenant_access_token

const url = `${API}/im/v1/messages?container_id_type=chat&container_id=${encodeURIComponent(chatId)}&sort_type=ByCreateTimeDesc&page_size=${Math.min(50, Math.max(1, limit))}`
const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20000) })
const body = await response.json()

if (body.code !== 0) {
  console.log(`⚠️ 读消息失败：code=${body.code} msg=${body.msg}`)
  console.log('   常见原因：应用没有「读取消息 im:message:readonly / im:message」权限，或未发版生效。')
  process.exit(1)
}

const items = body.data?.items ?? []
console.log(`群 ${chatId} 最近 ${items.length} 条消息：\n`)
const senders = new Map()
for (const item of items) {
  const sender = item.sender?.id ?? item.sender?.sender_id?.open_id ?? '?'
  const senderType = item.sender?.sender_type ?? '?'
  senders.set(`${senderType}:${sender}`, (senders.get(`${senderType}:${sender}`) ?? 0) + 1)
  let text = ''
  try {
    const content = JSON.parse(item.body?.content ?? '{}')
    text = content.text ?? content.title ?? JSON.stringify(content).slice(0, 80)
  } catch {
    text = (item.body?.content ?? '').slice(0, 80)
  }
  const at = new Date(Number(item.create_time)).toISOString().replace('T', ' ').slice(0, 19)
  const mentions = (item.mentions ?? [])
    .map((m) => `${m.name}(${m.id?.open_id ?? m.id?.user_id ?? '?'})`)
    .join(',')
  console.log(`[${at}] ${senderType}:${sender} ${item.msg_type}`)
  console.log(`   ${text.replace(/\s+/g, ' ').slice(0, 120)}${mentions ? `   @[${mentions}]` : ''}`)
}
console.log('\n发送者统计：')
for (const [key, count] of senders) console.log(`  ${key} → ${count} 条`)
// 本应用机器人自己的 open_id 从凭据里取，不写死（避免把本机 tenant 的 id 带进仓库）
const self = process.env.DSH_NOTIFY_SELF_OPEN_ID ?? '<本应用机器人的 open_id>'
console.log(`\n本应用的机器人 open_id 是 ${self}；如果上面的 app 发送者不是它，说明群里还有别的机器人。`)