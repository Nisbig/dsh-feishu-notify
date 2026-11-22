/**
 * 测试工具：假 ctx、假 req/res、本地 mock webhook。
 *
 * 载入本模块时会把 `DSH_HOME` 指到一个临时目录，并清掉进程里的 `DSH_NOTIFY_*`，
 * 这样开发机上真实的 `~/.dsh/dsh-feishu-notify.env` 不会污染测试（曾经把 21 个用例带崩）。
 *
 * @module test/helpers
 */
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** 本次测试进程使用的隔离 home。 */
export const ISOLATED_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'feishu-notify-testhome-'))
process.env.DSH_HOME = ISOLATED_HOME
delete process.env.DSH_NOTIFY_ENV_FILE
for (const key of Object.keys(process.env)) {
  if (key.startsWith('DSH_NOTIFY_')) delete process.env[key]
}

/**
 * 建一个假 cordis ctx。
 * @param options - roots（根级 agent 列表）、webServer、configEditor、entry。
 */
export function fakeCtx({ roots = [], webServer, configEditor, entry, extraServices = {} } = {}) {
  const handlers = new Map()
  const registered = []
  /** 插件通过 ctx.logger 写出的日志行（测试断言/排错用）。 */
  const logs = []
  /** `agents.create()` 的调用记录与新会话收到的指令。 */
  const created = []
  const createdInbox = []
  /** `agents.resume()` 的调用记录（唤醒休眠会话的用例断言它）。 */
  const resumed = []
  let createSeq = 0
  const agents = {
    get: (id) => roots.find((agent) => agent.id === id),
    roots: () => roots.slice(),
    /** 假的唤醒：真的宿主会建一个 agent 并放进 roots，这里照做，保证后续 `get()` / 粘性行为一致。 */
    async resume(options = {}) {
      const id = options.resumeSessionId
      resumed.push({ id, options })
      const existing = roots.find((agent) => agent.id === id)
      if (existing !== undefined) return { agent: existing, dispose: async () => {} }
      const agent = {
        id,
        status: 'running',
        session: { id },
        followup: (message) => createdInbox.push({ id, text: message.content?.[0]?.text ?? '' }),
      }
      roots.push(agent)
      return { agent, dispose: async () => {} }
    },
    /** 假的新建会话：把 agent 塞进 roots，返回 AgentHandle。 */
    async create(options) {
      createSeq += 1
      const id = `session-created-${createSeq}`
      const agent = {
        id,
        status: 'running',
        session: { id },
        followup: (message) => createdInbox.push({ id, text: message.content?.[0]?.text ?? '' }),
      }
      roots.push(agent)
      created.push({ id, options, agent })
      return { agent, dispose: async () => {} }
    },
  }
  const services = {
    agents,
    ...(webServer === undefined ? {} : { webServer }),
    ...(configEditor === undefined ? {} : { configEditor }),
    ...extraServices,
  }
  const ctx = {
    handlers,
    registered,
    logs,
    fiber: entry === undefined ? undefined : { entry, state: 2 },
    on(event, handler) {
      const list = handlers.get(event) ?? []
      list.push(handler)
      handlers.set(event, list)
      return () => {}
    },
    effect(callback) {
      const dispose = callback()
      return () => dispose?.()
    },
    get: (service) => services[service],
    logger: { info: (line) => logs.push(String(line)), warn: (line) => logs.push(String(line)) },
  }
  return {
    ctx,
    created,
    createdInbox,
    resumed,
    emit(session, event) {
      for (const handler of handlers.get('session/event') ?? []) handler(session, event)
    },
  }
}

/** 造一个假的 webServer，把注册的 route 暴露出来。 */
export function fakeWebServer() {
  const routes = []
  return {
    routes,
    register(route) {
      routes.push(route)
      return () => {
        const index = routes.indexOf(route)
        if (index >= 0) routes.splice(index, 1)
      }
    },
  }
}

/** 造一个假请求，供 handler 直接调用。 */
export function fakeRequest({ method = 'GET', url = '/', headers = {}, body, remoteAddress = '127.0.0.1' } = {}) {
  const payload = body === undefined ? [] : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body), 'utf8')]
  return {
    method,
    url,
    headers,
    socket: { remoteAddress },
    async *[Symbol.asyncIterator]() {
      for (const chunk of payload) yield chunk
    },
  }
}

/** 造一个假响应，收集状态码、头与响应体。 */
export function fakeResponse() {
  const state = { status: 0, headers: {}, body: '' }
  return {
    state,
    writeHead(status, headers) {
      state.status = status
      state.headers = headers ?? {}
    },
    end(chunk) {
      if (chunk !== undefined && chunk !== null) state.body += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk)
    },
    /** 解析 JSON 响应体。 */
    json() {
      return JSON.parse(state.body)
    },
  }
}

/** 测试里创建过的 mock 服务器；由 `closeAllServers()` 兜底关闭，避免进程挂住。 */
const openServers = new Set()

/** 关闭所有仍打开的 mock 服务器。 */
export async function closeAllServers() {
  const servers = [...openServers]
  openServers.clear()
  await Promise.all(servers.map((server) => new Promise((resolve) => {
    server.closeAllConnections?.()
    server.close(() => resolve())
  })))
}

/** 起一个收集请求的 mock webhook。 */
export async function webhookServer() {
  const received = []
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => {
      body += chunk
    })
    req.on('end', () => {
      let parsed
      try {
        parsed = JSON.parse(body)
      } catch {
        parsed = { raw: body }
      }
      received.push(parsed)
      res.writeHead(200, { 'Content-Type': 'application/json' })
      // 同时给出飞书（code）与企业微信/钉钉（errcode）的成功码，方便共用同一个 mock
      res.end(JSON.stringify({ code: 0, errcode: 0, msg: 'success', errmsg: 'success' }))
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  openServers.add(server)
  const { port } = server.address()
  return {
    url: `http://127.0.0.1:${port}/hook`,
    received,
    // 先断开 keep-alive 连接，否则 close() 会一直等下去，测试进程挂住
    close: () =>
      new Promise((resolve) => {
        openServers.delete(server)
        server.closeAllConnections?.()
        server.close(() => resolve())
      }),
  }
}

/** 轮询等待条件成立。 */
export async function waitFor(predicate, label, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error(`timeout waiting for ${label}`)
}

/** 走完一轮完整事件序列。 */
export function playTurn(emit, session, { prompt = '把周报整理成 docx', answer = '已生成周报并保存到 output.docx', tools = 3, startAt = 1000, endAt = 43000, cwd = 'D:\\projects\\日常', reason = { kind: 'completed' } } = {}) {
  emit(session, { type: 'working-directory/change', time: startAt, data: { cwd } })
  emit(session, { type: 'turn/start', time: startAt, data: { turn: 1 } })
  emit(session, { type: 'user/message', time: startAt + 5, data: { content: [{ type: 'text', text: prompt }], source: { kind: 'user' } } })
  for (let index = 0; index < tools; index += 1) {
    emit(session, { type: 'tool/call', time: startAt + 100 * (index + 1), data: { turn: 1, step: index + 1, callId: `c${index}`, name: 'pwsh', arguments: '{}' } })
  }
  emit(session, { type: 'assistant/message', time: endAt - 50, data: { turn: 1, step: 3, message: { content: [{ type: 'text', text: answer }] } } })
  emit(session, { type: 'turn/end', time: endAt, data: { turn: 1, reason } })
}