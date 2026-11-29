/**
 * 链路健康：最近收到消息的时间、最近一次失败；以及发送失败的重试。
 */
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply } from '../lib/index.js'
import { describeOutboundEvents, OUTBOUND_STALE_MS } from '../lib/liveness.js'
import { sendRaw, fetchWithRetry } from '../lib/channels/feishu.js'
import { fakeCtx, fakeWebServer, fakeRequest, fakeResponse, waitFor, closeAllServers } from './helpers.mjs'

after(closeAllServers)

const PREFIX = '/plugins/feishu-notify'
const CALLBACK = `${PREFIX}/callback`

function withTempHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'health-home-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  return {
    restore() {
      if (previous === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previous
    },
  }
}

function mockFeishu({ resourceError = false } = {}) {
  const sent = []
  const original = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    const target = String(url)
    if (target.includes('tenant_access_token')) return { json: async () => ({ code: 0, tenant_access_token: 'tok-h', expire: 7200 }) }
    if (target.includes('/resources/')) {
      if (resourceError) return { headers: { get: () => 'application/json' }, json: async () => ({ code: 99991672, msg: 'no permission' }) }
      const bytes = Buffer.from('IMG')
      return { headers: { get: () => 'image/png' }, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) }
    }
    if (target.includes('/im/v1/messages')) {
      sent.push(JSON.parse(init.body))
      return { json: async () => ({ code: 0, data: { message_id: 'om_h' } }) }
    }
    throw new Error(`未预期的请求：${target}`)
  }
  return { sent, restore: () => { globalThis.fetch = original } }
}

function mount() {
  const webServer = fakeWebServer()
  const entry = { options: { id: 'feishu-notify', name: 'dsh-feishu-notify', config: {} }, fiber: { state: 2 } }
  const roots = [{ id: 'session-aaaa1111', status: 'running', session: { id: 'session-aaaa1111' }, followup: () => {} }]
  const mounted = fakeCtx({ roots, webServer, entry })
  apply(mounted.ctx, {
    channels: { feishu: { enabled: true, useAppBot: true, appId: 'cli_health', appSecret: 'sec', receiveChatIds: ['oc_dm'] } },
    inbound: { enabled: true, dryRun: false, requirePrefix: false, allowedChatIds: ['oc_dm'], allowedUserIds: ['ou_me'] },
  })
  const page = webServer.routes.find((item) => item.path === PREFIX)
  const callback = webServer.routes.find((item) => item.path === CALLBACK)
  assert.ok(page, '配置页未注册')
  assert.ok(callback, '回调未注册')
  return { page, callback }
}

async function getState(page) {
  const res = fakeResponse()
  await page.handler(fakeRequest({ url: `${PREFIX}/api/state` }), res)
  await waitFor(() => res.state.status !== 0, 'state')
  return res.json()
}

async function post(route, body) {
  const res = fakeResponse()
  await route.handler(fakeRequest({ method: 'POST', url: CALLBACK, body }), res)
  await waitFor(() => res.state.status !== 0, 'callback')
  return res
}

function textEvent(text) {
  return {
    schema: '2.0',
    header: { event_type: 'im.message.receive_v1', token: 'tok' },
    event: {
      sender: { sender_id: { open_id: 'ou_me' } },
      message: { chat_id: 'oc_dm', chat_type: 'p2p', message_id: 'om_1', content: JSON.stringify({ text }), mentions: [] },
    },
  }
}

function imageEvent() {
  return {
    schema: '2.0',
    header: { event_type: 'im.message.receive_v1', token: 'tok' },
    event: {
      sender: { sender_id: { open_id: 'ou_me' } },
      message: { chat_id: 'oc_dm', chat_type: 'p2p', message_id: 'om_img', message_type: 'image', content: JSON.stringify({ image_key: 'k1' }), mentions: [] },
    },
  }
}

test('健康：初始状态还没收到过消息', async () => {
  const home = withTempHome()
  const feishu = mockFeishu()
  try {
    const { page } = mount()
    const state = await getState(page)
    assert.equal(state.health.lastInboundAt, 0)
    assert.equal(state.health.lastFailure, undefined)
    assert.equal(state.health.inboundEnabled, true)
  } finally {
    feishu.restore()
    home.restore()
  }
})

test('健康：收到消息后记录时间', async () => {
  const home = withTempHome()
  const feishu = mockFeishu()
  try {
    const { page, callback } = mount()
    await post(callback, textEvent('你好'))
    const state = await getState(page)
    assert.ok(state.health.lastInboundAt > 0, '应当记下收到消息的时间')
  } finally {
    feishu.restore()
    home.restore()
  }
})

test('健康：失败会上报「最近一次失败」', async () => {
  const home = withTempHome()
  const feishu = mockFeishu({ resourceError: true })
  try {
    const { page, callback } = mount()
    await post(callback, imageEvent())
    const state = await getState(page)
    assert.ok(state.health.lastFailure !== undefined, '应当记下失败')
    assert.match(state.health.lastFailure.where, /附件/)
    assert.match(state.health.lastFailure.text, /权限/)
    assert.ok(state.health.lastFailure.at > 0)
  } finally {
    feishu.restore()
    home.restore()
  }
})

test('重试：网络错误重试一次后成功', async () => {
  let calls = 0
  const flaky = async () => {
    calls += 1
    if (calls === 1) throw new Error('fetch failed')
    return { json: async () => ({ code: 0, data: { message_id: 'om_retry' } }) }
  }
  const response = await fetchWithRetry(flaky, 'https://example.invalid', {}, { delayMs: 1 })
  assert.equal(calls, 2)
  assert.equal((await response.json()).code, 0)
})

test('重试：业务错误不重试（避免把没权限重放一遍）', async () => {
  let calls = 0
  const failing = async () => {
    calls += 1
    throw new Error('code=99991672 no permission')
  }
  await assert.rejects(() => fetchWithRetry(failing, 'https://example.invalid', {}, { delayMs: 1 }))
  assert.equal(calls, 1, '业务错误只调一次')
})

test('重试：deliver 遇到网络抖动仍能发出去', async () => {
  let calls = 0
  const flaky = async (url) => {
    const target = String(url)
    if (target.includes('tenant_access_token')) return { json: async () => ({ code: 0, tenant_access_token: 'tok', expire: 7200 }) }
    calls += 1
    if (calls === 1) throw new Error('socket hang up')
    return { json: async () => ({ code: 0, data: { message_id: 'om_ok' } }) }
  }
  const results = await sendRaw(
    { appId: 'cli_retry', appSecret: 'sec', receiveChatIds: ['oc_dm'] },
    { msg_type: 'text', content: { text: 'hi' } },
    { fetchImpl: flaky },
  )
  assert.equal(calls, 2)
  assert.equal(results[0].ok, true)
})

// 出站活性：探活只能证明「连得上飞书」，证明不了「宿主还在给事件」。
// 这一组纯粹锁这几句话的判定边界，防止以后把「没任务」误报成「插件坏了」。
const NOW = 1_800_000_000_000

test('出站活性：没事件也没会话在跑 → idle，不报错', () => {
  const out = describeOutboundEvents({ lastEventAt: 0, runningSessions: 0 }, NOW)
  assert.equal(out.level, 'idle')
  assert.match(out.text, /还没收到过会话事件/)
})

test('出站活性：没事件但有会话在跑 → warn（这才是真可疑）', () => {
  const out = describeOutboundEvents({ lastEventAt: 0, runningSessions: 2 }, NOW)
  assert.equal(out.level, 'warn')
  assert.match(out.text, /有会话在跑，但一次会话事件都没收到/)
})

test('出站活性：刚收到过事件 → ok，并说清多久以前', () => {
  assert.deepEqual(describeOutboundEvents({ lastEventAt: NOW - 5_000, runningSessions: 1 }, NOW), { level: 'ok', text: '上次收到会话事件：5 秒前' })
  assert.deepEqual(describeOutboundEvents({ lastEventAt: NOW - 3 * 60_000, runningSessions: 0 }, NOW), { level: 'ok', text: '上次收到会话事件：3 分钟前' })
})

test('出站活性：有会话在跑 + 超过阈值没事件 → warn', () => {
  const out = describeOutboundEvents({ lastEventAt: NOW - OUTBOUND_STALE_MS, runningSessions: 1 }, NOW)
  assert.equal(out.level, 'warn')
  assert.match(out.text, /已经 10 分钟没收到宿主事件/)
})

test('出站活性：长时间没事件但没有会话在跑 → 仍然是 ok（没人跑当然没事件）', () => {
  const out = describeOutboundEvents({ lastEventAt: NOW - 3 * 60 * 60_000, runningSessions: 0 }, NOW)
  assert.equal(out.level, 'ok')
  assert.equal(out.text, '上次收到会话事件：180 分钟前')
})
