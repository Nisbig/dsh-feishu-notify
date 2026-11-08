/**
 * 群聊 @ 判断：群里要 @ 机器人才响应，私聊不用。
 */
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { apply } from '../lib/index.js'
import { extractMessage } from '../lib/inbound.js'
import { fakeCtx, fakeWebServer, fakeRequest, fakeResponse, waitFor, closeAllServers } from './helpers.mjs'

after(closeAllServers)

const PREFIX = '/plugins/feishu-notify'
const CALLBACK = `${PREFIX}/callback`

/** 假飞书：token + 机器人身份 + 发消息。 */
function mockFeishu() {
  const sent = []
  const original = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    const target = String(url)
    if (target.includes('tenant_access_token')) return { json: async () => ({ code: 0, tenant_access_token: 'tok-g', expire: 7200 }) }
    if (target.includes('/bot/v3/info')) return { json: async () => ({ code: 0, bot: { open_id: 'ou_bot', app_name: 'DSH助手' } }) }
    if (target.includes('/im/v1/messages')) {
      sent.push(JSON.parse(init.body))
      return { json: async () => ({ code: 0, data: { message_id: 'om_g' } }) }
    }
    throw new Error(`未预期：${target}`)
  }
  return { sent, restore: () => { globalThis.fetch = original } }
}

function mount({ requireMentionInGroups = true } = {}) {
  const inbox = []
  const agents = [{ id: 'session-aaaa1111', status: 'running', session: { id: 'session-aaaa1111' }, followup: (m) => inbox.push(m.content[0].text) }]
  const webServer = fakeWebServer()
  const entry = { options: { id: 'feishu-notify', name: 'dsh-feishu-notify', config: {} }, fiber: { state: 2 } }
  const mounted = fakeCtx({ roots: agents, webServer, entry })
  apply(mounted.ctx, {
    channels: { feishu: { enabled: true, useAppBot: true, appId: 'cli_group', appSecret: 'sec', receiveChatIds: ['oc_group'] } },
    inbound: {
      enabled: true, dryRun: false, requirePrefix: false,
      allowedChatIds: ['oc_group', 'oc_dm'], allowedUserIds: ['ou_me'],
      requireMentionInGroups,
    },
  })
  const callback = webServer.routes.find((item) => item.path === CALLBACK)
  assert.ok(callback, '回调未注册')
  return { callback, inbox }
}

function event({ chatType = 'group', chatId = 'oc_group', text = '你好', mentions = [] } = {}) {
  return {
    schema: '2.0',
    header: { event_type: 'im.message.receive_v1', token: 'tok' },
    event: {
      sender: { sender_id: { open_id: 'ou_me' } },
      message: { chat_id: chatId, chat_type: chatType, message_id: 'om_1', message_type: 'text', content: JSON.stringify({ text }), mentions },
    },
  }
}

async function post(route, body) {
  const res = fakeResponse()
  await route.handler(fakeRequest({ method: 'POST', url: CALLBACK, body }), res)
  await waitFor(() => res.state.status !== 0, 'callback')
  return res
}

test('解析：把 @ 了谁记下来', () => {
  const parsed = extractMessage(event({
    text: '@_user_1 你好',
    mentions: [{ key: '@_user_1', name: 'DSH助手', id: { open_id: 'ou_bot' } }],
  }).event)
  assert.equal(parsed.text, '你好', '@ 占位符被清掉')
  assert.equal(parsed.mentioned.length, 1)
  assert.equal(parsed.mentioned[0].openId, 'ou_bot')
  assert.equal(parsed.mentioned[0].name, 'DSH助手')
})

test('群聊：@ 了机器人 → 处理', async () => {
  const feishu = mockFeishu()
  try {
    const { callback, inbox } = mount()
    const res = await post(callback, event({ text: '@_user_1 帮我跑测试', mentions: [{ key: '@_user_1', id: { open_id: 'ou_bot' } }] }))
    assert.equal(res.json().accepted, true)
    assert.deepEqual(inbox, ['帮我跑测试'])
  } finally {
    feishu.restore()
  }
})

test('群聊：@ 的是别人 → 忽略，不投递也不回执', async () => {
  const feishu = mockFeishu()
  try {
    const { callback, inbox } = mount()
    const res = await post(callback, event({ text: '@_user_1 别人的事', mentions: [{ key: '@_user_1', id: { open_id: 'ou_other' } }] }))
    assert.equal(res.json().ignored, 'no-mention')
    assert.deepEqual(inbox, [])
    assert.equal(feishu.sent.length, 0, '不该回执')
  } finally {
    feishu.restore()
  }
})

test('群聊：完全没 @ → 忽略', async () => {
  const feishu = mockFeishu()
  try {
    const { callback, inbox } = mount()
    const res = await post(callback, event({ text: '大家好' }))
    assert.equal(res.json().ignored, 'no-mention')
    assert.deepEqual(inbox, [])
  } finally {
    feishu.restore()
  }
})

test('私聊：不 @ 也照常处理', async () => {
  const feishu = mockFeishu()
  try {
    const { callback, inbox } = mount()
    const res = await post(callback, event({ chatType: 'p2p', chatId: 'oc_dm', text: '帮我跑测试' }))
    assert.equal(res.json().accepted, true)
    assert.deepEqual(inbox, ['帮我跑测试'])
  } finally {
    feishu.restore()
  }
})

test('关掉 requireMentionInGroups：群里不 @ 也处理', async () => {
  const feishu = mockFeishu()
  try {
    const { callback, inbox } = mount({ requireMentionInGroups: false })
    const res = await post(callback, event({ text: '大家好' }))
    assert.equal(res.json().accepted, true)
    assert.deepEqual(inbox, ['大家好'])
  } finally {
    feishu.restore()
  }
})