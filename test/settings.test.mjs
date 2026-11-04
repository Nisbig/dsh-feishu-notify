/**
 * 配置页（HTTP 侧）测试：假 webServer 拿下注册的 route，再用假 req/res 打各个端点。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply } from '../lib/index.js'
import { fakeCtx, fakeWebServer, fakeRequest, fakeResponse, webhookServer, waitFor } from './helpers.mjs'

const PREFIX = '/plugins/feishu-notify'

/** 建一个挂了配置页的插件实例。 */
function mount({ configEditor, config = {}, extraServices = {} } = {}) {
  const webServer = fakeWebServer()
  const entry = { options: { id: 'feishu-notify', name: 'dsh-feishu-notify', config: { ...config } }, fiber: { state: 2 } }
  const mounted = fakeCtx({ roots: [{ id: 'root' }], webServer, configEditor, entry, extraServices })
  apply(mounted.ctx, { uiPrefix: PREFIX, ...config })
  const route = webServer.routes.find((item) => item.path === PREFIX)
  assert.ok(route, 'route 未注册')
  return { ...mounted, route, webServer, entry }
}

/** 发一个请求并等响应结束。 */
async function request(route, options) {
  const req = fakeRequest(options)
  const res = fakeResponse()
  await route.handler(req, res)
  if (res.state.status === 0) await waitFor(() => res.state.status !== 0, 'response')
  return res
}

/** 从 HTML 里取出页面令牌。 */
function tokenFrom(html) {
  const match = html.match(/name="feishu-notify-token" content="([^"]+)"/)
  assert.ok(match, '页面缺令牌')
  return match[1]
}

test('GET 页面返回 HTML 且带令牌', async () => {
  const { route } = mount()
  const res = await request(route, { url: PREFIX })
  assert.equal(res.state.status, 200)
  assert.match(res.state.headers['Content-Type'], /text\/html/)
  const token = tokenFrom(res.state.body)
  assert.match(token, /^[0-9a-f-]{36}$/)
  assert.match(res.state.body, /飞书任务完成通知/)
  assert.match(res.state.body, new RegExp(PREFIX.replace(/\//g, '\\/')))
})

test('尾部斜杠也能打开页面', async () => {
  const { route } = mount()
  const res = await request(route, { url: `${PREFIX}/` })
  assert.equal(res.state.status, 200)
})

test('GET /api/state 返回打码配置', async () => {
  const { route } = mount({ config: { webhook: ['https://open.feishu.cn/open-apis/bot/v2/hook/abc'], secret: 'top-secret' } })
  const res = await request(route, { url: `${PREFIX}/api/state` })
  assert.equal(res.state.status, 200)
  const data = res.json()
  assert.equal(data.config.secretSet, true)
  assert.deepEqual(data.config.webhook, ['https://open.feishu.cn/open-apis/bot/v2/hook/abc'])
  assert.equal(res.state.body.includes('top-secret'), false)
  assert.equal(data.saveSupported, false)
})

test('GET /api/log 返回发送日志', async () => {
  const server = await webhookServer()
  const { route, emit } = mount({ config: { webhook: [server.url] } })
  emit({ id: 'root' }, { type: 'turn/start', time: 1000, data: { turn: 1 } })
  emit({ id: 'root' }, { type: 'turn/end', time: 3000, data: { turn: 1, reason: { kind: 'completed' } } })
  await waitFor(() => server.received.length === 1, 'webhook')
  const res = await request(route, { url: `${PREFIX}/api/log` })
  const lines = res.json().lines
  assert.ok(lines.some((line) => line.includes('sent ->')))
  await server.close()
})

test('POST /api/save 没有令牌被拒', async () => {
  const { route } = mount()
  const res = await request(route, { method: 'POST', url: `${PREFIX}/api/save`, body: { webhook: [] } })
  assert.equal(res.state.status, 403)
})

test('POST /api/save 走 configEditor 持久化', async () => {
  let captured
  const configEditor = {
    edit: async (entry, change) => {
      captured = change(structuredClone(entry.options.config ?? {}), {})
    },
  }
  const { route } = mount({ configEditor })
  const page = await request(route, { url: PREFIX })
  const token = tokenFrom(page.state.body)
  const res = await request(route, {
    method: 'POST',
    url: `${PREFIX}/api/save`,
    headers: { 'x-feishu-notify-token': token },
    body: { webhook: ['https://open.feishu.cn/open-apis/bot/v2/hook/xyz'], events: ['completed'], format: 'text', maxChars: 200, secret: 'SECnew' },
  })
  assert.equal(res.state.status, 200)
  assert.equal(res.json().ok, true)
  assert.deepEqual(captured.webhook, ['https://open.feishu.cn/open-apis/bot/v2/hook/xyz'])
  assert.deepEqual(captured.events, ['completed'])
  assert.equal(captured.format, 'text')
  assert.equal(captured.maxChars, 200)
  assert.equal(captured.secret, 'SECnew')
  // 未提交的字段保留原值
  assert.equal(captured.titlePrefix, 'DSH')
})

test('POST /api/save 在缺少 config-editor 时给出可读错误', async () => {
  const { route } = mount()
  const page = await request(route, { url: PREFIX })
  const token = tokenFrom(page.state.body)
  const res = await request(route, {
    method: 'POST',
    url: `${PREFIX}/api/save`,
    headers: { 'x-feishu-notify-token': token },
    body: { webhook: ['https://open.feishu.cn/open-apis/bot/v2/hook/xyz'] },
  })
  assert.equal(res.state.status, 400)
  assert.match(res.json().error, /config-editor|cordis\.patch\.yml/)
})

test('config-editor 签名变化时退回直接写 patch 文件', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'feishu-notify-save-'))
  const patchPath = path.join(dir, 'cordis.patch.yml')
  fs.writeFileSync(patchPath, '- id: ui-theme\n  name: "@deepseek-ai/dsh-client-ui-theme"\n  config:\n    preference: dark\n', 'utf8')
  const brokenEditor = {
    documentPath: patchPath,
    // 模拟升级后 edit() 的入参/语义变了：调用即抛 TypeError
    edit: async () => {
      throw new TypeError('entry.options.config is not a function')
    },
  }
  const { route } = mount({ configEditor: brokenEditor })
  const page = await request(route, { url: PREFIX })
  const token = tokenFrom(page.state.body)
  const res = await request(route, {
    method: 'POST',
    url: `${PREFIX}/api/save`,
    headers: { 'x-feishu-notify-token': token },
    body: { webhook: ['https://open.feishu.cn/open-apis/bot/v2/hook/fallback'], events: ['completed'] },
  })
  assert.equal(res.state.status, 200)
  assert.equal(res.json().mode, 'patch-file')
  const text = fs.readFileSync(patchPath, 'utf8')
  assert.match(text, /preference: dark/)
  assert.match(text, /feishu-notify \(managed by its settings page\)/)
  assert.match(text, /- id: feishu-notify/)
  assert.match(text, /hook\/fallback/)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('完全没有 config-editor 但有 profileContext 时也能保存', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'feishu-notify-save2-'))
  const patchPath = path.join(dir, 'cordis.patch.yml')
  fs.writeFileSync(patchPath, '[]\n', 'utf8')
  const { route } = mount({ extraServices: { profileContext: { patchPath, dir } } })
  const page = await request(route, { url: PREFIX })
  const token = tokenFrom(page.state.body)
  const res = await request(route, {
    method: 'POST',
    url: `${PREFIX}/api/save`,
    headers: { 'x-feishu-notify-token': token },
    body: { webhook: ['https://open.feishu.cn/open-apis/bot/v2/hook/ctx'], format: 'text' },
  })
  assert.equal(res.state.status, 200)
  assert.equal(res.json().mode, 'patch-file')
  assert.match(fs.readFileSync(patchPath, 'utf8'), /hook\/ctx/)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('state 报告保存方式与兼容快照', async () => {
  const okEditor = { edit: async () => {}, documentPath: 'X' }
  const withEditor = await request(mount({ configEditor: okEditor }).route, { url: `${PREFIX}/api/state` })
  assert.equal(withEditor.json().saveMode, 'config-editor')

  const noEditor = await request(mount({ extraServices: { profileContext: { patchPath: 'Y' } } }).route, { url: `${PREFIX}/api/state` })
  assert.equal(noEditor.json().saveMode, 'patch-file')
  assert.equal(noEditor.json().saveSupported, true)

  const nothing = await request(mount().route, { url: `${PREFIX}/api/state` })
  assert.equal(nothing.json().saveMode, 'none')
  assert.equal(nothing.json().saveSupported, false)
  const compat = nothing.json().compat
  assert.ok(compat.node.startsWith('v'))
  assert.equal(compat.listens, 'session/event → turn/end')
  assert.equal(compat.services.webServer, true)
})

test('POST /api/test 真实投递到 mock webhook', async () => {
  const server = await webhookServer()
  const { route } = mount()
  const page = await request(route, { url: PREFIX })
  const token = tokenFrom(page.state.body)
  const res = await request(route, {
    method: 'POST',
    url: `${PREFIX}/api/test`,
    headers: { 'x-feishu-notify-token': token },
    body: { webhook: [server.url], format: 'card' },
  })
  assert.equal(res.state.status, 200)
  assert.equal(res.json().ok, true)
  assert.equal(server.received.length, 1)
  assert.match(server.received[0].card.header.title.content, /任务完成/)
  await server.close()
})

test('POST /api/test 没有地址时报错', async () => {
  const { route } = mount()
  const page = await request(route, { url: PREFIX })
  const token = tokenFrom(page.state.body)
  const res = await request(route, {
    method: 'POST',
    url: `${PREFIX}/api/test`,
    headers: { 'x-feishu-notify-token': token },
    body: { webhook: [] },
  })
  assert.equal(res.state.status, 400)
  assert.match(res.json().error, /webhook/)
})

test('POST /api/test 上游拒绝时返回飞书错误', async () => {
  const bad = { ok: true, status: 200, text: async () => '{"code":19021,"msg":"sign match fail"}' }
  const original = globalThis.fetch
  globalThis.fetch = async () => bad
  try {
    const { route } = mount()
    const page = await request(route, { url: PREFIX })
    const token = tokenFrom(page.state.body)
    const res = await request(route, {
      method: 'POST',
      url: `${PREFIX}/api/test`,
      headers: { 'x-feishu-notify-token': token },
      body: { webhook: ['https://example.test/hook'] },
    })
    assert.equal(res.state.status, 400)
    assert.match(res.json().error, /19021/)
  } finally {
    globalThis.fetch = original
  }
})

test('非回环地址一律 403', async () => {
  const { route } = mount()
  const res = await request(route, { url: PREFIX, remoteAddress: '10.0.0.9' })
  assert.equal(res.state.status, 403)
})

test('未知路径 404，错误方法 405', async () => {
  const { route } = mount()
  const missing = await request(route, { url: `${PREFIX}/api/nope` })
  assert.equal(missing.state.status, 404)
  const wrongMethod = await request(route, { method: 'GET', url: `${PREFIX}/api/save` })
  assert.equal(wrongMethod.state.status, 405)
})

test('非法 JSON 请求体报 400', async () => {
  const { route } = mount()
  const page = await request(route, { url: PREFIX })
  const token = tokenFrom(page.state.body)
  const res = await request(route, {
    method: 'POST',
    url: `${PREFIX}/api/save`,
    headers: { 'x-feishu-notify-token': token },
    body: '{not json',
  })
  assert.equal(res.state.status, 400)
  assert.match(res.json().error, /JSON/)
})

test('路由冲突时只记日志不崩溃', () => {
  const webServer = fakeWebServer()
  webServer.register({ kind: 'prefix', path: PREFIX, handler: () => {} })
  const webServerStrict = {
    register() {
      throw new Error(`webserver: duplicate prefix route "${PREFIX}"`)
    },
  }
  const mounted = fakeCtx({ roots: [{ id: 'root' }], webServer: webServerStrict })
  assert.doesNotThrow(() => apply(mounted.ctx, { uiPrefix: PREFIX }))
})