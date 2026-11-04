/**
 * 回调端点（HTTP 层）测试：404 / challenge / 白名单 / dry-run / 验签。
 */
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { apply } from '../lib/index.js'
import { computeSignature } from '../lib/inbound.js'
import { fakeCtx, fakeWebServer, fakeRequest, fakeResponse, waitFor, closeAllServers } from './helpers.mjs'

after(closeAllServers)

const PREFIX = '/plugins/feishu-notify'
const CALLBACK = `${PREFIX}/callback`

/** 挂载插件并取出回调路由。 */
function mount(config = {}) {
  const webServer = fakeWebServer()
  const entry = { options: { id: 'feishu-notify', name: 'dsh-feishu-notify', config: {} }, fiber: { state: 2 } }
  const mounted = fakeCtx({ roots: [{ id: 'root' }], webServer, entry })
  apply(mounted.ctx, { uiPrefix: PREFIX, ...config })
  const route = webServer.routes.find((item) => item.path === CALLBACK)
  assert.ok(route, '回调路由未注册')
  return { ...mounted, route }
}

/** 发请求并等响应。 */
async function post(route, { body, headers = {} } = {}) {
  const req = fakeRequest({ method: 'POST', url: CALLBACK, body, headers })
  const res = fakeResponse()
  await route.handler(req, res)
  if (res.state.status === 0) await waitFor(() => res.state.status !== 0, 'callback response')
  return res
}

/** 构造 v2 消息事件。 */
function messageBody({ chatId = 'oc_ok', userId = 'ou_me', text = '#dsh 跑测试' } = {}) {
  return {
    schema: '2.0',
    header: { event_type: 'im.message.receive_v1', token: 'tok' },
    event: {
      sender: { sender_id: { open_id: userId } },
      message: { chat_id: chatId, message_id: 'om_1', content: JSON.stringify({ text }), mentions: [] },
    },
  }
}

test('未启用时回调端点返回 404', async () => {
  const { route } = mount()
  const res = await post(route, { body: JSON.stringify({ challenge: 'x' }) })
  assert.equal(res.state.status, 404)
})

test('启用后完成 challenge 校验', async () => {
  const { route } = mount({ inbound: { enabled: true, allowedChatIds: ['oc_ok'] } })
  const res = await post(route, { body: JSON.stringify({ challenge: 'hello' }) })
  assert.equal(res.state.status, 200)
  assert.deepEqual(res.json(), { challenge: 'hello' })
})

test('白名单内的 @指令 → dry-run 只解析不执行', async () => {
  const { route } = mount({ inbound: { enabled: true, dryRun: true, allowedChatIds: ['oc_ok'] } })
  const res = await post(route, { body: JSON.stringify(messageBody()) })
  assert.equal(res.state.status, 200)
  assert.deepEqual(res.json(), { ok: true, dryRun: true, command: '跑测试' })
})

test('白名单外的群被拒绝', async () => {
  const { route } = mount({ inbound: { enabled: true, allowedChatIds: ['oc_ok'] } })
  const res = await post(route, { body: JSON.stringify(messageBody({ chatId: 'oc_other' })) })
  assert.equal(res.state.status, 200)
  assert.match(res.json().rejected, /不在白名单/)
})

test('发送者不在 allow 列表也会被拒绝', async () => {
  const { route } = mount({ inbound: { enabled: true, allowedChatIds: ['oc_ok'], allowedUserIds: ['ou_me'] } })
  const res = await post(route, { body: JSON.stringify(messageBody({ userId: 'ou_other' })) })
  assert.match(res.json().rejected, /发送者/)
})

test('没有前缀的闲聊被忽略', async () => {
  const { route } = mount({ inbound: { enabled: true, allowedChatIds: ['oc_ok'] } })
  const res = await post(route, { body: JSON.stringify(messageBody({ text: '随便聊聊' })) })
  assert.deepEqual(res.json(), { ok: true, ignored: 'no-prefix' })
})

test('配置了 Encrypt Key 时签名不对一律 401', async () => {
  const { route } = mount({
    channels: { feishu: { encryptKey: 'ek', verifyToken: 'tok' } },
    inbound: { enabled: true, allowedChatIds: ['oc_ok'] },
  })
  const body = JSON.stringify(messageBody())
  const res = await post(route, { body, headers: { 'x-lark-request-timestamp': '1', 'x-lark-request-nonce': 'n', 'x-lark-signature': 'wrong' } })
  assert.equal(res.state.status, 401)
})

test('未加密且不带签名的 challenge 也放行（飞书侧加密策略还没生效时）', async () => {
  const { route } = mount({
    channels: { feishu: { encryptKey: 'ek', verifyToken: 'tok' } },
    inbound: { enabled: true, allowedChatIds: ['oc_ok'] },
  })
  const res = await post(route, { body: JSON.stringify({ challenge: 'plain', token: 'tok' }) })
  assert.equal(res.state.status, 200)
  assert.deepEqual(res.json(), { challenge: 'plain' })
})

test('加密请求缺签名 → 401 且响应是 JSON', async () => {
  const { route } = mount({
    channels: { feishu: { encryptKey: 'ek' } },
    inbound: { enabled: true, allowedChatIds: ['oc_ok'] },
  })
  const res = await post(route, { body: JSON.stringify({ encrypt: 'AAAA' }) })
  assert.equal(res.state.status, 401)
  assert.match(res.state.headers['Content-Type'], /application\/json/)
  assert.match(res.json().error, /signature/)
})

test('错误响应始终是 JSON（飞书不接受纯文本）', async () => {
  const disabled = await post(mount().route, { body: '{}' })
  assert.equal(disabled.state.status, 404)
  assert.match(disabled.state.headers['Content-Type'], /application\/json/)

  const badJson = await post(mount({ inbound: { enabled: true, allowedChatIds: ['oc_ok'] } }).route, { body: 'not-json' })
  assert.equal(badJson.state.status, 400)
  assert.match(badJson.state.headers['Content-Type'], /application\/json/)
  assert.match(badJson.json().error, /json/)
})

test('dryRun=false 时把消息注入目标会话', async () => {
  const injected = []
  const agent = { id: 'session-x', followup: (message) => injected.push(message) }
  const webServer = fakeWebServer()
  const entry = { options: { id: 'feishu-notify', name: 'dsh-feishu-notify', config: {} }, fiber: { state: 2 } }
  const mounted = fakeCtx({ roots: [agent], webServer, entry })
  apply(mounted.ctx, {
    uiPrefix: PREFIX,
    channels: { feishu: { enabled: true, webhooks: [], verifyToken: '' } },
    inbound: { enabled: true, dryRun: false, allowedChatIds: ['oc_ok'] },
  })
  const route = webServer.routes.find((item) => item.path === CALLBACK)
  const res = await post(route, { body: JSON.stringify(messageBody({ text: '#dsh 列出当前目录' })) })
  assert.equal(res.state.status, 200)
  assert.deepEqual(res.json(), { ok: true, accepted: true })
  assert.equal(injected.length, 1, '应当调用一次 agent.followup')
  const message = injected[0]
  assert.equal(message.role, 'user')
  assert.deepEqual(message.source, { kind: 'user' })
  assert.deepEqual(message.content, [{ type: 'text', text: '列出当前目录' }])
  assert.match(message.id, /^[0-9a-f-]{36}$/)
})

test('签名正确时接受加密事件', async () => {
  const encryptKey = 'ek'
  const { route } = mount({
    channels: { feishu: { encryptKey, verifyToken: 'tok' } },
    inbound: { enabled: true, dryRun: true, allowedChatIds: ['oc_ok'] },
  })
  // 加密一份 challenge
  const key = crypto.createHash('sha256').update(encryptKey, 'utf8').digest()
  const iv = crypto.randomBytes(16)
  const cipher = crypto.createCipheriv('aes-256-cbc', key, iv)
  const plain = JSON.stringify({ challenge: 'enc-1', token: 'tok' })
  const encrypt = Buffer.concat([iv, cipher.update(plain, 'utf8'), cipher.final()]).toString('base64')
  const body = JSON.stringify({ encrypt })
  const timestamp = '1700000000'
  const nonce = 'n1'
  const signature = computeSignature({ timestamp, nonce, encryptKey, body })
  const res = await post(route, { body, headers: { 'x-lark-request-timestamp': timestamp, 'x-lark-request-nonce': nonce, 'x-lark-signature': signature } })
  assert.equal(res.state.status, 200)
  assert.deepEqual(res.json(), { challenge: 'enc-1' })
})

test('verification token 不匹配时拒绝', async () => {
  const { route } = mount({
    channels: { feishu: { verifyToken: 'expected' } },
    inbound: { enabled: true, allowedChatIds: ['oc_ok'] },
  })
  const body = { schema: '2.0', header: { event_type: 'im.message.receive_v1', token: 'wrong' }, event: {} }
  const res = await post(route, { body: JSON.stringify(body) })
  assert.equal(res.state.status, 401)
})

test('challenge 也校验 verification token', async () => {
  const { route } = mount({
    channels: { feishu: { verifyToken: 'expected' } },
    inbound: { enabled: true, allowedChatIds: ['oc_ok'] },
  })
  const bad = await post(route, { body: JSON.stringify({ challenge: 'x', token: 'wrong' }) })
  assert.equal(bad.state.status, 401)
  const good = await post(route, { body: JSON.stringify({ challenge: 'x', token: 'expected' }) })
  assert.equal(good.state.status, 200)
  assert.deepEqual(good.json(), { challenge: 'x' })
})

test('不带 key 的签名变体也能通过', async () => {
  const encryptKey = 'ek'
  const { route } = mount({
    channels: { feishu: { encryptKey } },
    inbound: { enabled: true, allowedChatIds: ['oc_ok'] },
  })
  const body = JSON.stringify({ challenge: 'v2' })
  const timestamp = '1700000000'
  const nonce = 'n2'
  // 变体：sha256(timestamp + nonce + body)，没有 encryptKey
  const signature = computeSignature({ timestamp, nonce, encryptKey: '', body })
  const res = await post(route, { body, headers: { 'x-lark-request-timestamp': timestamp, 'x-lark-request-nonce': nonce, 'x-lark-signature': signature } })
  assert.equal(res.state.status, 200)
  assert.deepEqual(res.json(), { challenge: 'v2' })
})