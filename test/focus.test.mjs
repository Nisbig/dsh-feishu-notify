/**
 * 「配置页只显示飞书」：ui.focusChannels 的过滤行为与页面提示。
 */
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { apply } from '../lib/index.js'
import { resolveConfig, resolveUi, publicConfig, mergeSubmitted } from '../lib/config.js'
import { applyEnv } from '../lib/env.js'
import { fakeCtx, fakeWebServer, fakeRequest, fakeResponse, waitFor, closeAllServers } from './helpers.mjs'

after(closeAllServers)

const PREFIX = '/plugins/feishu-notify'

/** 挂载插件，返回配置页路由。 */
function mount(config = {}) {
  const webServer = fakeWebServer()
  const entry = { options: { id: 'feishu-notify', name: 'dsh-feishu-notify', config: {} }, fiber: { state: 2 } }
  const mounted = fakeCtx({ roots: [{ id: 'root' }], webServer, entry })
  apply(mounted.ctx, { uiPrefix: PREFIX, ...config })
  const page = webServer.routes.find((item) => item.path === PREFIX)
  assert.ok(page, '配置页路由未注册')
  return { ...mounted, page }
}

async function getState(page) {
  const res = fakeResponse()
  await page.handler(fakeRequest({ url: `${PREFIX}/api/state` }), res)
  await waitFor(() => res.state.status !== 0, 'state')
  return res.json()
}

test('resolveUi：只保留认识的渠道 id 并去重', () => {
  assert.deepEqual(resolveUi({}).focusChannels, [])
  assert.deepEqual(resolveUi({ focusChannels: ['feishu'] }).focusChannels, ['feishu'])
  assert.deepEqual(resolveUi({ focusChannels: 'feishu, wecom' }).focusChannels, ['feishu', 'wecom'])
  assert.deepEqual(resolveUi({ focusChannels: ['feishu', 'feishu'] }).focusChannels, ['feishu'])
  assert.deepEqual(resolveUi({ focusChannels: ['nope', 'feishu'] }).focusChannels, ['feishu'])
})

test('默认显示全部渠道，ui.focusChannels 设成 [feishu] 后只露飞书', async () => {
  const all = await getState(mount().page)
  assert.equal(all.channelDefs.length, 8)
  assert.deepEqual(all.hiddenChannels, [])

  const focused = await getState(mount({ ui: { focusChannels: ['feishu'] } }).page)
  assert.deepEqual(focused.channelDefs.map((def) => def.id), ['feishu'])
  assert.equal(focused.hiddenChannels.length, 7)
  assert.ok(focused.hiddenChannels.some((item) => item.id === 'wecom'))
  // 功能不受影响：配置里仍然有全部渠道
  assert.ok(focused.config.channels.wecom !== undefined)
})

test('ui 配置能保存、能回溯，也能被 env 接管', () => {
  const base = resolveConfig({})
  assert.equal(publicConfig(base).ui.focusChannels.length, 0)

  const merged = mergeSubmitted(base, { ui: { focusChannels: ['feishu'] } })
  assert.deepEqual(merged.ui.focusChannels, ['feishu'])

  const applied = applyEnv(base, { DSH_NOTIFY_UI_FOCUS_CHANNELS: 'feishu' })
  assert.deepEqual(applied.config.ui.focusChannels, ['feishu'])
  assert.equal(applied.overrides['ui.focusChannels'], 'DSH_NOTIFY_UI_FOCUS_CHANNELS')
})
test('从页面保存时不会把 ui 抹掉', async () => {
  let captured
  const webServer = fakeWebServer()
  const configEditor = { edit: async (entry, change) => { captured = change(structuredClone(entry.options.config ?? {}), {}) } }
  const entry = { options: { id: 'feishu-notify', name: 'dsh-feishu-notify', config: {} }, fiber: { state: 2 } }
  const mounted = fakeCtx({ roots: [{ id: 'root' }], webServer, entry, configEditor })
  apply(mounted.ctx, { uiPrefix: PREFIX, ui: { focusChannels: ['feishu'] } })
  const page = webServer.routes.find((item) => item.path === PREFIX)

  const pageRes = fakeResponse()
  await page.handler(fakeRequest({ url: PREFIX }), pageRes)
  const token = pageRes.state.body.match(/name="feishu-notify-token" content="([^"]+)"/)[1]

  const saveRes = fakeResponse()
  await page.handler(fakeRequest({
    method: 'POST',
    url: `${PREFIX}/api/save`,
    headers: { 'x-feishu-notify-token': token },
    body: { titlePrefix: 'DSH2' },
  }), saveRes)
  await waitFor(() => saveRes.state.status !== 0, 'save')
  assert.equal(saveRes.state.status, 200)
  assert.deepEqual(captured.ui.focusChannels, ['feishu'], '保存后 ui 必须还在')
  assert.equal(captured.titlePrefix, 'DSH2')
})
test('会话下拉用中文标题：优先宿主标题投影，取不到用第一句用户消息', async () => {
  const webServer = fakeWebServer()
  const entry = { options: { id: 'feishu-notify', name: 'dsh-feishu-notify', config: {} }, fiber: { state: 2 } }
  const roots = [{ id: 'session-abc1234', status: 'idle', session: { id: 'session-abc1234' } }]
  const extraServices = { sessionProjections: { snapshot: () => ({ values: { title: { title: '接入飞书通知' } } }) } }
  const mounted = fakeCtx({ roots, webServer, entry, extraServices })
  apply(mounted.ctx, { uiPrefix: PREFIX })
  const page = webServer.routes.find((item) => item.path === PREFIX)

  const withTitle = await getState(page)
  assert.equal(withTitle.sessions[0].label, '接入飞书通知', '应当用宿主的标题')

  // 投影不可用时退回「第一句用户消息」
  const webServer2 = fakeWebServer()
  const mounted2 = fakeCtx({ roots, webServer: webServer2, entry })
  apply(mounted2.ctx, { uiPrefix: PREFIX })
  const page2 = webServer2.routes.find((item) => item.path === PREFIX)
  mounted2.emit(roots[0], { type: 'user/message', time: 1000, data: { content: [{ type: 'text', text: '把周报整理成 docx' }], source: { kind: 'user' } } })

  const withFallback = await getState(page2)
  assert.equal(withFallback.sessions[0].label, '把周报整理成 docx')
})