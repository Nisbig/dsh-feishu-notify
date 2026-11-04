/**
 * 真机验证：只给飞书渠道发一条测试消息，并核对日志。
 * 用法：node scripts/verify-channels.mjs [port]
 */
const port = process.argv[2] ?? process.env.DSH_PORT ?? '58835'
const base = `http://127.0.0.1:${port}/plugins/feishu-notify`

const page = await fetch(base)
const html = await page.text()
const token = html.match(/name="feishu-notify-token" content="([^"]+)"/)?.[1]
if (!token) {
  console.error('拿不到页面令牌')
  process.exit(1)
}

const state = (await (await fetch(base + '/api/state')).json())
console.log('active channels:', state.activeChannels)

const res = await fetch(base + '/api/test', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'x-feishu-notify-token': token },
  body: JSON.stringify({ channel: 'feishu' }),
})
console.log('TEST', res.status, JSON.stringify(await res.json()).slice(0, 400))

const log = await (await fetch(base + '/api/log')).json()
console.log('log tail:')
for (const line of (log.lines ?? []).slice(-3)) console.log('  ' + line)