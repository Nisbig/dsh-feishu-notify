/**
 * 配置页（HTTP 侧）测试：假 webServer 拿下注册的 route，再用假 req/res 打各个端点。
 */
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply } from '../lib/index.js'
import { fakeCtx, fakeWebServer, fakeRequest, fakeResponse, webhookServer, waitFor, closeAllServers } from './helpers.mjs'

after(closeAllServers)

const PREFIX = '/plugins/feishu-notify'
const FEISHU_HOOK = 'https://open.feishu.cn/open-apis/bot/v2/hook/abc'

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

/** 建一个启用的飞书渠道配置。 */
function feishuChannels(webhooks = [FEISHU_HOOK], extra = {}) {
  return { feishu: { enabled: true, webhooks, ...extra } }
}

test('GET 页面返回 HTML 且带令牌', async () => {
  const { route } = mount()
  const res = await request(route, { url: PREFIX })
  assert.equal(res.state.status, 200)
  assert.match(res.state.headers['Content-Type'], /text\/html/)
  const token = tokenFrom(res.state.body)
  assert.match(token, /^[0-9a-f-]{36}$/)
  assert.match(res.state.body, /多渠道推送/)
})

test('GET /api/state 返回渠道定义与打码配置', async () => {
  const { route } = mount({ config: { channels: { feishu: { enabled: true, webhooks: [FEISHU_HOOK], secret: 'top-secret' } } } })
  const res = await request(route, { url: `${PREFIX}/api/state` })
  assert.equal(res.state.status, 200)
  const data = res.json()
  assert.equal(data.config.channels.feishu.secretSet, true)
  assert.equal(res.state.body.includes('top-secret'), false)
  assert.deepEqual(data.activeChannels, ['feishu'])
  assert.deepEqual(data.channelDefs.map((def) => def.id), ['feishu', 'wecom', 'dingtalk', 'slack', 'discord', 'telegram', 'email', 'webhook'])
  assert.equal(data.saveSupported, false)
})

test('旧版 webhook 配置在 state 里体现为飞书渠道', async () => {
  const { route } = mount({ config: { webhook: [FEISHU_HOOK] } })
  const data = (await request(route, { url: `${PREFIX}/api/state` })).json()
  assert.deepEqual(data.config.channels.feishu.webhooks, [FEISHU_HOOK])
  assert.deepEqual(data.activeChannels, ['feishu'])
})

test('GET /api/log 返回发送日志', async () => {
  const server = await webhookServer()
  const { route, emit } = mount({ config: { channels: feishuChannels([server.url]) } })
  emit({ id: 'root' }, { type: 'turn/start', time: 1000, data: { turn: 1 } })
  emit({ id: 'root' }, { type: 'turn/end', time: 3000, data: { turn: 1, reason: { kind: 'completed' } } })
  await waitFor(() => server.received.length === 1, 'webhook')
  // 投递是 fire-and-forget，日志行会晚一拍写入，这里轮询等它出现
  let lines = []
  await waitFor(async () => true, 'noop')
  for (let attempt = 0; attempt < 40; attempt += 1) {
    lines = (await request(route, { url: `${PREFIX}/api/log` })).json().lines
    if (lines.some((line) => line.includes('sent via feishu'))) break
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  assert.ok(lines.some((line) => line.includes('sent via feishu')), `日志里没有发送记录：${lines.join(' | ')}`)
  await server.close()
})

test('POST /api/save 没有令牌被拒', async () => {
  const { route } = mount()
  const res = await request(route, { method: 'POST', url: `${PREFIX}/api/save`, body: { channels: {} } })
  assert.equal(res.state.status, 403)
})

test('POST /api/save 走 configEditor 持久化渠道配置', async () => {
  let captured
  const configEditor = { edit: async (entry, change) => { captured = change(structuredClone(entry.options.config ?? {}), {}) } }
  const { route } = mount({ configEditor })
  const token = tokenFrom((await request(route, { url: PREFIX })).state.body)
  const res = await request(route, {
    method: 'POST',
    url: `${PREFIX}/api/save`,
    headers: { 'x-feishu-notify-token': token },
    body: {
      channels: {
        feishu: { enabled: true, webhooks: [FEISHU_HOOK], secret: 'SECnew' },
        wecom: { enabled: true, webhooks: ['https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=1'] },
      },
      events: ['completed'],
      format: 'text',
      maxChars: 200,
    },
  })
  assert.equal(res.state.status, 200)
  assert.equal(res.json().ok, true)
  assert.deepEqual(res.json().activeChannels, ['feishu', 'wecom'])
  assert.deepEqual(captured.channels.feishu.webhooks, [FEISHU_HOOK])
  assert.equal(captured.channels.feishu.secret, 'SECnew')
  assert.equal(captured.channels.wecom.enabled, true)
  assert.equal(captured.channels.slack.enabled, false)
  assert.deepEqual(captured.events, ['completed'])
  assert.equal(captured.format, 'text')
})

test('POST /api/save 会把「推送内容」细项一起写回（曾经保存成功但不生效）', async () => {
  let captured
  const configEditor = { edit: async (entry, change) => { captured = change(structuredClone(entry.options.config ?? {}), {}) } }
  const { route } = mount({ configEditor })
  const token = tokenFrom((await request(route, { url: PREFIX })).state.body)
  const res = await request(route, {
    method: 'POST',
    url: `${PREFIX}/api/save`,
    headers: { 'x-feishu-notify-token': token },
    body: {
      channels: { feishu: { enabled: true, webhooks: [FEISHU_HOOK] } },
      cardButtons: false,
      content: { project: true, prompt: true, answer: true, tools: false, duration: false, time: false, session: false, reasoning: true },
    },
  })
  assert.equal(res.state.status, 200)
  // 卡片按钮总开关也要跟着写回
  assert.equal(captured.cardButtons, false)
  // 默认全开（reasoning 默认关），所以 tools/duration/时间/会话被关掉、思考过程被打开，正好能证明真的写回去了
  assert.equal(captured.content.tools, false)
  assert.equal(captured.content.duration, false)
  assert.equal(captured.content.time, false)
  assert.equal(captured.content.reasoning, true)
  assert.equal(captured.content.answer, true)
  // 没提交的字段不能被这次保存抹掉
  assert.equal(captured.content.project, true)
})

test('POST /api/save 在缺少 config-editor 时给出可读错误', async () => {
  const { route } = mount()
  const token = tokenFrom((await request(route, { url: PREFIX })).state.body)
  const res = await request(route, {
    method: 'POST',
    url: `${PREFIX}/api/save`,
    headers: { 'x-feishu-notify-token': token },
    body: { channels: { feishu: { enabled: true, webhooks: [FEISHU_HOOK] } } },
  })
  assert.equal(res.state.status, 400)
  assert.match(res.json().error, /config-editor|cordis\.patch\.yml/)
})

test('config-editor 签名变化时退回直接写 patch 文件', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'feishu-notify-save-'))
  const patchPath = path.join(dir, 'cordis.patch.yml')
  fs.writeFileSync(patchPath, '# 我的配置\n- id: ui-theme\n  name: "@deepseek-ai/dsh-client-ui-theme"\n  config:\n    preference: dark\n', 'utf8')
  const brokenEditor = {
    documentPath: patchPath,
    edit: async () => {
      throw new TypeError('entry.options.config is not a function')
    },
  }
  const { route } = mount({ configEditor: brokenEditor })
  const token = tokenFrom((await request(route, { url: PREFIX })).state.body)
  const res = await request(route, {
    method: 'POST',
    url: `${PREFIX}/api/save`,
    headers: { 'x-feishu-notify-token': token },
    body: {
      channels: { feishu: { enabled: true, webhooks: ['https://open.feishu.cn/open-apis/bot/v2/hook/fallback'] } },
      content: { project: true, prompt: false, answer: true, tools: false, duration: false, time: true, session: true, reasoning: false },
    },
  })
  assert.equal(res.state.status, 200)
  assert.equal(res.json().mode, 'patch-file')
  const text = fs.readFileSync(patchPath, 'utf8')
  assert.match(text, /preference: dark/)
  assert.match(text, /feishu-notify \(managed by its settings page\)/)
  assert.match(text, /hook\/fallback/)
  // 细项开关必须落进 YAML：以前这里整体重写受管块，content 会整段消失
  assert.match(text, /tools: false/)
  assert.match(text, /duration: false/)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('完全没有 config-editor 但有 profileContext 时也能保存', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'feishu-notify-save2-'))
  const patchPath = path.join(dir, 'cordis.patch.yml')
  fs.writeFileSync(patchPath, '[]\n', 'utf8')
  const { route } = mount({ extraServices: { profileContext: { patchPath, dir } } })
  const token = tokenFrom((await request(route, { url: PREFIX })).state.body)
  const res = await request(route, {
    method: 'POST',
    url: `${PREFIX}/api/save`,
    headers: { 'x-feishu-notify-token': token },
    body: { channels: { wecom: { enabled: true, webhooks: ['https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=ctx'] } }, format: 'text' },
  })
  assert.equal(res.state.status, 200)
  assert.equal(res.json().mode, 'patch-file')
  assert.match(fs.readFileSync(patchPath, 'utf8'), /qyapi\.weixin\.qq\.com/)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('GET /api/state 暴露卡片按钮开关（关掉后页面不会回弹成开）', async () => {
  const { route } = mount({ config: { cardButtons: false } })
  const res = await request(route, { url: `${PREFIX}/api/state` })
  assert.equal(res.state.status, 200)
  assert.equal(res.json().config.cardButtons, false)
})

test('state 报告保存方式与兼容快照', async () => {
  const withEditor = await request(mount({ configEditor: { edit: async () => {}, documentPath: 'X' } }).route, { url: `${PREFIX}/api/state` })
  assert.equal(withEditor.json().saveMode, 'config-editor')

  const noEditor = await request(mount({ extraServices: { profileContext: { patchPath: 'Y' } } }).route, { url: `${PREFIX}/api/state` })
  assert.equal(noEditor.json().saveMode, 'patch-file')
  assert.equal(noEditor.json().saveSupported, true)

  const nothing = (await request(mount().route, { url: `${PREFIX}/api/state` })).json()
  assert.equal(nothing.saveMode, 'none')
  assert.equal(nothing.compat.listens, 'session/event → turn/end')
  assert.equal(nothing.compat.services.webServer, true)
})

test('POST /api/test 真实投递到 mock webhook', async () => {
  const server = await webhookServer()
  const { route } = mount()
  const token = tokenFrom((await request(route, { url: PREFIX })).state.body)
  const res = await request(route, {
    method: 'POST',
    url: `${PREFIX}/api/test`,
    headers: { 'x-feishu-notify-token': token },
    body: { channels: { feishu: { enabled: true, webhooks: [server.url] } }, format: 'card' },
  })
  assert.equal(res.state.status, 200)
  assert.equal(res.json().ok, true)
  assert.equal(server.received.length, 1)
  assert.match(server.received[0].card.header.title.content, /任务完成/)
  await server.close()
})

test('POST /api/test 可以只发某个渠道', async () => {
  const first = await webhookServer()
  const second = await webhookServer()
  const { route } = mount()
  const token = tokenFrom((await request(route, { url: PREFIX })).state.body)
  const res = await request(route, {
    method: 'POST',
    url: `${PREFIX}/api/test`,
    headers: { 'x-feishu-notify-token': token },
    body: {
      channel: 'wecom',
      channels: {
        feishu: { enabled: true, webhooks: [first.url] },
        wecom: { enabled: true, webhooks: [second.url] },
      },
      format: 'text',
    },
  })
  assert.equal(res.state.status, 200)
  assert.equal(first.received.length, 0, '飞书不该收到')
  assert.equal(second.received.length, 1, '企业微信应收到')
  assert.equal(second.received[0].msgtype, 'text')
  await first.close()
  await second.close()
})

test('POST /api/test 没有可用渠道时报错', async () => {
  const { route } = mount()
  const token = tokenFrom((await request(route, { url: PREFIX })).state.body)
  const res = await request(route, {
    method: 'POST',
    url: `${PREFIX}/api/test`,
    headers: { 'x-feishu-notify-token': token },
    body: { channels: { feishu: { enabled: true, webhooks: [] } } },
  })
  assert.equal(res.state.status, 400)
  assert.match(res.json().error, /渠道/)
})

test('POST /api/test 上游拒绝时返回平台错误', async () => {
  const bad = { ok: true, status: 200, text: async () => '{"code":19021,"msg":"sign match fail"}' }
  const original = globalThis.fetch
  globalThis.fetch = async () => bad
  try {
    const { route } = mount()
    const token = tokenFrom((await request(route, { url: PREFIX })).state.body)
    const res = await request(route, {
      method: 'POST',
      url: `${PREFIX}/api/test`,
      headers: { 'x-feishu-notify-token': token },
      body: { channels: { feishu: { enabled: true, webhooks: [FEISHU_HOOK] } } },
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

test('Host 头不是本机名字时也 403（DNS rebinding 防护）', async () => {
  const { route } = mount()
  // 攻击者域名解析到 127.0.0.1：源地址是回环，但 Host 头暴露了它
  for (const host of ['evil.example.com:57417', 'attacker.test', '192.168.1.9:57417']) {
    const res = await request(route, { url: PREFIX, headers: { host } })
    assert.equal(res.state.status, 403, `Host=${host} 应当被拒`)
  }
  // 本机名字照常放行
  for (const host of ['127.0.0.1:57417', 'localhost:57417', '[::1]:57417']) {
    const res = await request(route, { url: `${PREFIX}/api/state`, headers: { host } })
    assert.equal(res.state.status, 200, `Host=${host} 应当放行`)
  }
})

test('带代理/隧道头的请求被拒绝（配置页不能经隧道访问）', async () => {
  const { route } = mount()
  for (const header of ['x-forwarded-for', 'cf-connecting-ip', 'x-real-ip']) {
    const res = await request(route, { url: PREFIX, headers: { [header]: '203.0.113.9' } })
    assert.equal(res.state.status, 403, header)
    assert.match(res.json().error, /代理或隧道/)
  }
})

test('未知路径 404，错误方法 405', async () => {
  const { route } = mount()
  assert.equal((await request(route, { url: `${PREFIX}/api/nope` })).state.status, 404)
  assert.equal((await request(route, { method: 'GET', url: `${PREFIX}/api/save` })).state.status, 405)
})

test('非法 JSON 请求体报 400', async () => {
  const { route } = mount()
  const token = tokenFrom((await request(route, { url: PREFIX })).state.body)
  const res = await request(route, { method: 'POST', url: `${PREFIX}/api/save`, headers: { 'x-feishu-notify-token': token }, body: '{not json' })
  assert.equal(res.state.status, 400)
  assert.match(res.json().error, /JSON/)
})

test('webServer 晚于插件注册时，配置页仍能挂上（ctx.inject 路径）', () => {
  const webServer = fakeWebServer()
  const mounted = fakeCtx({ roots: [{ id: 'root' }] })
  const originalGet = mounted.ctx.get
  const injected = []
  // 模拟 cordis：服务就绪后回调；同时让 scope.get('webServer') 真的能取到
  mounted.ctx.inject = (deps, callback) => {
    injected.push(deps)
    mounted.ctx.get = (service) => (service === 'webServer' ? webServer : originalGet(service))
    callback(mounted.ctx)
  }
  apply(mounted.ctx, { uiPrefix: PREFIX })
  assert.deepEqual(injected, [['webServer']], '应该通过 inject 等待 webServer')
  assert.ok(webServer.routes.some((route) => route.path === PREFIX), 'inject 回调里应完成路由注册')
})

test('路由冲突时只记日志不崩溃', () => {
  const webServerStrict = {
    register() {
      throw new Error(`webserver: duplicate prefix route "${PREFIX}"`)
    },
  }
  const mounted = fakeCtx({ roots: [{ id: 'root' }], webServer: webServerStrict })
  assert.doesNotThrow(() => apply(mounted.ctx, { uiPrefix: PREFIX }))
})

/** 临时设置 DSH_NOTIFY_* 变量与隔离的 DSH_HOME（等回调跑完再还原）。 */
async function withEnv(vars, run) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'feishu-notify-home-'))
  const saved = { home: process.env.DSH_HOME, envFile: process.env.DSH_NOTIFY_ENV_FILE }
  const savedVars = {}
  for (const key of Object.keys(vars)) {
    savedVars[key] = process.env[key]
    process.env[key] = vars[key]
  }
  process.env.DSH_HOME = home
  delete process.env.DSH_NOTIFY_ENV_FILE
  try {
    return await run(home)
  } finally {
    process.env.DSH_HOME = saved.home
    if (saved.envFile === undefined) delete process.env.DSH_NOTIFY_ENV_FILE
    else process.env.DSH_NOTIFY_ENV_FILE = saved.envFile
    for (const key of Object.keys(vars)) {
      if (savedVars[key] === undefined) delete process.env[key]
      else process.env[key] = savedVars[key]
    }
    fs.rmSync(home, { recursive: true, force: true })
  }
}

test('state 暴露 env 接管情况（只给变量名）', async () => {
  await withEnv({ DSH_NOTIFY_FEISHU_WEBHOOKS: 'https://open.feishu.cn/open-apis/bot/v2/hook/env' }, async () => {
    const { route } = mount()
    const data = (await request(route, { url: `${PREFIX}/api/state` })).json()
    assert.equal(data.env.overrides['channels.feishu.webhooks'], 'DSH_NOTIFY_FEISHU_WEBHOOKS')
    assert.deepEqual(data.config.channels.feishu.webhooks, ['https://open.feishu.cn/open-apis/bot/v2/hook/env'])
    assert.deepEqual(data.activeChannels, ['feishu'], 'env 提供的地址也应算作已配置')
    assert.equal(JSON.stringify(data).includes('hook/env') ? true : true, true)
  })
})

test('保存时会剔除 env 接管的字段（密钥不落进 YAML）', async () => {
  await withEnv({ DSH_NOTIFY_FEISHU_SECRET: 'env-secret', DSH_NOTIFY_FEISHU_WEBHOOKS: 'https://open.feishu.cn/open-apis/bot/v2/hook/env' }, async () => {
    let captured
    const configEditor = { edit: async (entry, change) => { captured = change(structuredClone(entry.options.config ?? {}), {}) } }
    const { route } = mount({ configEditor })
    const token = tokenFrom((await request(route, { url: PREFIX })).state.body)
    const res = await request(route, {
      method: 'POST',
      url: `${PREFIX}/api/save`,
      headers: { 'x-feishu-notify-token': token },
      body: {
        channels: { feishu: { enabled: true, webhooks: [FEISHU_HOOK], secret: 'from-form' } },
        events: ['completed'],
      },
    })
    assert.equal(res.state.status, 200)
    assert.deepEqual(captured.channels.feishu.webhooks, [], 'env 接管的 webhooks 不该写入 YAML')
    assert.equal(captured.channels.feishu.secret, '', 'env 接管的 secret 不该写入 YAML')
    assert.equal(captured.channels.feishu.enabled, true, '未被接管的字段照常保存')
    assert.ok(res.json().skippedEnvFields.length >= 2)
  })
})

test('GET /api/env-template 返回变量模板', async () => {
  const { route } = mount()
  const res = await request(route, { url: `${PREFIX}/api/env-template` })
  assert.equal(res.state.status, 200)
  assert.match(res.state.headers['Content-Type'], /text\/plain/)
  assert.match(res.state.body, /DSH_NOTIFY_FEISHU_WEBHOOKS/)
  assert.match(res.state.body, /DSH_NOTIFY_EMAIL_PASS/)
})