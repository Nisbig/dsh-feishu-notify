/**
 * 用自建应用凭据做几件只读的事：
 *   1. 验证 app_id / app_secret 能不能换到 tenant_access_token
 *   2. 列出机器人所在的群（拿 chat_id，用来填 ALLOWED_CHATS）
 *   3. 可选：查某个群的成员（拿你的 open_id，用来填 ALLOWED_USERS）
 *
 *   node scripts/feishu-app.mjs                 # 验证 + 列群
 *   node scripts/feishu-app.mjs --members oc_xxx   # 再看这个群的成员
 *
 * 凭据从 ~/.dsh/dsh-feishu-notify.env 读（DSH_NOTIFY_FEISHU_APP_ID / _APP_SECRET）。
 * 只调用官方只读接口，不改任何数据。
 */
import { loadEnvSources } from '../lib/env.js'

const API = 'https://open.feishu.cn/open-apis'
const { values } = loadEnvSources()
const appId = values.DSH_NOTIFY_FEISHU_APP_ID ?? ''
const appSecret = values.DSH_NOTIFY_FEISHU_APP_SECRET ?? ''

if (appId === '' || appSecret === '') {
  console.error('缺少 DSH_NOTIFY_FEISHU_APP_ID / DSH_NOTIFY_FEISHU_APP_SECRET')
  process.exit(2)
}

/** 调一个飞书接口，打印结果。 */
async function call(path, { token, method = 'GET' } = {}) {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: token ? { Authorization: `Bearer ${token}` } : { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(15000),
  })
  const body = await response.json().catch(() => ({}))
  return { status: response.status, body }
}

// 1) tenant_access_token
const tokenResponse = await fetch(`${API}/auth/v3/tenant_access_token/internal`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ app_id: appId, app_secret: appSecret }),
  signal: AbortSignal.timeout(15000),
})
const tokenBody = await tokenResponse.json().catch(() => ({}))
if (tokenBody.code !== 0) {
  console.error(`❌ 取 token 失败：code=${tokenBody.code} msg=${tokenBody.msg}`)
  process.exit(1)
}
console.log(`✅ 凭据有效（app_id=${appId}，token 有效期 ${tokenBody.expire}s）`)
const token = tokenBody.tenant_access_token

// 1.5) 机器人能力是否开启（决定能不能被拉进群、能不能收 @消息）
const botInfo = await call('/bot/v3/info', { token })
if (botInfo.body.code === 0) {
  const bot = botInfo.body.bot ?? {}
  console.log(`🤖 机器人能力：已开启（名称「${bot.app_name ?? ''}」，open_id ${bot.open_id ?? ''}）`)
  if (bot.activate_status === 3 || bot.activate_status === '3') console.log('   状态：已启用')
} else {
  console.log(`⚠️ 机器人能力未开启或查询失败：code=${botInfo.body.code} msg=${botInfo.body.msg}`)
  console.log('   到「应用能力 → 添加应用能力 → 机器人」开启后再试。')
}

// 2) 机器人所在群
const chats = await call('/im/v1/chats?page_size=20', { token })
if (chats.body.code !== 0) {
  console.log(`⚠️ 列群失败：code=${chats.body.code} msg=${chats.body.msg}`)
  console.log('   常见原因：应用没有 「获取群信息 im:chat:readonly」 权限，或机器人还没被加进任何群。')
} else {
  const items = chats.body.data?.items ?? []
  console.log(`\n机器人所在群（${items.length} 个）：`)
  for (const item of items) {
    console.log(`  chat_id: ${item.chat_id}`)
    console.log(`    name : ${item.name || '（未命名）'}  members: ${item.user_count ?? item.member_count ?? '?'}`)
  }
  if (items.length === 0) console.log('  （空：把机器人拉进一个群再试）')
}

// 3) 可选：群成员
const membersIndex = process.argv.indexOf('--members')
if (membersIndex >= 0) {
  const chatId = process.argv[membersIndex + 1]
  if (!chatId) {
    console.error('用法：node scripts/feishu-app.mjs --members oc_xxx')
    process.exit(2)
  }
  const members = await call(`/im/v1/chats/${encodeURIComponent(chatId)}/members?member_id_type=open_id&page_size=50`, { token })
  if (members.body.code !== 0) {
    console.log(`\n⚠️ 查成员失败：code=${members.body.code} msg=${members.body.msg}`)
  } else {
    const items = members.body.data?.items ?? []
    console.log(`\n群 ${chatId} 的成员（${items.length} 个）：`)
    for (const item of items) {
      console.log(`  open_id: ${item.member_id}  name: ${item.name ?? ''}`)
    }
    console.log('\nALLOWED_USERS 就填你自己那行的 open_id。')
  }
}