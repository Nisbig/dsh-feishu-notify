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
function mount({ allowedUsers = ['ou_me'], withAgent = true, inbox = { a: [] }, roots, config = {}, extraServices = {} } = {}) {
  const list = roots !== undefined
    ? roots
    : (withAgent
        ? [{
            id: SESSION,
            status: 'running',
            session: { id: SESSION },
            options: { provider: 'deepseek-official', model: 'deepseek-flash' },
            followup: (message) => inbox.a.push(message.content?.[0]?.text ?? ''),
          }]
        : [])
  const webServer = fakeWebServer()
  const entry = { options: { id: 'feishu-notify', name: 'dsh-feishu-notify', config: {} }, fiber: { state: 2 } }
  const mounted = fakeCtx({ roots: list, webServer, entry, extraServices: { sessionProjections: { snapshot: () => ({ values: { title: { title: '' } } }) }, ...extraServices } })
  apply(mounted.ctx, {
    channels: { feishu: { enabled: true, useAppBot: true, appId: 'cli_btn', appSecret: 'sec', receiveChatIds: ['oc_dm'] } },
    inbound: { enabled: true, dryRun: false, requirePrefix: false, allowedChatIds: ['oc_dm'], allowedUserIds: ['ou_me'] },
    interactive: { enabled: true, timeoutMs: 60_000, cardTransport: 'webhook', allowFromUsers: allowedUsers },
    ...config,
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

/** 造一次「新开会话」表单提交事件。 */
function formSubmit({ title = '', group = '', dir = '', sessionId = SESSION, cardId = '' } = {}) {
  return {
    schema: '2.0',
    header: { event_type: 'card.action.trigger', token: 'tok' },
    event: {
      operator: { open_id: 'ou_me' },
      action: {
        name: `submit:${sessionId}${cardId === '' ? '' : `:${cardId}`}`,
        tag: 'button',
        form_value: {
          [`title:${sessionId}`]: title,
          [`group:${sessionId}`]: group,
          [`dir:${sessionId}`]: dir,
        },
      },
      context: { open_chat_id: 'oc_dm' },
    },
  }
}

/** 造一条飞书私聊文本消息事件（用来验证"切过去之后普通消息发给谁"）。 */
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

test('按钮：新开会话弹表单卡，提交后走 agents.create 并带上模型', async () => {
  const feishu = mockFeishu()
  try {
    const { mounted, callback } = mount()
    const opened = await post(callback, cardAction({ kind: 'session', action: 'new', sessionId: SESSION }))
    assert.equal(opened.json().toast.type, 'success')
    assert.equal(mounted.created.length, 0, '弹卡阶段不该建会话')
    // 表单卡要带上标题输入、分组下拉、目录输入和提交按钮
    const card = cardMessages(feishu.sent).map((text) => JSON.parse(text)).find((item) => JSON.stringify(item).includes('新开会话'))
    assert.ok(card, '没发新建表单卡')
    const flat = JSON.stringify(card)
    assert.match(flat, new RegExp(`title:${SESSION}`))
    assert.match(flat, new RegExp(`group:${SESSION}`))
    assert.match(flat, new RegExp(`dir:${SESSION}`))
    assert.match(flat, /form_action_type":"submit/)

    const res = await post(callback, formSubmit({ title: '周报归档' }))
    assert.equal(res.json().toast.type, 'success', `新建失败：${res.json().toast.content}`)
    assert.equal(mounted.created.length, 1)
    assert.equal(mounted.created[0].options.agentOptions.model, 'deepseek-flash')
    // 不投任何内容：新会话建好，等用户在飞书里发第一条
    assert.deepEqual(mounted.createdInbox, [])
  } finally {
    feishu.restore()
  }
})

test('按钮：重启后没有运行中的会话，填表新建也能借到模型（实测踩过 no-model-anchor）', async () => {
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
    const res = await post(callback, formSubmit({ title: '从表新建' }))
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
//#region 开关 / 历史对话 / 分组（0.30.0）

/** 取"发出去的卡片"里指定关键字的出现次数。 */
function cardMessages(sent) {
  return sent.filter((item) => item.body?.msg_type === 'interactive').map((item) => String(item.body.content))
}

test('开关：cardButtons=false 时通知卡片不带按钮', async () => {
  const feishu = mockFeishu()
  try {
    const { mounted } = mount({ config: { cardButtons: false } })
    const session = { id: SESSION, session: { id: SESSION } }
    mounted.emit(session, { type: 'turn/start', time: 1000, data: { turn: 1 } })
    mounted.emit(session, { type: 'turn/end', time: 3000, data: { turn: 1, reason: { kind: 'completed' } } })
    await waitFor(() => feishu.sent.length >= 1, '通知')
    const content = String(feishu.sent[0].body.content)
    assert.equal(content.includes('"tag":"button"'), false, '关掉开关后不该有按钮')
  } finally {
    feishu.restore()
  }
})

test('开关：默认（不配置）通知卡片带按钮', async () => {
  const feishu = mockFeishu()
  try {
    const { mounted } = mount()
    const session = { id: SESSION, session: { id: SESSION } }
    mounted.emit(session, { type: 'turn/start', time: 1000, data: { turn: 1 } })
    mounted.emit(session, { type: 'turn/end', time: 3000, data: { turn: 1, reason: { kind: 'completed' } } })
    await waitFor(() => feishu.sent.length >= 1, '通知')
    const content = String(feishu.sent[0].body.content)
    assert.match(content, /"tag":"button"/)
    assert.match(content, /历史对话/)
  } finally {
    feishu.restore()
  }
})

test('历史对话：点按钮会另发一张会话选择卡（不覆盖原通知）', async () => {
  const feishu = mockFeishu()
  try {
    const { callback } = mount()
    const res = await post(callback, cardAction({ kind: 'session', action: 'history', sessionId: SESSION }))
    assert.equal(res.json().toast.type, 'success')
    await waitFor(() => cardMessages(feishu.sent).length >= 1, '选择卡')
    const cards = cardMessages(feishu.sent)
    assert.ok(cards.some((text) => text.includes('"action":"pick"')), `没发选择卡：${cards.join(' | ').slice(0, 200)}`)
    assert.ok(cards.some((text) => text.includes(SESSION)), '选择卡里应当有这个会话')
  } finally {
    feishu.restore()
  }
})

test('历史对话：选中一个就切过去，之后普通消息发给它', async () => {
  const feishu = mockFeishu()
  try {
    const inbox = { a: [], b: [] }
    const roots = [
      { id: SESSION, status: 'running', session: { id: SESSION }, followup: (m) => inbox.a.push(m.content?.[0]?.text ?? '') },
      { id: 'session-bbbb2222', status: 'running', session: { id: 'session-bbbb2222' }, followup: (m) => inbox.b.push(m.content?.[0]?.text ?? '') },
    ]
    const { callback } = mount({ roots })
    const picked = await post(callback, cardAction({ kind: 'session', action: 'pick', sessionId: 'session-bbbb2222' }))
    assert.equal(picked.json().toast.type, 'success', `切换失败：${picked.json().toast.content}`)

    // 之后发一句普通指令，应当落到刚选的会话
    const sent = await post(callback, textEvent('帮我看下构建日志'))
    assert.equal(sent.json().accepted, true, `没接住：${JSON.stringify(sent.json())}`)
    assert.deepEqual(inbox.b, ['帮我看下构建日志'])
    assert.deepEqual(inbox.a, [])
  } finally {
    feishu.restore()
  }
})

test('新开会话：表单里能选分组、能填标题，建在对应目录', async () => {
  const feishu = mockFeishu()
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'btn-group-'))
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = homeDir
  try {
    fs.mkdirSync(path.join(homeDir, 'storages'), { recursive: true })
    fs.writeFileSync(path.join(homeDir, 'storages', 'workspace.json'), JSON.stringify({
      global: { archivedSessionIds: [] },
      tables: { workspaces: { w1: { path: 'D:\\proj\\灵畿', title: '灵畿', sessionIds: [] } } },
    }), 'utf8')
    const indexDir = path.join(homeDir, 'storages', 'session_projcache', 'sessions')
    fs.mkdirSync(indexDir, { recursive: true })
    fs.writeFileSync(path.join(indexDir, `${SESSION}.json`), JSON.stringify({
      record: {
        identity: { cwd: 'D:\\proj\\app', createdAt: 1000 },
        rows: { title: { val: '飞书' }, modelSelection: { val: { lastUsed: { provider: 'deepseek-official', model: 'deepseek-flash' } } } },
      },
    }), 'utf8')

    const { mounted, callback } = mount({ withAgent: false })
    // 第一步：点「新开会话」→ 发表单卡，不直接建
    const opened = await post(callback, cardAction({ kind: 'session', action: 'new', sessionId: SESSION }))
    assert.equal(opened.json().toast.type, 'success')
    assert.equal(mounted.created.length, 0, '弹卡阶段不该建会话')

    // 第二步：从**真实卡片**里读出分组下拉的选项值，提交时用它（不是手搓）
    const card = cardMessages(feishu.sent).map((text) => JSON.parse(text)).find((item) => JSON.stringify(item).includes('新开会话'))
    assert.ok(card, '没发新建表单卡')
    const select = card.elements.flatMap((element) => element.elements ?? []).find((element) => element.tag === 'select_static')
    assert.ok(select, '表单里没有分组下拉')
    const option = select.options.find((item) => item.text?.content === '灵畿')
    assert.ok(option, `下拉里没有「灵畿」：${select.options.map((item) => item.text?.content).join('/')}`)
    assert.equal(option.value, 'w1', '下拉存的是工作区 id')

    const submitted = await post(callback, formSubmit({ title: '灵畿测试', group: option.value }))
    assert.equal(submitted.json().toast.type, 'success', `新建失败：${submitted.json().toast.content}`)
    assert.equal(mounted.created.length, 1)
    assert.equal(mounted.created[0].options.meta.cwd, 'D:\\proj\\灵畿')
  } finally {
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    feishu.restore()
  }
})

test('新开会话：填目录可以顺手新建一个分组，并把会话挂进去', async () => {
  const feishu = mockFeishu()
  const created = []
  try {
    const registry = {
      // 故意做成异步：宿主真实的 resolveByPath 是 Promise，漏 await 就会拿到 undefined/Promise
      resolveByPath: async () => undefined,
      create: async (dir) => {
        created.push(dir)
        return { id: 'w-new', title: '新分组', path: dir, attachSession: async () => {} }
      },
      get: (id) => (id === 'w-new' ? { id: 'w-new', title: '新分组', path: 'D:\\proj\\新目录', attachSession: async () => {} } : undefined),
      list: () => [],
    }
    const { mounted, callback } = mount({ extraServices: { workspaceRegistry: registry } })
    const opened = await post(callback, cardAction({ kind: 'session', action: 'new', sessionId: SESSION }))
    assert.equal(opened.json().toast.type, 'success')

    const res = await post(callback, formSubmit({ title: '新目录会话', group: '__new__', dir: 'D:\\proj\\新目录' }))
    assert.equal(res.json().toast.type, 'success', `新建失败：${res.json().toast.content}`)
    assert.deepEqual(created, ['D:\\proj\\新目录'], '没去新建分组')
    assert.equal(mounted.created.length, 1)
    assert.equal(mounted.created[0].options.meta.cwd, 'D:\\proj\\新目录', '新会话应当用新分组的目录')
  } finally {
    feishu.restore()
  }
})

//#endregion

//#region 选择卡高亮 / 中文标题 / 改名（0.30.3）

test('历史对话：选中第 2 个后，选择卡的高亮要跟着挪过去（不再停在 1）', async () => {
  const feishu = mockFeishu()
  try {
    const roots = [
      { id: SESSION, status: 'running', session: { id: SESSION }, followup: () => {} },
      { id: 'session-bbbb2222', status: 'running', session: { id: 'session-bbbb2222' }, followup: () => {} },
    ]
    const { callback } = mount({ roots })
    const res = await post(callback, cardAction({ kind: 'session', action: 'pick', sessionId: 'session-bbbb2222' }))
    const body = res.json()
    assert.equal(body.toast.type, 'success')
    // 回调里要带回更新后的卡片：蓝框（type=primary）必须在刚选的那个上
    assert.ok(body.card, 'pick 的响应里没有更新卡片')
    const card = body.card.data
    const buttons = card.elements.flatMap((element) => element.actions ?? [])
    const highlighted = buttons.filter((button) => button.type === 'primary').map((button) => button.value.sessionId)
    assert.deepEqual(highlighted, ['session-bbbb2222'], `高亮还在：${highlighted.join(',')}`)
  } finally {
    feishu.restore()
  }
})

test('新开会话：卡片建出来的会话有中文默认标题（不再是英文自动名）', async () => {
  const feishu = mockFeishu()
  const renamed = []
  try {
    const { callback } = mount({ extraServices: { sessionTitle: { rename: async (session, title) => { renamed.push({ id: session?.id, title }); return { title } } } } })
    const res = await post(callback, cardAction({ kind: 'session', action: 'new-here', group: '', sessionId: SESSION }))
    assert.equal(res.json().toast.type, 'success', `新建失败：${res.json().toast.content}`)
    assert.equal(renamed.length, 1)
    assert.match(renamed[0].title, /^飞书 · \d{2}-\d{2} \d{2}:\d{2}$/, `标题不对：${renamed[0].title}`)
  } finally {
    feishu.restore()
  }
})

test('改名：「改名 新标题」把当前会话改名，并进路由清单', async () => {
  const feishu = mockFeishu()
  const renamed = []
  try {
    const { callback } = mount({ extraServices: { sessionTitle: { rename: async (session, title) => { renamed.push({ id: session?.id, title }); return { title } } } } })
    const res = await post(callback, textEvent('改名 周报整理'))
    assert.equal(res.state.status, 200)
    assert.equal(res.json().renamed, true, `改名没生效：${JSON.stringify(res.json())}`)
    assert.equal(renamed.length, 1)
    assert.equal(renamed[0].title, '周报整理')
    assert.equal(renamed[0].id, SESSION)
    await waitFor(() => feishu.sent.length >= 1, '回执')
    const texts = feishu.sent.map((item) => JSON.stringify(item.body.content))
    assert.ok(texts.some((text) => text.includes('已改名')), `没回执：${texts.join(' | ')}`)
  } finally {
    feishu.restore()
  }
})

test('改名：「改名的事情怎么办」这种普通句子不会被当成命令', async () => {
  const feishu = mockFeishu()
  const renamed = []
  try {
    const { callback, inbox } = mount({ extraServices: { sessionTitle: { rename: async (session, title) => { renamed.push({ title }); return { title } } } } })
    const res = await post(callback, textEvent('改名的事情怎么办'))
    assert.equal(res.json().renamed, undefined)
    assert.equal(renamed.length, 0, '不该改名')
    assert.deepEqual(inbox.a, ['改名的事情怎么办'], '应当当普通指令投递')
  } finally {
    feishu.restore()
  }
})

//#endregion

//#region 新建后切换目标 + 第一句当标题（0.30.4）

test('新建会话后它立刻成为当前目标：下一句普通消息进新会话', async () => {
  const feishu = mockFeishu()
  try {
    const inbox = { old: [], fresh: [] }
    const roots = [{ id: SESSION, status: 'running', session: { id: SESSION }, options: { provider: 'deepseek-official', model: 'deepseek-flash' }, followup: (m) => inbox.old.push(m.content?.[0]?.text ?? '') }]
    const { mounted, callback } = mount({ roots })
    // 卡片新建（不带内容）
    const created = await post(callback, cardAction({ kind: 'session', action: 'new-here', group: '', sessionId: SESSION }))
    assert.equal(created.json().toast.type, 'success', `新建失败：${created.json().toast.content}`)
    const newAgent = mounted.created[0].agent
    newAgent.followup = (m) => inbox.fresh.push(m.content?.[0]?.text ?? '')

    // 紧接着发一句普通消息：必须落到新会话
    const sent = await post(callback, textEvent('哈哈'))
    assert.equal(sent.json().accepted, true)
    assert.deepEqual(inbox.fresh, ['哈哈'], '新会话没收到第一句')
    assert.deepEqual(inbox.old, [], '不该再发给旧会话')
  } finally {
    feishu.restore()
  }
})

test('新建的空会话拿到第一句话后，标题就是那句话（中文原文，不用模型起名）', async () => {
  const feishu = mockFeishu()
  const renamed = []
  try {
    const { mounted, callback } = mount({ extraServices: { sessionTitle: { rename: async (session, title) => { renamed.push({ id: session?.id, title }); return { title } } } } })
    const created = await post(callback, cardAction({ kind: 'session', action: 'new-here', group: '', sessionId: SESSION }))
    assert.equal(created.json().toast.type, 'success')
    const newId = mounted.created[0].id

    // 模拟宿主把第一句话推下来
    mounted.emit({ id: newId, session: { id: newId } }, {
      type: 'user/message',
      time: 2000,
      data: { content: [{ type: 'text', text: '整理本周周报' }], source: { kind: 'user' } },
    })
    await waitFor(() => renamed.some((item) => item.id === newId), '按第一句改名')
    const final = renamed.filter((item) => item.id === newId).pop()
    assert.equal(final.title, '整理本周周报')
  } finally {
    feishu.restore()
  }
})

//#endregion

//#region 分组成员关系（0.30.5）

/** 假的工作区注册表：记录 attachSession 调用。 */
function fakeWorkspaceRegistry() {
  const attached = []
  const workspaces = [
    { id: 'w1', title: '日常', path: 'D:\\DSHdata\\日常', sessionIds: [], attachSession: async (id) => { attached.push({ workspaceId: 'w1', sessionId: id }) } },
  ]
  return {
    attached,
    registry: {
      list: () => workspaces,
      get: (id) => workspaces.find((item) => item.id === id),
    },
  }
}

test('按分组新建：除了设 cwd，还要调 workspaceRegistry.attachSession 才算进分组', async () => {
  const feishu = mockFeishu()
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'btn-group2-'))
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = homeDir
  try {
    fs.mkdirSync(path.join(homeDir, 'storages'), { recursive: true })
    fs.writeFileSync(path.join(homeDir, 'storages', 'workspace.json'), JSON.stringify({
      global: { archivedSessionIds: [] },
      tables: { workspaces: { w1: { path: 'D:\\DSHdata\\日常', title: '日常', sessionIds: [] } } },
    }), 'utf8')
    const { attached, registry } = fakeWorkspaceRegistry()
    const { mounted, callback } = mount({ extraServices: { workspaceRegistry: registry } })
    const res = await post(callback, cardAction({ kind: 'session', action: 'new-here', group: '日常', sessionId: SESSION }))
    assert.equal(res.json().toast.type, 'success', `新建失败：${res.json().toast.content}`)
    const newId = mounted.created[0].id
    assert.deepEqual(attached, [{ workspaceId: 'w1', sessionId: newId }], '没把新会话挂到分组')
    assert.equal(mounted.created[0].options.meta.cwd, 'D:\\DSHdata\\日常')
  } finally {
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    feishu.restore()
  }
})

test('「分组 日常」命令：把当前会话挂到指定分组', async () => {
  const feishu = mockFeishu()
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'btn-group3-'))
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = homeDir
  try {
    fs.mkdirSync(path.join(homeDir, 'storages'), { recursive: true })
    fs.writeFileSync(path.join(homeDir, 'storages', 'workspace.json'), JSON.stringify({
      global: { archivedSessionIds: [] },
      tables: { workspaces: { w1: { path: 'D:\\DSHdata\\日常', title: '日常', sessionIds: [] } } },
    }), 'utf8')
    const { attached, registry } = fakeWorkspaceRegistry()
    const { callback } = mount({ extraServices: { workspaceRegistry: registry } })
    const res = await post(callback, textEvent('分组 日常'))
    assert.equal(res.state.status, 200)
    assert.equal(res.json().grouped, true, `归组失败：${JSON.stringify(res.json())}`)
    assert.deepEqual(attached, [{ workspaceId: 'w1', sessionId: SESSION }])
  } finally {
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    feishu.restore()
  }
})

test('「分组 不存在」给出可操作提示，不乱挂', async () => {
  const feishu = mockFeishu()
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'btn-group4-'))
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = homeDir
  try {
    fs.mkdirSync(path.join(homeDir, 'storages'), { recursive: true })
    fs.writeFileSync(path.join(homeDir, 'storages', 'workspace.json'), JSON.stringify({
      global: { archivedSessionIds: [] },
      tables: { workspaces: { w1: { path: 'D:\\DSHdata\\日常', title: '日常', sessionIds: [] } } },
    }), 'utf8')
    const { attached, registry } = fakeWorkspaceRegistry()
    const { callback } = mount({ extraServices: { workspaceRegistry: registry } })
    const res = await post(callback, textEvent('分组 不存在的分组'))
    assert.equal(res.json().grouped, false)
    assert.equal(res.json().reason, 'no-workspace')
    assert.deepEqual(attached, [])
  } finally {
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    feishu.restore()
  }
})

//#endregion

//#region 表单校验（0.31.1）

test('表单：新建分组只填名字 → 自动建在当前项目的同级目录下', async () => {
  const feishu = mockFeishu()
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'btn-name-'))
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = homeDir
  try {
    const projectDir = path.join(homeDir, '个人项目')
    fs.mkdirSync(projectDir, { recursive: true })
    const createdDirs = []
    const registry = {
      resolveByPath: async () => undefined,
      create: async (dir) => { createdDirs.push(dir); return { id: 'w-name', title: '周报', path: dir, attachSession: async () => {} } },
      get: (id) => (id === 'w-name' ? { id: 'w-name', title: '周报', path: createdDirs[0], attachSession: async () => {} } : undefined),
      list: () => [],
    }
    const { mounted, callback } = mount({
      extraServices: { workspaceRegistry: registry, fs: { processPath: () => projectDir } },
    })
    await post(callback, cardAction({ kind: 'session', action: 'new', sessionId: SESSION }))
    const res = await post(callback, formSubmit({ title: '周报会话', group: '__new__', dir: '周报' }))
    assert.equal(res.json().toast.type, 'success', `新建失败：${res.json().toast.content}`)
    const expected = path.join(homeDir, '周报')
    assert.deepEqual(createdDirs, [expected], '应当在项目的同级目录下建分组')
    assert.ok(fs.existsSync(expected), '目录应当真的建出来')
    assert.equal(mounted.created[0].options.meta.cwd, expected)
  } finally {
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    feishu.restore()
  }
})

test('表单：选「新建分组」但名字留空 → 提示填个名字', async () => {
  const feishu = mockFeishu()
  try {
    const { mounted, callback } = mount()
    await post(callback, cardAction({ kind: 'session', action: 'new', sessionId: SESSION }))
    const res = await post(callback, formSubmit({ group: '__new__', dir: '' }))
    assert.equal(res.json().toast.type, 'error')
    assert.match(res.json().toast.content, /填个名字/)
    assert.equal(mounted.created.length, 0)
  } finally {
    feishu.restore()
  }
})

test('表单：选了已有分组、目录框却填了东西 → 忽略目录，按分组建（填错框也不炸）', async () => {
  const feishu = mockFeishu()
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'btn-form-'))
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = homeDir
  try {
    fs.mkdirSync(path.join(homeDir, 'storages'), { recursive: true })
    fs.writeFileSync(path.join(homeDir, 'storages', 'workspace.json'), JSON.stringify({
      global: { archivedSessionIds: [] },
      tables: { workspaces: { w1: { path: 'D:\\DSHdata\\日常', title: '日常', sessionIds: [] } } },
    }), 'utf8')
    const { mounted, callback } = mount()
    await post(callback, cardAction({ kind: 'session', action: 'new', sessionId: SESSION }))
    const res = await post(callback, formSubmit({ title: '别炸', group: 'w1', dir: '乱填的' }))
    assert.equal(res.json().toast.type, 'success', `新建失败：${res.json().toast.content}`)
    assert.equal(mounted.created.length, 1)
    assert.equal(mounted.created[0].options.meta.cwd, 'D:\\DSHdata\\日常')
  } finally {
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    feishu.restore()
  }
})

//#endregion

//#region 防重复点击（0.31.2）

test('防重复：同一条通知的「继续」点两次，只执行一次', async () => {
  const feishu = mockFeishu()
  try {
    const { callback, inbox } = mount()
    const action = { kind: 'session', action: 'continue', sessionId: SESSION, cardId: 'card-1' }
    const first = await post(callback, cardAction(action))
    assert.equal(first.json().toast.type, 'success')
    const second = await post(callback, cardAction(action))
    assert.equal(second.json().toast.type, 'info')
    assert.match(second.json().toast.content, /已经点过了/)
    assert.deepEqual(inbox.a, ['继续'], '只该投递一次')
  } finally {
    feishu.restore()
  }
})

test('防重复：不同按钮互不影响（继续点过，重试还能点）', async () => {
  const feishu = mockFeishu()
  try {
    const { mounted, callback, inbox } = mount()
    rememberPrompt(mounted, '帮我看下日志')
    await post(callback, cardAction({ kind: 'session', action: 'continue', sessionId: SESSION, cardId: 'card-2' }))
    const retry = await post(callback, cardAction({ kind: 'session', action: 'retry', sessionId: SESSION, cardId: 'card-2' }))
    assert.equal(retry.json().toast.type, 'success')
    assert.deepEqual(inbox.a, ['继续', '帮我看下日志'])
  } finally {
    feishu.restore()
  }
})

test('防重复：老的卡片（没有 cardId）不受影响，仍可重复点', async () => {
  const feishu = mockFeishu()
  try {
    const { callback, inbox } = mount()
    const action = { kind: 'session', action: 'continue', sessionId: SESSION }
    await post(callback, cardAction(action))
    await post(callback, cardAction(action))
    assert.deepEqual(inbox.a, ['继续', '继续'], '没有 cardId 时不能拦（兼容老卡片）')
  } finally {
    feishu.restore()
  }
})

test('防重复：表单提交成功后换成结果卡，再提交同一张表单不会建第二个会话', async () => {
  const feishu = mockFeishu()
  try {
    const { mounted, callback } = mount()
    await post(callback, cardAction({ kind: 'session', action: 'new', sessionId: SESSION, cardId: 'form-1' }))
    const first = await post(callback, formSubmit({ title: '只建一个', cardId: 'form-1' }))
    assert.equal(first.json().toast.type, 'success', `新建失败：${first.json().toast.content}`)
    assert.ok(first.json().card, '成功后应当返回替换用的结果卡')
    assert.match(JSON.stringify(first.json().card.data), /已创建/)

    const second = await post(callback, formSubmit({ title: '只建一个', cardId: 'form-1' }))
    assert.equal(second.json().toast.type, 'info')
    assert.match(second.json().toast.content, /已经提交过/)
    assert.equal(mounted.created.length, 1, '不该建出第二个会话')
  } finally {
    feishu.restore()
  }
})

//#endregion

//#region 归档 / 恢复（0.32.0）

/** 假的归档注册表。 */
function fakeArchiveRegistry(archived = []) {
  const calls = { archive: [], unarchive: [] }
  const list = new Set(archived)
  return {
    calls,
    registry: {
      get archivedSessionIds() { return [...list] },
      list: () => [],
      get: () => undefined,
      archiveSession: async (id, options) => { calls.archive.push({ id, options }); list.add(id) },
      unarchiveSession: async (id) => { calls.unarchive.push(id); list.delete(id) },
    },
  }
}

test('归档：把当前会话归档（带 stopActivity），并提示怎么恢复', async () => {
  const feishu = mockFeishu()
  try {
    const { calls, registry } = fakeArchiveRegistry()
    const { callback } = mount({ extraServices: { workspaceRegistry: registry } })
    const res = await post(callback, textEvent('归档'))
    assert.equal(res.json().archived, true, `归档失败：${JSON.stringify(res.json())}`)
    assert.deepEqual(calls.archive, [{ id: SESSION, options: { stopActivity: true } }])
    await waitFor(() => feishu.sent.length >= 1, '回执')
    const text = JSON.stringify(feishu.sent.map((item) => item.body.content))
    assert.match(text, /已归档/)
    assert.match(text, /恢复/)
  } finally {
    feishu.restore()
  }
})

test('恢复：按 id 后 4 位把归档会话捞回来', async () => {
  const feishu = mockFeishu()
  try {
    const { calls, registry } = fakeArchiveRegistry(['session-cb4efd8f-5a87-4466-b753-8fc2e6ca91f7'])
    const { callback } = mount({ extraServices: { workspaceRegistry: registry } })
    const res = await post(callback, textEvent('恢复 91f7'))
    assert.equal(res.json().unarchived, true, `恢复失败：${JSON.stringify(res.json())}`)
    assert.deepEqual(calls.unarchive, ['session-cb4efd8f-5a87-4466-b753-8fc2e6ca91f7'])
  } finally {
    feishu.restore()
  }
})

test('恢复：归档列表为空 / 找不到时都有可操作提示', async () => {
  const feishu = mockFeishu()
  try {
    const empty = fakeArchiveRegistry([])
    const first = await post(mount({ extraServices: { workspaceRegistry: empty.registry } }).callback, textEvent('恢复 91f7'))
    assert.equal(first.json().reason, 'empty')

    const some = fakeArchiveRegistry(['session-cb4efd8f-5a87-4466-b753-8fc2e6ca91f7'])
    const second = await post(mount({ extraServices: { workspaceRegistry: some.registry } }).callback, textEvent('恢复 不存在的'))
    assert.equal(second.json().reason, 'no-match')
    await waitFor(() => feishu.sent.length >= 1, '提示')
  } finally {
    feishu.restore()
  }
})

test('归档：宿主不支持时明确说不支持', async () => {
  const feishu = mockFeishu()
  try {
    const { callback } = mount()
    const res = await post(callback, textEvent('归档'))
    assert.equal(res.json().archived, false)
    assert.equal(res.json().reason, 'unsupported')
  } finally {
    feishu.restore()
  }
})

//#endregion

//#region 按钮增补 + 帮助清单（0.32.1）

test('卡片按钮：通知底部有 5 个按钮（含归档），按每行 3 个排', async () => {
  const feishu = mockFeishu()
  try {
    const { mounted } = mount()
    const session = { id: SESSION, session: { id: SESSION } }
    mounted.emit(session, { type: 'turn/start', time: 1000, data: { turn: 1 } })
    mounted.emit(session, { type: 'turn/end', time: 3000, data: { turn: 1, reason: { kind: 'completed' } } })
    await waitFor(() => feishu.sent.length >= 1, '通知')
    const card = JSON.parse(String(feishu.sent[0].body.content))
    const rows = card.elements.filter((element) => element.tag === 'action')
    assert.equal(rows.length, 2, `按钮应当分两行，实际 ${rows.length} 行`)
    assert.deepEqual(rows[0].actions.map((button) => button.text.content), ['重试', '继续', '历史对话'])
    assert.deepEqual(rows[1].actions.map((button) => button.text.content), ['新开会话', '归档'])
    assert.equal(rows[1].actions[1].value.action, 'archive')
  } finally {
    feishu.restore()
  }
})

test('卡片按钮：点「归档」把会话归档，只回一条 toast（不额外发消息）', async () => {
  const feishu = mockFeishu()
  try {
    const calls = { archive: [] }
    const registry = {
      list: () => [],
      get: () => undefined,
      archiveSession: async (id, options) => { calls.archive.push({ id, options }) },
      unarchiveSession: async () => {},
      archivedSessionIds: [],
    }
    const { callback } = mount({ extraServices: { workspaceRegistry: registry } })
    const before = feishu.sent.length
    const res = await post(callback, cardAction({ kind: 'session', action: 'archive', sessionId: SESSION, cardId: 'card-arch' }))
    assert.equal(res.json().toast.type, 'success', `归档失败：${JSON.stringify(res.json())}`)
    assert.match(res.json().toast.content, /已归档/)
    assert.deepEqual(calls.archive, [{ id: SESSION, options: { stopActivity: true } }])
    assert.equal(feishu.sent.length, before, '按钮路径不该再额外发消息')
  } finally {
    feishu.restore()
  }
})

test('帮助：把所有指令都列出来（归档/恢复/改名/分组/新建@/列表/…）', async () => {
  const feishu = mockFeishu()
  try {
    const { callback } = mount()
    const res = await post(callback, textEvent('帮助'))
    assert.equal(res.json().helped, true)
    await waitFor(() => feishu.sent.length >= 1, '帮助回执')
    const text = String(feishu.sent[0].body.content)
    const keywords = ['@标题', '@最近', '列表', '放开', '新建', '新建@', '改名', '分组', '归档', '恢复', '状态', '停止', '重试', '继续', '历史对话', '新开会话', '帮助']
    const missing = keywords.filter((word) => !text.includes(word))
    assert.deepEqual(missing, [], `帮助里缺这些指令：${missing.join('、')}`)
  } finally {
    feishu.restore()
  }
})

//#endregion

//#region 历史对话只列 GUI 里真实存在的会话（0.32.3）

test('历史对话：只列工作区登记过的会话，孤儿索引文件不出现', async () => {
  const feishu = mockFeishu()
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'btn-roster-'))
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = homeDir
  try {
    const indexDir = path.join(homeDir, 'storages', 'session_projcache', 'sessions')
    fs.mkdirSync(indexDir, { recursive: true })
    const writeSession = (id, title) => fs.writeFileSync(path.join(indexDir, `${id}.json`), JSON.stringify({
      record: {
        identity: { cwd: 'D:\\DSHdata\\x', createdAt: 1000 },
        rows: { title: { val: title }, modelSelection: { val: { lastUsed: { provider: 'deepseek-official', model: 'deepseek-flash' } } } },
      },
    }), 'utf8')
    // 两个是真实会话，三个是孤儿（旧工作区/临时目录留下的）
    writeSession('session-real1111', '真实一')
    writeSession('session-real2222', '真实二')
    for (const orphan of ['session-orphan1', 'session-orphan2', 'session-orphan3']) writeSession(orphan, '孤儿')

    const registry = {
      list: () => [
        { id: 'w1', title: '日常', path: 'D:\\DSHdata\\日常', sessionIds: ['session-real1111', 'session-real2222'], attachSession: async () => {} },
      ],
      get: () => undefined,
      archivedSessionIds: [],
    }
    const { callback } = mount({ roots: [], extraServices: { workspaceRegistry: registry } })
    const res = await post(callback, cardAction({ kind: 'session', action: 'history', sessionId: 'session-real1111' }))
    assert.equal(res.json().toast.type, 'success')
    const card = feishu.sent.map((item) => JSON.parse(String(item.body.content))).find((item) => JSON.stringify(item).includes('历史对话'))
    assert.ok(card, '没发选择卡')
    const buttons = card.elements.flatMap((element) => element.actions ?? [])
    const ids = buttons.map((button) => button.value.sessionId).sort()
    assert.deepEqual(ids, ['session-real1111', 'session-real2222'], `列出来的不对：${ids.join(',')}`)
  } finally {
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    feishu.restore()
  }
})

test('历史对话：拿不到工作区登记表时退回老逻辑（不能让列表空着）', async () => {
  const feishu = mockFeishu()
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'btn-roster2-'))
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = homeDir
  try {
    const indexDir = path.join(homeDir, 'storages', 'session_projcache', 'sessions')
    fs.mkdirSync(indexDir, { recursive: true })
    fs.writeFileSync(path.join(indexDir, 'session-solo1.json'), JSON.stringify({
      record: { identity: { cwd: 'D:\\p', createdAt: 1 }, rows: { title: { val: '只有一个' } } },
    }), 'utf8')
    const { callback } = mount({ roots: [], extraServices: {} })
    await post(callback, cardAction({ kind: 'session', action: 'history', sessionId: '' }))
    const card = feishu.sent.map((item) => JSON.parse(String(item.body.content))).find((item) => JSON.stringify(item).includes('历史对话'))
    assert.ok(card, '没发选择卡')
    const buttons = card.elements.flatMap((element) => element.actions ?? [])
    assert.deepEqual(buttons.map((button) => button.value.sessionId), ['session-solo1'])
  } finally {
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    feishu.restore()
  }
})

//#endregion

test('历史对话：登记在工作区但一个字没聊的空会话也不列（GUI 也不显示它）', async () => {
  const feishu = mockFeishu()
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'btn-empty-'))
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = homeDir
  try {
    const indexDir = path.join(homeDir, 'storages', 'session_projcache', 'sessions')
    fs.mkdirSync(indexDir, { recursive: true })
    const write = (id, rows) => fs.writeFileSync(path.join(indexDir, `${id}.json`), JSON.stringify({
      record: { identity: { cwd: 'D:\\DSHdata\\x', createdAt: 1000 }, rows },
    }), 'utf8')
    // 有内容的
    write('session-full1111', { title: { val: '真会话' }, titleInput: { val: { first: { text: '干活' } } } })
    // 空会话：title=null，没有 titleInput
    write('session-empty222', { title: { val: null } })

    const registry = {
      list: () => [{ id: 'w1', title: '日常', path: 'D:\\DSHdata\\日常', sessionIds: ['session-full1111', 'session-empty222'], attachSession: async () => {} }],
      get: () => undefined,
      archivedSessionIds: [],
    }
    const { callback } = mount({ roots: [], extraServices: { workspaceRegistry: registry } })
    await post(callback, cardAction({ kind: 'session', action: 'history', sessionId: 'session-full1111' }))
    const card = feishu.sent.map((item) => JSON.parse(String(item.body.content))).find((item) => JSON.stringify(item).includes('历史对话'))
    assert.ok(card, '没发选择卡')
    const ids = card.elements.flatMap((element) => element.actions ?? []).map((button) => button.value.sessionId)
    assert.deepEqual(ids, ['session-full1111'], `空会话不该列出来：${ids.join(',')}`)
  } finally {
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    feishu.restore()
  }
})
