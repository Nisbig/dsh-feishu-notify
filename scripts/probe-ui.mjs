/**
 * 检查配置页是否包含新「接收指令」卡片，以及 /api/state 是否暴露会话列表。
 *
 *   node scripts/probe-ui.mjs [端口]
 */
const port = process.argv[2] ?? process.env.DSH_PORT ?? '61890'
const base = `http://127.0.0.1:${port}/plugins/feishu-notify`

const html = await (await fetch(base)).text()
const state = await (await fetch(`${base}/api/state`)).json()

console.log('页面长度:', html.length)
console.log('含「接收指令」卡片:', html.includes('接收指令（飞书 → DSH）'))
console.log('含会话下拉:', html.includes('id="inboundSession"'))
console.log('含 dry-run 开关:', html.includes('id="inboundDryRun"'))
console.log('sessions:', JSON.stringify(state.sessions ?? null))
console.log('inboundTarget:', state.inboundTarget)
console.log('inbound 当前配置:', JSON.stringify(state.config?.inbound ?? null))
console.log('已启用渠道:', JSON.stringify(state.activeChannels ?? []))