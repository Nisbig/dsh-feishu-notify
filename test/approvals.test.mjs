/**
 * 「在飞书里直接批准」的端到端接线：
 * 宿主瀑布 → 发卡片 → （按钮 / 文字）→ 返回 outcome；以及失败时回落 next()。
 */
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { apply } from '../lib/index.js'
import { fakeCtx, fakeWebServer, fakeRequest, fakeResponse, waitFor, closeAllServers } from './helpers.mjs'

after(closeAllServers)

const PREFIX = '/plugins/feishu-notify'
const CALLBACK = `${PREFIX}/callback`

/** 拦截飞书接口：取 token + 发消息，记录发出的消息体。 */
function mockFeishu() {
  const sent = []
  const original = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    const target = String(url)
    if (target.includes('tenant_access_token')) {
      return { json: async () => ({ code: 0, tenant_access_token: 'tok-approval', expire: 7200 }) }
    }
    if (target.includes('/im/v1/messages')) {
      sent.push({ url: target, body: JSON.parse(init.body) })
      return { json: async () => ({ code: 0, data: { message_id: 'om_1' } }) }
    }
    throw new Error(`未预期的请求：${target}`)
  }
  return { sent, restore: () => { globalThis.fetch = original } }
}

/** 挂载插件（用 webhook 传卡片回调，避免测试里去连长连接）。 */
function mount(overrides = {}) {
  const webServer = fakeWebServer()
  const entry = { options: { id: 'feishu-notify', name: 'dsh-feishu-notify', config: {} }, fiber: { state: 2 } }
  const mounted = fakeCtx({ roots: [{ id: 'root' }], webServer, entry })
  apply(mounted.ctx, {
    channels: { feishu: { enabled: true, useAppBot: true, appId: overrides.appId ?? 'cli_appr_test', appSecret: 'sec', receiveChatIds: ['oc_dm'] } },
    inbound: { enabled: true, dryRun: false, requirePrefix: false, allowedChatIds: ['oc_dm'], allowedUserIds: ['ou_me'] },
    interactive: { enabled: true, timeoutMs: 60_000, cardTransport: 'webhook', allowFromUsers: ['ou_me'] },
    ...overrides.config,
  })
  const page = webServer.routes.find((item) => item.path === PREFIX)
  const callback = webServer.routes.find((item) => item.path === CALLBACK)
  assert.ok(page, '配置页路由未注册')
  assert.ok(callback, '回调路由未注册')
  const approvalHandler = (mounted.ctx.handlers.get('approval/request') ?? [])[0]
  if (overrides.expectHandler !== false) assert.ok(approvalHandler, '没有接管 approval/request')
  return { ...mounted, page, callback, approvalHandler }
}

/** 发一个 POST 到回调端点。 */
async function postCallback(route, body) {
  const res = fakeResponse()
  await route.handler(fakeRequest({ method: 'POST', url: CALLBACK, body }), res)
  if (res.state.status === 0) await waitFor(() => res.state.status !== 0, 'callback response')
  return res
}

/** 造一条飞书消息事件（文字回复）。 */
function textEvent(text, { chatId = 'oc_dm', userId = 'ou_me' } = {}) {
  return {
    schema: '2.0',
    header: { event_type: 'im.message.receive_v1', token: 'tok' },
    event: {
      sender: { sender_id: { open_id: userId } },
      message: { chat_id: chatId, chat_type: 'p2p', message_id: 'om_1', content: JSON.stringify({ text }), mentions: [] },
    },
  }
}

/** 造一条卡片按钮点击事件。 */
function cardEvent(value, { openId = 'ou_me' } = {}) {
  return {
    schema: '2.0',
    header: { event_type: 'card.action.trigger', token: 'tok' },
    event: { operator: { open_id: openId }, action: { value } },
  }
}

test('审批：发带按钮的卡片，文字回「允许」后就地生效', async () => {
  const feishu = mockFeishu()
  try {
    const { callback, approvalHandler } = mount({ appId: 'cli_appr_text' })
    let nextCalled = false
    const outcomePromise = approvalHandler(
      { id: 'ap-1', toolName: 'pwsh', reason: '需要写入工作区', agent: { session: { id: 'root' } } },
      () => { nextCalled = true; return Promise.resolve('unavailable') },
    )

    await waitFor(() => feishu.sent.length === 1, '审批卡片')
    const card = JSON.parse(feishu.sent[0].body.content)
    assert.equal(feishu.sent[0].body.msg_type, 'interactive')
    assert.equal(feishu.sent[0].body.receive_id, 'oc_dm')
    const action = card.elements.find((item) => item.tag === 'action')
    assert.deepEqual(action.actions.map((item) => item.value.outcome), ['allowed-once', 'rejected'])
    assert.match(card.elements[0].text.content, /pwsh/)

    // 文字回复
    const res = await postCallback(callback, textEvent('允许'))
    assert.equal(res.state.status, 200)
    assert.equal(res.json().approval, 'allowed-once')
    assert.equal(await outcomePromise, 'allowed-once')
    assert.equal(nextCalled, false, '已经决定就不该再交还 GUI')
  } finally {
    feishu.restore()
  }
})

test('审批：点卡片按钮生效，并回一个就地更新的结果卡', async () => {
  const feishu = mockFeishu()
  try {
    const { callback, approvalHandler } = mount({ appId: 'cli_appr_button' })
    const outcomePromise = approvalHandler(
      { id: 'ap-2', toolName: 'write_file', agent: { session: { id: 'root' } } },
      () => Promise.resolve('unavailable'),
    )
    await waitFor(() => feishu.sent.length === 1, '审批卡片')

    const res = await postCallback(callback, cardEvent({ kind: 'approval', id: 'ap-2', outcome: 'rejected' }))
    assert.equal(res.state.status, 200)
    const payload = res.json()
    assert.equal(payload.toast.type, 'success')
    assert.match(payload.toast.content, /已拒绝/)
    assert.equal(payload.card.type, 'raw')
    assert.equal(payload.card.data.header.template, 'red')
    assert.equal(await outcomePromise, 'rejected')
  } finally {
    feishu.restore()
  }
})

test('审批：名单外的人点按钮不生效，审批仍在等', async () => {
  const feishu = mockFeishu()
  try {
    const { callback, approvalHandler } = mount({ appId: 'cli_appr_stranger' })
    const outcomePromise = approvalHandler(
      { id: 'ap-3', toolName: 'pwsh', agent: { session: { id: 'root' } } },
      () => Promise.resolve('unavailable'),
    )
    await waitFor(() => feishu.sent.length === 1, '审批卡片')

    const res = await postCallback(callback, cardEvent({ kind: 'approval', id: 'ap-3', outcome: 'allowed-once' }, { openId: 'ou_stranger' }))
    const payload = res.json()
    assert.equal(payload.toast.type, 'error')
    assert.match(payload.toast.content, /没有权限/)

    // 用文字也不行
    const textRes = await postCallback(callback, textEvent('允许', { userId: 'ou_stranger' }))
    assert.match(JSON.stringify(textRes.json()), /不在白名单|没有权限/)

    // 自己点才行
    await postCallback(callback, cardEvent({ kind: 'approval', id: 'ap-3', outcome: 'allowed-once' }))
    assert.equal(await outcomePromise, 'allowed-once')
  } finally {
    feishu.restore()
  }
})

test('审批：卡片发不出去时立刻回落 next()，不阻塞流程', async () => {
  const original = globalThis.fetch
  globalThis.fetch = async (url) => {
    const target = String(url)
    if (target.includes('tenant_access_token')) return { json: async () => ({ code: 0, tenant_access_token: 'tok-broken', expire: 7200 }) }
    return { json: async () => ({ code: 99991663, msg: 'no permission' }) }
  }
  try {
    const { approvalHandler } = mount({ appId: 'cli_appr_broken' })
    let nextCalled = false
    const outcome = await approvalHandler(
      { id: 'ap-4', toolName: 'pwsh', agent: { session: { id: 'root' } } },
      () => { nextCalled = true; return Promise.resolve('unavailable') },
    )
    assert.equal(nextCalled, true)
    assert.equal(outcome, 'unavailable')
  } finally {
    globalThis.fetch = original
  }
})

test('审批：普通文本不会被当成审批回复消费', async () => {
  const feishu = mockFeishu()
  try {
    const { callback, approvalHandler } = mount({ appId: 'cli_appr_plain' })
    const outcomePromise = approvalHandler(
      { id: 'ap-5', toolName: 'pwsh', agent: { session: { id: 'root' } } },
      () => Promise.resolve('unavailable'),
    )
    await waitFor(() => feishu.sent.length === 1, '审批卡片')

    const res = await postCallback(callback, textEvent('帮我把周报整理成 docx'))
    // 没有 pending 命中 → 落到普通指令链路（这里 agents 是假的，可能报提交失败，但不会是 approval）
    assert.equal(res.json().approval, undefined)
    assert.equal(await Promise.race([outcomePromise, Promise.resolve('still-waiting')]), 'still-waiting')
  } finally {
    feishu.restore()
  }
})

test('自检接口：发真卡片、等你点、把结论回显', async () => {
  const feishu = mockFeishu()
  try {
    const { page, callback } = mount({ appId: 'cli_appr_selftest' })

    // 取页面令牌
    const pageRes = fakeResponse()
    await page.handler(fakeRequest({ url: PREFIX }), pageRes)
    const token = pageRes.state.body.match(/name="feishu-notify-token" content="([^"]+)"/)[1]

    // 发起自检：这个请求会一直挂到用户点击为止
    const res = fakeResponse()
    const pendingResponse = Promise.resolve(
      page.handler(fakeRequest({ method: 'POST', url: `${PREFIX}/api/approval-test`, headers: { 'x-feishu-notify-token': token }, body: {} }), res),
    )

    await waitFor(() => feishu.sent.length === 1, '自检卡片')
    const card = JSON.parse(feishu.sent[0].body.content)
    const action = card.elements.find((item) => item.tag === 'action')
    const id = action.actions[0].value.id
    assert.match(id, /^test-/)

    // 点「允许一次」
    const clickRes = await postCallback(callback, cardEvent({ kind: 'approval', id, outcome: 'allowed-once' }))
    assert.equal(clickRes.json().toast.type, 'success')

    await pendingResponse
    assert.equal(res.state.status, 200)
    assert.equal(res.json().outcome, 'allowed-once')
  } finally {
    feishu.restore()
  }
})

test('审批：兼容瀑布把 this 一起传下来（(scopedThis, request, next)）', async () => {
  const feishu = mockFeishu()
  try {
    const { callback, approvalHandler } = mount({ appId: 'cli_appr_scope' })
    // 真实宿主里 `this` 也可能带 agent，参数识别必须挑中真正的 request
    const scopedThis = { agent: { session: { id: 'root' } } }
    const request = { id: 'ap-scope', toolName: 'pwsh', reason: '带 this 的形状', agent: { session: { id: 'root' } } }
    const outcomePromise = approvalHandler(scopedThis, request, () => Promise.resolve('unavailable'))

    await waitFor(() => feishu.sent.length === 1, '审批卡片')
    const card = JSON.parse(feishu.sent[0].body.content)
    const action = card.elements.find((item) => item.tag === 'action')
    assert.equal(action.actions[0].value.id, 'ap-scope', '应当用真正的 request，而不是 this')

    await postCallback(callback, textEvent('允许'))
    assert.equal(await outcomePromise, 'allowed-once')
  } finally {
    feishu.restore()
  }
})

test('审批：处理过程抛错时交还 GUI，不把异常抛给宿主', async () => {
  const feishu = mockFeishu()
  try {
    const { approvalHandler } = mount({ appId: 'cli_appr_throw' })
    const broken = { id: 'ap-throw', toolName: 'pwsh', get agent() { throw new Error('boom') } }
    let nextCalled = false
    const outcome = await approvalHandler(broken, () => { nextCalled = true; return Promise.resolve('unavailable') })
    assert.equal(nextCalled, true)
    assert.equal(outcome, 'unavailable')
  } finally {
    feishu.restore()
  }
})
test('审批：交互卡片接管后，不再补发一张纯提醒卡（避免一次审批两条消息）', async () => {
  const feishu = mockFeishu()
  try {
    const { emit } = mount({ appId: 'cli_appr_nodupe' })
    emit({ id: 'root' }, { type: 'approval/asked', time: 1500, data: { id: 'ap-no-dupe', toolName: 'pwsh', reason: '不该多一张卡' } })
    await new Promise((resolve) => setTimeout(resolve, 200))
    assert.equal(feishu.sent.length, 0, '交互卡片已经在等用户点了，不该再发提醒卡')
  } finally {
    feishu.restore()
  }
})

test('审批：交互审批关闭时，仍然发纯提醒卡（老行为不变）', async () => {
  const feishu = mockFeishu()
  try {
    const { emit } = mount({
      appId: 'cli_appr_reminder',
      expectHandler: false,
      config: { interactive: { enabled: false, timeoutMs: 60_000, cardTransport: 'webhook', allowFromUsers: ['ou_me'] } },
    })
    emit({ id: 'root' }, { type: 'approval/asked', time: 1500, data: { id: 'ap-reminder', toolName: 'pwsh', reason: '仍然要提醒' } })
    await waitFor(() => feishu.sent.length === 1, '提醒卡')
    assert.match(JSON.stringify(feishu.sent[0].body), /等待你确认/)
  } finally {
    feishu.restore()
  }
})