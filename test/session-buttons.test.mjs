/**
 * 通知卡片上的三个按钮：重试 / 继续 / 新开会话。
 *
 * 走的是真实的链路：`card.action.trigger` → 回调路由 → `handleCardAction` →
 * `runSessionAction` → `enqueue()` / `agents.create()`。
 */
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply } from '../lib/index.js'
import { fakeCtx, fakeWebServer, fakeRequest, fakeResponse, waitFor, closeAllServers } from './helpers.mjs'

after(closeAllServers)

const PREFIX = '/plugins/feishu-notify'
const CALLBACK = `${PREFIX}/callback`
const SESSION = 'session-aaaa1111'

/** 拦截飞书接口，只记录发出去了什么。 */
function mockFeishu() {
  const sent = []
  const original = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    const target = String(url)
    if (target.includes('tenant_access_token')) return { json: async () => ({ code: 0, tenant_access_token: 'tok-b', expire: 7200 }) }
    if (target.includes('/im/v1/messages')) {
      sent.push({ url: target, body: JSON.parse(init.body) })
      return { json: async () => ({ code: 0, data: { message_id: 'om_b' } }) }
    }
    throw new Error(`未预期的请求：${target}`)
  }
  return { sent, restore: () => { globalThis.fetch = original } }
}

/**
 * 挂一个插件实例。
 * @param options - allowedUsers（「允许操作的人」白名单）/ withAgent（是否有一个运行中的会话）。
 */
function mount({ allowedUsers = ['ou_me'], withAgent = true, inbox = { a: [] } } = {}) {
  const roots = withAgent
    ? [{
        id: SESSION,
        status: 'running',
        session: { id: SESSION },
        options: { provider: 'deepseek-official', model: 'deepseek-flash' },
        followup: (message) => inbox.a.push(message.content?.[0]?.text ?? ''),
      }]
    : []
  const webServer = fakeWebServer()
  const entry = { options: { id: 'feishu-notify', name: 'dsh-feishu-notify', config: {} }, fiber: { state: 2 } }
  const mounted = fakeCtx({ roots, webServer, entry, extraServices: { sessionProjections: { snapshot: () => ({ values: { title: { title: '' } } }) } } })
  apply(mounted.ctx, {
    channels: { feishu: { enabled: true, useAppBot: true, appId: 'cli_btn', appSecret: 'sec', receiveChatIds: ['oc_dm'] } },
    inbound: { enabled: true, dryRun: false, requirePrefix: false, allowedChatIds: ['oc_dm'], allowedUserIds: ['ou_me'] },
    interactive: { enabled: true, timeoutMs: 60_000, cardTransport: 'webhook', allowFromUsers: allowedUsers },
  })
  const callback = webServer.routes.find((item) => item.path === CALLBACK)
  assert.ok(callback, '回调路由未注册')
  return { mounted, callback, inbox }
}

/** 造一个卡片按钮点击事件。 */
function cardAction(value, { openId = 'ou_me', chatId = 'oc_dm' } = {}) {
  return {
    schema: '2.0',
    header: { event_type: 'card.action.trigger', token: 'tok' },
    event: { operator: { open_id: openId }, action: { value }, context: { open_chat_id: chatId } },
  }
}

async function post(callback, body) {
  const res = fakeResponse()
  await callback.handler(fakeRequest({ method: 'POST', url: CALLBACK, body }), res)
  await waitFor(() => res.state.status !== 0, 'callback')
  return res
}

/** 让插件记下这个会话的「上一条指令」。 */
function rememberPrompt(mounted, text) {
  mounted.emit({ id: SESSION, session: { id: SESSION } }, {
    type: 'user/message',
    time: 1000,
    data: { content: [{ type: 'text', text }], source: { kind: 'user' } },
  })
}

test('按钮：重试把上一条指令重新交给同一个会话', async () => {
  const feishu = mockFeishu()
  try {
    const { mounted, callback, inbox } = mount()
    rememberPrompt(mounted, '帮我看下构建日志')

    const res = await post(callback, cardAction({ kind: 'session', action: 'retry', sessionId: SESSION }))
    assert.equal(res.state.status, 200)
    assert.equal(res.json().toast.type, 'success')
    assert.deepEqual(inbox.a, ['帮我看下构建日志'])
  } finally {
    feishu.restore()
  }
})

test('通知卡片真的带按钮（整条链路：turn/end → dispatch → 飞书卡片）', async () => {
  const feishu = mockFeishu()
  try {
    const { mounted } = mount()
    const session = { id: SESSION, session: { id: SESSION } }
    mounted.emit(session, { type: 'turn/start', time: 1000, data: { turn: 1 } })
    mounted.emit(session, { type: 'user/message', time: 1005, data: { content: [{ type: 'text', text: '帮我看下构建日志' }], source: { kind: 'user' } } })
    mounted.emit(session, { type: 'assistant/message', time: 2000, data: { turn: 1, step: 2, message: { content: [{ type: 'text', text: '日志看过了，没问题' }] } } })
    mounted.emit(session, { type: 'turn/end', time: 3000, data: { turn: 1, reason: { kind: 'completed' } } })

    await waitFor(() => feishu.sent.length >= 1, '通知')
    // 真实发出去的 content 是卡片 JSON 字符串
    const content = String(feishu.sent[0].body.content)
    assert.match(content, /"tag":"action"/, '卡片里没有按钮行（summarize 把 actions 丢了？）')
    assert.match(content, /重试/)
    assert.match(content, /新开会话/)
    assert.match(content, /"kind":"session"/)
  } finally {
    feishu.restore()
  }
})

test('按钮：继续就是往那个会话发「继续」', async () => {
  const feishu = mockFeishu()
  try {
    const { callback, inbox } = mount()
    const res = await post(callback, cardAction({ kind: 'session', action: 'continue', sessionId: SESSION }))
    assert.equal(res.json().toast.type, 'success')
    assert.deepEqual(inbox.a, ['继续'])
  } finally {
    feishu.restore()
  }
})

test('按钮：新开会话走 agents.create，带上当前项目目录和模型', async () => {
  const feishu = mockFeishu()
  try {
    const { mounted, callback } = mount()
    const res = await post(callback, cardAction({ kind: 'session', action: 'new', sessionId: SESSION }))
    assert.equal(res.json().toast.type, 'success')
    assert.equal(mounted.created.length, 1)
    assert.equal(mounted.created[0].options.agentOptions.model, 'deepseek-flash')
    // 不投任何内容：新会话建好，等用户在飞书里发第一条
    assert.deepEqual(mounted.createdInbox, [])
  } finally {
    feishu.restore()
  }
})

test('按钮：重启后没有运行中的会话，新开会话也能借到模型（实测踩过 no-model-anchor）', async () => {
  const feishu = mockFeishu()
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'btn-new-'))
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = homeDir
  try {
    // 磁盘上有个历史会话：模型和项目目录都在里面
    const indexDir = path.join(homeDir, 'storages', 'session_projcache', 'sessions')
    fs.mkdirSync(indexDir, { recursive: true })
    fs.writeFileSync(path.join(indexDir, `${SESSION}.json`), JSON.stringify({
      record: {
        identity: { cwd: 'D:\\proj\\app', createdAt: 1000 },
        rows: {
          title: { val: '飞书' },
          modelSelection: { val: { lastUsed: { provider: 'deepseek-official', model: 'deepseek-flash' } } },
        },
      },
    }), 'utf8')

    const { mounted, callback } = mount({ withAgent: false })
    const res = await post(callback, cardAction({ kind: 'session', action: 'new', sessionId: SESSION }))
    assert.equal(res.json().toast.type, 'success', `新建失败：${res.json().toast.content}`)
    assert.equal(mounted.created.length, 1)
    assert.equal(mounted.created[0].options.agentOptions.model, 'deepseek-flash', '应当从索引里借到模型')
    assert.equal(mounted.created[0].options.meta.cwd, 'D:\\proj\\app', '应当沿用那个会话的项目目录')
  } finally {
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    feishu.restore()
  }
})

test('按钮：没记到上一条指令时重试给出可操作提示，不乱发', async () => {
  const feishu = mockFeishu()
  try {
    const { callback, inbox } = mount()
    const res = await post(callback, cardAction({ kind: 'session', action: 'retry', sessionId: SESSION }))
    assert.equal(res.json().toast.type, 'error')
    assert.match(res.json().toast.content, /直接把内容发给我/)
    assert.deepEqual(inbox.a, [])
  } finally {
    feishu.restore()
  }
})

test('按钮：不在白名单的人点了没反应', async () => {
  const feishu = mockFeishu()
  try {
    const { callback, inbox } = mount({ allowedUsers: ['ou_me'] })
    const res = await post(callback, cardAction({ kind: 'session', action: 'continue', sessionId: SESSION }, { openId: 'ou_stranger' }))
    assert.equal(res.json().toast.type, 'error')
    assert.match(res.json().toast.content, /没有权限/)
    assert.deepEqual(inbox.a, [])
  } finally {
    feishu.restore()
  }
})

test('按钮：白名单为空时拒绝（不是放行）', async () => {
  const feishu = mockFeishu()
  try {
    // allowFromUsers 空会回退到 inbound.allowedUserIds，两者都清空才是「没配」
    const webServer = fakeWebServer()
    const entry = { options: { id: 'feishu-notify', name: 'dsh-feishu-notify', config: {} }, fiber: { state: 2 } }
    const inbox = { a: [] }
    const mounted = fakeCtx({
      roots: [{ id: SESSION, status: 'running', session: { id: SESSION }, followup: (m) => inbox.a.push(m.content?.[0]?.text ?? '') }],
      webServer,
      entry,
    })
    apply(mounted.ctx, {
      channels: { feishu: { enabled: true, useAppBot: true, appId: 'cli_btn2', appSecret: 'sec', receiveChatIds: ['oc_dm'] } },
      inbound: { enabled: true, dryRun: false, requirePrefix: false, allowedChatIds: ['oc_dm'], allowedUserIds: [] },
      interactive: { enabled: true, timeoutMs: 60_000, cardTransport: 'webhook', allowFromUsers: [] },
    })
    const callback = webServer.routes.find((item) => item.path === CALLBACK)
    const res = await post(callback, cardAction({ kind: 'session', action: 'continue', sessionId: SESSION }))
    assert.equal(res.json().toast.type, 'error')
    assert.match(res.json().toast.content, /允许操作的人/)
    assert.deepEqual(inbox.a, [])
  } finally {
    feishu.restore()
  }
})