/**
 * 探测一个正在运行的 DSH GUI 的配置页是否正常。
 *
 *   node scripts/probe-live.mjs                # 默认 127.0.0.1:58835
 *   node scripts/probe-live.mjs 61234          # 指定端口
 *   DSH_URL=http://127.0.0.1:58835 node scripts/probe-live.mjs
 *
 * 只做只读检查（页面 / state / log），不会发送消息，也不会写配置。
 */
const port = process.argv[2] ?? process.env.DSH_PORT ?? '58835'
const base = (process.env.DSH_URL ?? `http://127.0.0.1:${port}`).replace(/\/+$/, '') + '/plugins/feishu-notify'

const page = await fetch(base)
const html = await page.text()
const token = html.match(/name="feishu-notify-token" content="([^"]+)"/)?.[1]
console.log('page  ', page.status, `len=${html.length}`, token ? 'token=ok' : 'token=MISSING')
if (!page.ok) process.exit(1)

const state = await fetch(`${base}/api/state`)
const json = await state.json()
const channels = json.config?.channels ?? {}
const enabled = Object.keys(channels).filter((id) => channels[id]?.enabled)
console.log('state ', state.status, JSON.stringify({
  version: json.version,
  activeChannels: json.activeChannels,
  enabledChannels: enabled,
  feishuWebhooks: channels.feishu?.webhooks?.length ?? 0,
  secretSet: channels.feishu?.secretSet,
  events: json.config?.events,
  saveSupported: json.saveSupported,
  saveMode: json.saveMode,
  entry: json.entry,
}))
if (json.compat) {
  const services = json.compat.services ?? {}
  const missing = Object.keys(services).filter((key) => !services[key])
  console.log('compat', json.compat.plugin, 'node', json.compat.node, '· listens', json.compat.listens, '· 缺少', missing.length ? missing.join('/') : '（无）')
}

const log = await fetch(`${base}/api/log`)
const lines = (await log.json()).lines ?? []
console.log('log   ', log.status, `${lines.length} 行，最后一条：${lines.at(-1) ?? '（空）'}`)

const stale = await fetch(`${base}/api/save`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'x-feishu-notify-token': 'probe-should-fail' },
  body: '{}',
})
console.log('token ', stale.status, '（期望 403）')