/**
 * 配置页里的「飞书会话」能力：会话目录接口、单会话发测试、入站消息自动记账。
 */
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { apply } from '../lib/index.js'
import { ISOLATED_HOME, fakeCtx, fakeWebServer, fakeRequest, fakeResponse, waitFor, closeAllServers } from './helpers.mjs'

after(closeAllServers)

const PREFIX = '/plugins/feishu-notify'
const CALLBACK = `${PREFIX}/callback`
const STORE = path.join(ISOLATED_HOME, 'dsh-feishu-notify.chats.json')

/** 预置会话目录文件（undefined = 清空）。 */
function resetStore(chats) {
  try {
    fs.rmSync(STORE, { force: true })
  } catch {
    // 忽略
  }
  if (chats !== undefined) fs.writeFileSync(STORE, JSON.stringify({ version: 1, chats }, null, 2), 'utf8')
}

before(() => resetStore())
beforeEach(() => resetStore())

/** 挂载插件，取出配置页与回调两条路由。 */
function mount(config = {}) {
  const webServer = fakeWebServer()
  const entry = { options: { id: 'feishu-notify', name: 'dsh-feishu-notify', config: {} }, fiber: { state: 2 } }
  const mounted = fakeCtx({ roots: [{ id: 'root' }], webServer, entry })
  apply(mounted.ctx, { uiPrefix: PREFIX, ...config })
  const page = webServer.routes.find((item) => item.path === PREFIX)
  const callback = webServer.routes.find((item) => item.path === CALLBACK)
  assert.ok(page, '配置页路由未注册')
  return { ...mounted, page, callback }
}

/** 走配置页路由。 */
async function request(route, { method = 'GET', url = PREFIX, headers = {}, body } = {}) {
  const res = fakeResponse()
  await route.handler(fakeRequest({ method, url, headers, body }), res)
  if (res.state.status === 0) await waitFor(() => res.state.status !== 0, 'response')
  return res
}

/** 取出页面令牌。 */
async function token(page) {
  const html = (await request(page, { url: PREFIX })).state.body
  const match = html.match(/name="feishu-notify-token" content="([^"]+)"/)
  assert.ok(match, '页面缺令牌')
  return match[1]
}

test('state 里带会话目录与内容详略开关', async () => {
  resetStore([{ chatId: 'oc_known', name: '钟意', kind: 'p2p', lastSeen: 5000 }])
  const { page } = mount()
  const data = (await request(page, { url: `${PREFIX}/api/state` })).json()
  assert.equal(data.config.includeDetails, true)
  assert.equal(data.chatStore, STORE)
  const chat = data.chats.find((item) => item.chatId === 'oc_known')
  assert.ok(chat, '已记录的会话没出现在 state 里')
  assert.equal(chat.kind, 'p2p')
  assert.equal(chat.kindLabel, '单聊')
})

test('GET /api/chats 返回记录过的会话，并说明缺凭据', async () => {
  resetStore([{ chatId: 'oc_known', name: '钟意', kind: 'p2p', lastSeen: 5000 }])
  const { page } = mount()
  const data = (await request(page, { url: `${PREFIX}/api/chats` })).json()
  assert.equal(data.ok, true)
  assert.equal(data.known, 1)
  assert.equal(data.discovered, 0)
  assert.match(data.error, /App ID/)
  assert.deepEqual(data.chats.map((item) => item.chatId), ['oc_known'])
})

test('入站消息会被自动记进会话目录（单聊能被认出来）', async () => {
  resetStore()
  const { page, callback } = mount({ inbound: { enabled: true, dryRun: true, allowedChatIds: ['oc_new_p2p'] } })
  const body = {
    schema: '2.0',
    header: { event_type: 'im.message.receive_v1', token: 'tok' },
    event: {
      sender: { sender_id: { open_id: 'ou_me' } },
      message: { chat_id: 'oc_new_p2p', chat_type: 'p2p', message_id: 'om_1', content: JSON.stringify({ text: '#dsh hi' }), mentions: [] },
    },
  }
  const res = fakeResponse()
  await callback.handler(fakeRequest({ method: 'POST', url: CALLBACK, body }), res)
  await waitFor(() => res.state.status !== 0, 'callback response')
  assert.equal(res.state.status, 200)

  const data = (await request(page, { url: `${PREFIX}/api/chats` })).json()
  const chat = data.chats.find((item) => item.chatId === 'oc_new_p2p')
  assert.ok(chat, '入站消息没有记进目录')
  assert.equal(chat.kind, 'p2p')
})

test('配置里已有的会话即使还没聊过，也会以「已配置」出现在目录里', async () => {
  resetStore()
  const { page } = mount({ channels: { feishu: { enabled: true, useAppBot: true, receiveChatIds: ['oc_config_only'] } } })
  const data = (await request(page, { url: `${PREFIX}/api/chats` })).json()
  const chat = data.chats.find((item) => item.chatId === 'oc_config_only')
  assert.ok(chat, '配置里的目标没出现在会话目录里')
  assert.equal(chat.kind, 'unknown')
  assert.equal(chat.kindLabel, '已配置')
})

test('POST /api/chat-test 缺 chatId 报 400', async () => {
  const { page } = mount()
  const res = await request(page, { method: 'POST', url: `${PREFIX}/api/chat-test`, headers: { 'x-feishu-notify-token': await token(page) }, body: {} })
  assert.equal(res.state.status, 400)
  assert.match(res.json().error, /chatId/)
})

test('POST /api/chat-test 没有令牌被拒', async () => {
  const { page } = mount()
  const res = await request(page, { method: 'POST', url: `${PREFIX}/api/chat-test`, body: { chatId: 'oc_x' } })
  assert.equal(res.state.status, 403)
})

test('POST /api/chat-test 未配置应用机器人时报错', async () => {
  const { page } = mount()
  const res = await request(page, { method: 'POST', url: `${PREFIX}/api/chat-test`, headers: { 'x-feishu-notify-token': await token(page) }, body: { chatId: 'oc_x' } })
  assert.equal(res.state.status, 400)
  assert.match(res.json().error, /未配置|没有可发送/)
})

test('POST /api/chat-test 用应用机器人把这个会话单独发出去', async () => {
  const original = globalThis.fetch
  const seen = []
  globalThis.fetch = async (url, init) => {
    const text = String(url)
    seen.push({ url: text, body: init?.body })
    if (text.includes('tenant_access_token')) {
      return { json: async () => ({ code: 0, tenant_access_token: 't-chat-test', expire: 7200 }) }
    }
    return { json: async () => ({ code: 0, data: { message_id: 'om_test' } }) }
  }
  try {
    const { page } = mount({
      channels: { feishu: { enabled: true, useAppBot: true, appId: 'cli_chat_test_1', appSecret: 'sec', receiveChatIds: ['oc_old'] } },
    })
    const res = await request(page, {
      method: 'POST',
      url: `${PREFIX}/api/chat-test`,
      headers: { 'x-feishu-notify-token': await token(page) },
      body: { chatId: 'oc_target' },
    })
    assert.equal(res.state.status, 200, res.state.body)
    assert.equal(res.json().ok, true)
    const send = seen.find((item) => item.url.includes('im/v1/messages'))
    assert.ok(send, '没有调用 im/v1/messages')
    assert.equal(JSON.parse(send.body).receive_id, 'oc_target')
  } finally {
    globalThis.fetch = original
  }
})
