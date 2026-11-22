/**
 * 多任务路由接线：飞书里发「列表」拿编号，再发「2 内容」定点投递。
 */
import { test, after } from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { apply } from '../lib/index.js'
import { fakeCtx, fakeWebServer, fakeRequest, fakeResponse, waitFor, closeAllServers } from './helpers.mjs'

after(closeAllServers)

const PREFIX = '/plugins/feishu-notify'
const CALLBACK = `${PREFIX}/callback`

function mockFeishu() {
  const sent = []
  const original = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    const target = String(url)
    if (target.includes('tenant_access_token')) return { json: async () => ({ code: 0, tenant_access_token: 'tok-r', expire: 7200 }) }
    if (target.includes('/im/v1/messages')) {
      sent.push({ url: target, body: JSON.parse(init.body) })
      return { json: async () => ({ code: 0, data: { message_id: 'om_r' } }) }
    }
    throw new Error(`未预期的请求：${target}`)
  }
  return { sent, restore: () => { globalThis.fetch = original } }
}

/** 两个「正在运行」的会话，各自记录收到的指令。 */
function makeAgents() {
  const inbox = { a: [], b: [], cancels: [] }
  const agents = [
    { id: 'session-aaaa1111', status: 'running', session: { id: 'session-aaaa1111' }, followup: (message) => inbox.a.push(message.content[0].text) },
    { id: 'session-bbbb2222', status: 'running', session: { id: 'session-bbbb2222' }, followup: (message) => inbox.b.push(message.content[0].text) },
  ]
  return { agents, inbox }
}

function mount() {
  const { agents, inbox } = makeAgents()
  const webServer = fakeWebServer()
  const entry = { options: { id: 'feishu-notify', name: 'dsh-feishu-notify', config: {} }, fiber: { state: 2 } }
  const mounted = fakeCtx({ roots: agents, webServer, entry, extraServices: { sessionProjections: { snapshot: () => ({ values: { title: { title: '' } } }) } } })
  apply(mounted.ctx, {
    channels: { feishu: { enabled: true, useAppBot: true, appId: 'cli_route', appSecret: 'sec', receiveChatIds: ['oc_dm'] } },
    inbound: { enabled: true, dryRun: false, requirePrefix: false, allowedChatIds: ['oc_dm'], allowedUserIds: ['ou_me'] },
  })
  const callback = webServer.routes.find((item) => item.path === CALLBACK)
  assert.ok(callback, '回调路由未注册')
  return { mounted, callback, inbox, agents }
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

async function post(route, body) {
  const res = fakeResponse()
  await route.handler(fakeRequest({ method: 'POST', url: CALLBACK, body }), res)
  await waitFor(() => res.state.status !== 0, 'callback')
  return res
}

test('路由：发「列表」回一份编号清单', async () => {
  const feishu = mockFeishu()
  try {
    const { callback } = mount()
    const res = await post(callback, textEvent('列表'))
    assert.equal(res.json().listed, 2)
    await waitFor(() => feishu.sent.length >= 1, '清单回执')
    const text = String(feishu.sent[0].body.content)
    assert.match(text, /1\. /)
    assert.match(text, /2\. /)
    assert.match(text, /编号 \+ 内容/)
  } finally {
    feishu.restore()
  }
})

test('路由：「2 内容」投递到第二个会话', async () => {
  const feishu = mockFeishu()
  try {
    const { callback, inbox } = mount()
    await post(callback, textEvent('列表'))
    const res = await post(callback, textEvent('2 帮我看下构建日志'))
    assert.equal(res.json().routed, true)
    assert.equal(res.json().session, 'session-bbbb2222')
    assert.deepEqual(inbox.b, ['帮我看下构建日志'])
    assert.deepEqual(inbox.a, [], '不该投给第一个')
  } finally {
    feishu.restore()
  }
})

test('路由：没发过「列表」就发编号 → 提示先要清单，且不投递', async () => {
  const feishu = mockFeishu()
  try {
    const { callback, inbox } = mount()
    const res = await post(callback, textEvent('1 干活'))
    assert.equal(res.json().routed, false)
    assert.equal(res.json().reason, 'stale-roster')
    assert.deepEqual(inbox.a, [])
  } finally {
    feishu.restore()
  }
})

test('路由：编号越界也提示', async () => {
  const feishu = mockFeishu()
  try {
    const { callback } = mount()
    await post(callback, textEvent('列表'))
    const res = await post(callback, textEvent('9 干活'))
    assert.equal(res.json().routed, false)
  } finally {
    feishu.restore()
  }
})

test('路由：普通文本仍走默认会话（不受路由影响）', async () => {
  const feishu = mockFeishu()
  try {
    const { callback } = mount()
    const res = await post(callback, textEvent('帮我把周报整理成 docx'))
    assert.equal(res.json().accepted, true)
  } finally {
    feishu.restore()
  }
})
test('路由：发「帮助」回一份用法说明', async () => {
  const feishu = mockFeishu()
  try {
    const { callback } = mount()
    const res = await post(callback, textEvent('帮助'))
    assert.equal(res.json().helped, true)
    await waitFor(() => feishu.sent.length >= 1, '帮助回执')
    const text = String(feishu.sent[0].body.content)
    assert.match(text, /列表/)
    assert.match(text, /允许/)
    assert.match(text, /帮助/)
  } finally {
    feishu.restore()
  }
})
/** 给假会话配上标题，@ 路由用得上。 */
function mountWithTitles(titles) {
  const inbox = { a: [], b: [], cancels: [] }
  const agents = [
    { id: 'session-aaaa1111', status: 'running', session: { id: 'session-aaaa1111' }, options: { provider: 'deepseek-official', model: 'deepseek-flash' }, followup: (m) => inbox.a.push(m.content[0].text), cancel: (cause) => inbox.cancels.push({ id: 'session-aaaa1111', cause }) },
    { id: 'session-bbbb2222', status: 'running', session: { id: 'session-bbbb2222' }, followup: (m) => inbox.b.push(m.content[0].text), cancel: (cause) => inbox.cancels.push({ id: 'session-bbbb2222', cause }) },
  ]
  const webServer = fakeWebServer()
  const entry = { options: { id: 'feishu-notify', name: 'dsh-feishu-notify', config: {} }, fiber: { state: 2 } }
  const mounted = fakeCtx({
    roots: agents, webServer, entry,
    extraServices: { sessionProjections: { snapshot: (session) => ({ values: { title: { title: titles[session?.id] ?? '' } } }) } },
  })
  apply(mounted.ctx, {
    channels: { feishu: { enabled: true, useAppBot: true, appId: 'cli_at', appSecret: 'sec', receiveChatIds: ['oc_dm'] } },
    inbound: { enabled: true, dryRun: false, requirePrefix: false, allowedChatIds: ['oc_dm'], allowedUserIds: ['ou_me'] },
  })
  const callback = webServer.routes.find((item) => item.path === CALLBACK)
  return { callback, inbox, mounted }
}

test('@ 路由：按标题直接投递，不用先发「列表」', async () => {
  const feishu = mockFeishu()
  try {
    const { callback, inbox } = mountWithTitles({ 'session-aaaa1111': '前端日报', 'session-bbbb2222': '排查压缩问题' })
    const res = await post(callback, textEvent('@排查压缩问题 帮我看看日志'))
    assert.equal(res.json().routed, true)
    assert.equal(res.json().session, 'session-bbbb2222')
    assert.deepEqual(inbox.b, ['帮我看看日志'])
    assert.deepEqual(inbox.a, [])
  } finally {
    feishu.restore()
  }
})

test('@ 路由：标题不存在时回候选提示，不投递', async () => {
  const feishu = mockFeishu()
  try {
    const { callback, inbox } = mountWithTitles({ 'session-aaaa1111': '前端日报' })
    const res = await post(callback, textEvent('@不存在的会话 干活'))
    assert.equal(res.json().routed, false)
    assert.equal(res.json().reason, 'no-title-match')
    assert.deepEqual(inbox.a, [])
    await waitFor(() => feishu.sent.length >= 1, '提示')
    assert.match(String(feishu.sent[0].body.content), /没找到/)
  } finally {
    feishu.restore()
  }
})

test('@ 路由：只 @ 了标题没写内容 → 提示补内容', async () => {
  const feishu = mockFeishu()
  try {
    const { callback } = mountWithTitles({ 'session-aaaa1111': '前端日报' })
    const res = await post(callback, textEvent('@前端日报'))
    assert.equal(res.json().routed, false)
    assert.equal(res.json().reason, 'empty-body')
  } finally {
    feishu.restore()
  }
})
test('@最近 别名：指向上次投递过的会话', async () => {
  const feishu = mockFeishu()
  try {
    const { callback, inbox } = mountWithTitles({ 'session-aaaa1111': '前端日报', 'session-bbbb2222': '排查压缩问题' })
    // 先按标题投给第二个
    await post(callback, textEvent('@排查压缩问题 第一条'))
    assert.deepEqual(inbox.b, ['第一条'])

    // 再用 @最近，应当还去第二个
    const res = await post(callback, textEvent('@最近 第二条'))
    assert.equal(res.json().routed, true)
    assert.equal(res.json().session, 'session-bbbb2222')
    assert.deepEqual(inbox.b, ['第一条', '第二条'])
    assert.deepEqual(inbox.a, [])
  } finally {
    feishu.restore()
  }
})

test('@最近 没内容时提示补内容', async () => {
  const feishu = mockFeishu()
  try {
    const { callback } = mountWithTitles({ 'session-aaaa1111': '前端日报' })
    const res = await post(callback, textEvent('@最近'))
    assert.equal(res.json().reason, 'empty-body')
  } finally {
    feishu.restore()
  }
})
test('控制：`@标题 停止` 只中断那个会话', async () => {
  const feishu = mockFeishu()
  try {
    const { callback, inbox } = mountWithTitles({ 'session-aaaa1111': '前端日报', 'session-bbbb2222': '排查问题' })
    await post(callback, textEvent('@排查问题 先跑着'))
    const res = await post(callback, textEvent('@排查问题 停止'))
    assert.equal(res.json().control, 'stop')
    assert.equal(res.json().stopped, true)
    assert.equal(inbox.cancels.length, 1)
    assert.equal(inbox.cancels[0].id, 'session-bbbb2222')
    assert.deepEqual(inbox.cancels[0].cause, { kind: 'user' })
  } finally {
    feishu.restore()
  }
})

test('控制：裸 `停止` 作用于最近投递的会话', async () => {
  const feishu = mockFeishu()
  try {
    const { callback, inbox } = mountWithTitles({ 'session-aaaa1111': '前端日报', 'session-bbbb2222': '排查问题' })
    await post(callback, textEvent('@前端日报 干活'))
    const res = await post(callback, textEvent('停止'))
    assert.equal(res.json().stopped, true)
    assert.equal(inbox.cancels[0].id, 'session-aaaa1111')
  } finally {
    feishu.restore()
  }
})

test('控制：`状态` 回一份会话状态', async () => {
  const feishu = mockFeishu()
  try {
    const { callback } = mountWithTitles({ 'session-aaaa1111': '前端日报', 'session-bbbb2222': '排查问题' })
    const res = await post(callback, textEvent('状态'))
    assert.equal(res.json().control, 'status')
    await waitFor(() => feishu.sent.length >= 1, '状态回执')
    const text = String(feishu.sent[0].body.content)
    assert.match(text, /会话状态/)
    assert.match(text, /前端日报/)
    assert.match(text, /排查问题/)
  } finally {
    feishu.restore()
  }
})
test('新建：建会话 + 投第一条指令 + 之后能按标题找到', async () => {
  const feishu = mockFeishu()
  try {
    const { callback, mounted } = mountWithTitles({ 'session-aaaa1111': '前端日报' })
    const res = await post(callback, textEvent('新建 实验台 跑一下冒烟'))
    assert.equal(res.json().created, true)
    assert.equal(res.json().sent, true)
    assert.equal(res.json().title, '实验台')

    // 宿主真的被调用了，且带上了模型
    assert.equal(mounted.created.length, 1)
    assert.equal(mounted.created[0].options.agentOptions.provider !== undefined, true)
    assert.equal(mounted.created[0].options.agentOptions.model !== undefined, true)
    // 第一条指令进了新会话
    assert.equal(mounted.createdInbox[0].text, '跑一下冒烟')

    // 标题被记住，能直接 @ 它
    await post(callback, textEvent('@实验台 第二条'))
    const second = mounted.createdInbox[1]
    assert.equal(second.text, '第二条', '应当投到同一个新会话')
    assert.equal(second.id, mounted.created[0].id)
  } finally {
    feishu.restore()
  }
})

test('新建：宿主不支持时明确说不支持', async () => {
  const feishu = mockFeishu()
  const webServer = fakeWebServer()
  const entry = { options: { id: 'feishu-notify', name: 'dsh-feishu-notify', config: {} }, fiber: { state: 2 } }
  const roots = [{ id: 'session-aaaa1111', status: 'running', session: { id: 'session-aaaa1111' }, followup: () => {} }]
  const mounted = fakeCtx({ roots, webServer, entry })
  // 拆掉 create，模拟老宿主
  mounted.ctx.get('agents').create = undefined
  apply(mounted.ctx, {
    channels: { feishu: { enabled: true, useAppBot: true, appId: 'cli_nc', appSecret: 'sec', receiveChatIds: ['oc_dm'] } },
    inbound: { enabled: true, dryRun: false, requirePrefix: false, allowedChatIds: ['oc_dm'], allowedUserIds: ['ou_me'] },
  })
  const callback = webServer.routes.find((item) => item.path === CALLBACK)
  try {
    const res = await post(callback, textEvent('新建 试验'))
    assert.equal(res.json().created, false)
    assert.equal(res.json().reason, 'unsupported')
  } finally {
    feishu.restore()
  }
})
test('新建：用当前会话的项目目录，并真的设置标题', async () => {
  const feishu = mockFeishu()
  const renamed = []
  try {
    const webServer = fakeWebServer()
    const entry = { options: { id: 'feishu-notify', name: 'dsh-feishu-notify', config: {} }, fiber: { state: 2 } }
    const roots = [{
      id: 'session-aaaa1111', status: 'running',
      // 头里带着真实项目目录，processPath 则指向别处（正是之前踩的坑）
      session: { id: 'session-aaaa1111', header: { cwd: 'D:\\proj\\real' } },
      options: { provider: 'deepseek-official', model: 'deepseek-flash' },
      followup: () => {},
    }]
    const mounted = fakeCtx({
      roots, webServer, entry,
      extraServices: {
        sessionProjections: { snapshot: () => ({ values: { title: { title: '' } } }) },
        sessionTitle: { rename: async (session, title) => { renamed.push({ id: session?.id, title }); return { title } } },
        fs: { processPath: () => 'C:\\Users\\x\\.dsh\\profiles\\desktop' },
      },
    })
    apply(mounted.ctx, {
      channels: { feishu: { enabled: true, useAppBot: true, appId: 'cli_cwd', appSecret: 'sec', receiveChatIds: ['oc_dm'] } },
      inbound: { enabled: true, dryRun: false, requirePrefix: false, allowedChatIds: ['oc_dm'], allowedUserIds: ['ou_me'] },
    })
    const callback = webServer.routes.find((item) => item.path === CALLBACK)
    const res = await post(callback, textEvent('新建 测试 你好'))
    assert.equal(res.json().created, true)
    // 目录必须是项目目录，而不是 profile 目录
    assert.equal(mounted.created[0].options.meta.cwd, 'D:\\proj\\real')
    // 标题真的写进会话
    assert.equal(renamed.length, 1)
    assert.equal(renamed[0].title, '测试')
    assert.equal(renamed[0].id, mounted.created[0].id)
  } finally {
    feishu.restore()
  }
})
test('新建：自己生成唯一 sessionId，不会撞车', async () => {
  const feishu = mockFeishu()
  try {
    const { callback, mounted } = mountWithTitles({ 'session-aaaa1111': '前端日报' })
    const first = await post(callback, textEvent('新建 甲 你好'))
    const second = await post(callback, textEvent('新建 乙 你好'))
    assert.equal(first.json().created, true)
    assert.equal(second.json().created, true)

    const ids = mounted.created.map((item) => item.options.sessionId)
    assert.equal(ids.length, 2)
    assert.match(ids[0], /^session-[0-9a-f-]{36}$/, '应当是自己生成的 session-<uuid>')
    assert.notEqual(ids[0], ids[1], '两次新建的 id 必须不同')
  } finally {
    feishu.restore()
  }
})
test('新建@分组：用那个工作区的目录，找不到就回候选', async () => {
  const feishu = mockFeishu()
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-create-'))
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = homeDir
  try {
    fs.mkdirSync(path.join(homeDir, 'storages'), { recursive: true })
    fs.writeFileSync(path.join(homeDir, 'storages', 'workspace.json'), JSON.stringify({
      global: { archivedSessionIds: [] },
      tables: { workspaces: {
        w1: { path: 'D:\\deepSeek\\缓存\\灵畿', title: '灵畿', sessionIds: [] },
        w2: { path: 'D:\\deepSeek\\缓存\\日常', title: '日常', sessionIds: [] },
      } },
    }), 'utf8')

    const { callback, mounted } = mountWithTitles({ 'session-aaaa1111': '前端日报' })
    const ok = await post(callback, textEvent('新建@灵畿 测试 你好'))
    assert.equal(ok.json().created, true)
    assert.equal(mounted.created[0].options.meta.cwd, 'D:\\deepSeek\\缓存\\灵畿', '应当用灵畿的目录')

    const miss = await post(callback, textEvent('新建@不存在 测试 你好'))
    assert.equal(miss.json().created, false)
    assert.equal(miss.json().reason, 'no-workspace')
  } finally {
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    feishu.restore()
  }
})

test('新建写错时给用法，不乱投到别的会话', async () => {
  const feishu = mockFeishu()
  try {
    const { callback, inbox } = mountWithTitles({ 'session-aaaa1111': '前端日报' })
    // 「新建x」这种能被 looksLikeCreate 兜住的写法不会走到这里（parseCreate 返回 undefined）
    const res = await post(callback, textEvent('new'))
    assert.equal(res.json().created, true)
    assert.deepEqual(inbox.a, [], '不该投给默认会话')
  } finally {
    feishu.restore()
  }
})
test('粘性：不带目标的普通消息继续发给上次指定的会话', async () => {
  const feishu = mockFeishu()
  try {
    const { callback, inbox } = mountWithTitles({ 'session-aaaa1111': '前端日报', 'session-bbbb2222': '排查问题' })
    await post(callback, textEvent('@前端日报 第一条'))
    assert.deepEqual(inbox.a, ['第一条'])
    await post(callback, textEvent('第二条'))
    assert.deepEqual(inbox.a, ['第一条', '第二条'], '应当粘在「前端日报」')
    assert.deepEqual(inbox.b, [], '不该跑到最近的根会话')
  } finally {
    feishu.restore()
  }
})

test('粘性：编号能切换目标并重新粘住', async () => {
  const feishu = mockFeishu()
  try {
    const { callback, inbox } = mountWithTitles({ 'session-aaaa1111': '前端日报', 'session-bbbb2222': '排查问题' })
    await post(callback, textEvent('@前端日报 第一条'))
    await post(callback, textEvent('列表'))
    await post(callback, textEvent('2 第二条'))
    assert.deepEqual(inbox.b, ['第二条'])
    await post(callback, textEvent('第三条'))
    assert.deepEqual(inbox.b, ['第二条', '第三条'], '之后应当跟着编号 2 走')
  } finally {
    feishu.restore()
  }
})

test('粘性：放开之后回到最近的根会话', async () => {
  const feishu = mockFeishu()
  try {
    const { callback, inbox } = mountWithTitles({ 'session-aaaa1111': '前端日报', 'session-bbbb2222': '排查问题' })
    await post(callback, textEvent('@前端日报 第一条'))
    const released = await post(callback, textEvent('放开'))
    assert.equal(released.json().control, 'release')
    await post(callback, textEvent('第四条'))
    assert.deepEqual(inbox.b, ['第四条'], '解除后回到 roots 最后一个')
    assert.deepEqual(inbox.a, ['第一条'])
  } finally {
    feishu.restore()
  }
})

test('回执：裸消息会说明交给了哪个会话', async () => {
  const feishu = mockFeishu()
  try {
    const { callback } = mountWithTitles({ 'session-aaaa1111': '前端日报' })
    await post(callback, textEvent('@前端日报 第一条'))
    await post(callback, textEvent('帮我跑下构建'))
    await waitFor(() => feishu.sent.length >= 1, '回执')
    const text = String(feishu.sent[feishu.sent.length - 1].body.content)
    assert.match(text, /已收到，交给「前端日报」/)
    assert.match(text, /帮我跑下构建/)
  } finally {
    feishu.restore()
  }
})

/**
 * 写一个「历史会话」的投影缓存（DSH 重启后磁盘上有的那种）。
 * @param dir - 索引目录。
 * @param id - 会话 id（不带 `.json`）。
 * @param title - 标题。
 * @param mtimeSeconds - 用来控制「谁更近」。
 */
function writeSessionFixture(dir, id, title, mtimeSeconds) {
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, `${id}.json`)
  fs.writeFileSync(file, JSON.stringify({
    record: {
      identity: { cwd: 'D:\\proj\\app', createdAt: 1000 },
      rows: {
        title: { val: title },
        modelSelection: { val: { lastUsed: { provider: 'deepseek-official', model: 'deepseek-flash' } } },
      },
    },
  }), 'utf8')
  fs.utimesSync(file, mtimeSeconds, mtimeSeconds)
}

test('兜底：重启后没有任何运行中会话时，自动接手最近的会话（不再要求重发）', async () => {
  const feishu = mockFeishu()
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-revive-'))
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = homeDir
  try {
    const indexDir = path.join(homeDir, 'storages', 'session_projcache', 'sessions')
    const nowSeconds = Math.floor(Date.now() / 1000)
    writeSessionFixture(indexDir, 'session-older', '老的会话', nowSeconds - 600)
    writeSessionFixture(indexDir, 'session-newer', '最近的会话', nowSeconds)

    const webServer = fakeWebServer()
    const entry = { options: { id: 'feishu-notify', name: 'dsh-feishu-notify', config: {} }, fiber: { state: 2 } }
    // roots 为空 —— 正是 DSH 刚重启、窗口里还没打开会话的状态；
    // 假宿主自带 `resume()`（见 helpers.mjs），唤醒后会把 agent 放进 roots
    const mounted = fakeCtx({ roots: [], webServer, entry })
    apply(mounted.ctx, {
      channels: { feishu: { enabled: true, useAppBot: true, appId: 'cli_rev', appSecret: 'sec', receiveChatIds: ['oc_dm'] } },
      inbound: { enabled: true, dryRun: false, requirePrefix: false, allowedChatIds: ['oc_dm'], allowedUserIds: ['ou_me'] },
    })
    const callback = webServer.routes.find((item) => item.path === CALLBACK)
    assert.ok(callback, '回调路由未注册')

    const res = await post(callback, textEvent('帮我看下构建日志'))
    assert.equal(res.json().accepted, true, `应当接住这条指令，实际：${JSON.stringify(res.json())}`)
    assert.deepEqual(mounted.resumed.map((item) => item.id), ['session-newer'], '应当唤醒最近的那个会话')
    // 唤醒必须带模型，否则 prompt 里的 {{model}} 没有值
    assert.equal(mounted.resumed[0].options.agentOptions.model, 'deepseek-flash')
    assert.deepEqual(mounted.createdInbox, [{ id: 'session-newer', text: '帮我看下构建日志' }])

    // 回执里要带上从索引里救回来的标题，而不是干巴巴的「会话」
    await waitFor(() => feishu.sent.length >= 1, '回执')
    assert.match(String(feishu.sent[0].body.content), /最近的会话/)

    // 救回来之后要粘住它，下一条普通消息不该再唤醒别的
    await post(callback, textEvent('再补一条'))
    assert.deepEqual(mounted.resumed.map((item) => item.id), ['session-newer'], '第二条应当直接复用已唤醒的会话')
    assert.deepEqual(mounted.createdInbox.map((item) => item.text), ['帮我看下构建日志', '再补一条'])
  } finally {
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    feishu.restore()
  }
})

test('兜底：没有任何历史会话时，仍然给出可操作的报错', async () => {
  const feishu = mockFeishu()
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-revive-empty-'))
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = homeDir
  try {
    const webServer = fakeWebServer()
    const entry = { options: { id: 'feishu-notify', name: 'dsh-feishu-notify', config: {} }, fiber: { state: 2 } }
    const mounted = fakeCtx({ roots: [], webServer, entry })
    apply(mounted.ctx, {
      channels: { feishu: { enabled: true, useAppBot: true, appId: 'cli_rev2', appSecret: 'sec', receiveChatIds: ['oc_dm'] } },
      inbound: { enabled: true, dryRun: false, requirePrefix: false, allowedChatIds: ['oc_dm'], allowedUserIds: ['ou_me'] },
    })
    const callback = webServer.routes.find((item) => item.path === CALLBACK)
    const res = await post(callback, textEvent('帮我看下构建日志'))
    assert.equal(res.json().ok, false)
    assert.match(String(res.json().error), /没有可用的根会话/)
    await waitFor(() => feishu.sent.length >= 1, '错误回执')
    assert.match(String(feishu.sent[0].body.content), /新建|打开一个会话/)
  } finally {
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    feishu.restore()
  }
})
