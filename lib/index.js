/**
 * `dsh-feishu-notify`：DSH 每轮对话结束时，向飞书群自定义机器人推送任务完成提示，
 * 并自带一个网页配置页（`/plugins/feishu-notify`）。
 *
 * 只依赖 Node 内建模块；宿主侧的 `configEditor`、`webServer` 都是可选注入，
 * 缺失时自动降级（不保存、不提供页面），不会影响通知本身。
 *
 * @module dsh-feishu-notify
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import { resolveConfig, mergeSubmitted, publicConfig, EVENT_KINDS } from './config.js'
import { describe, buildMessage, postToFeishu, stamp, clip, describeAction, buildActionMessage, extractQuestion, QUESTION_TOOLS } from './notify.js'
import { renderSettingsPage } from './settings-page.js'
import { resolvePatchPath, writePatchRow } from './persist.js'

/** Cordis 插件名。 */
export const name = 'feishu-notify'

/** 版本号（与 package.json 保持一致，单测会校验）。 */
export const VERSION = '0.2.0'

/** 内存日志上限。 */
const LOG_LIMIT = 200

/** 请求体上限。 */
const BODY_LIMIT = 64 * 1024

/** 只接受回环地址访问配置页。 */
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])

/**
 * 安装插件。
 * @param ctx - cordis 上下文。
 * @param rawConfig - profile patch 条目里的 `config`。
 */
export function apply(ctx, rawConfig) {
  const config = resolveConfig(rawConfig)
  const logs = []
  const states = new Map()
  /** 已经提醒过的“需要处理”事件（去重）。 */
  const seenActions = new Set()
  const token = crypto.randomUUID()

  /** 记录一行日志：内存环形缓冲 + 可选文件。 */
  const log = (text) => {
    const line = `[${stamp(new Date())}] ${text}`
    logs.push(line)
    if (logs.length > LOG_LIMIT) logs.splice(0, logs.length - LOG_LIMIT)
    if (config.logFile !== '') {
      try {
        fs.appendFileSync(config.logFile, `${line}\n`)
      } catch {
        // 写文件失败不影响通知
      }
    }
    try {
      ctx.logger?.info?.(line)
    } catch {
      // 忽略 logger 不可用
    }
  }

  /** 启动时把日志文件尾部读回内存，避免 HMR 重载后页面空白。 */
  if (config.logFile !== '') {
    try {
      if (fs.existsSync(config.logFile)) {
        const tail = fs.readFileSync(config.logFile, 'utf8').split(/\r?\n/).filter(Boolean).slice(-LOG_LIMIT)
        logs.push(...tail)
      }
    } catch {
      // 忽略
    }
  }

  log(`feishu-notify ${VERSION} ready (${config.webhook.length} webhook(s), events=${config.events.join(',')})`)
  try {
    log(`compat: ${JSON.stringify(compatSnapshot())}`)
  } catch (error) {
    log(`compat 快照生成失败: ${error?.message ?? error}`)
  }

  //#region 会话状态
  /** 取得（或建立）会话状态。 */
  function stateFor(session) {
    const id = session?.id ?? 'unknown'
    let state = states.get(id)
    if (state === undefined) {
      state = { sessionId: id, sessionStart: Date.now(), turn: 0, turnStart: undefined, tools: 0, lastUser: '', lastAssistant: '', cwd: '' }
      states.set(id, state)
    }
    return state
  }

  /** 会话记录的工作目录：事件没给过就退回会话元数据。 */
  function sessionCwd(session, state) {
    if (typeof state.cwd === 'string' && state.cwd !== '') return state.cwd
    const candidates = [session?.header?.cwd, session?.meta?.cwd, session?.cwd]
    for (const candidate of candidates) {
      if (typeof candidate === 'string' && candidate !== '') return candidate
    }
    try {
      const resolved = ctx.get('fs')?.processPath?.()
      if (typeof resolved === 'string') return resolved
    } catch {
      // 忽略
    }
    return ''
  }

  /** 判断该会话是否为根级（非子 agent）。 */
  function isRootSession(session) {
    const agents = ctx.get('agents')
    if (agents === undefined || typeof agents?.get !== 'function') return true
    let agent
    try {
      agent = agents.get(session?.id)
    } catch {
      return true
    }
    if (agent === undefined || agent === null) return false
    try {
      const roots = typeof agents.roots === 'function' ? agents.roots() : undefined
      if (Array.isArray(roots)) return roots.some((candidate) => candidate === agent || candidate?.id === agent.id)
    } catch {
      return true
    }
    return true
  }
  //#endregion

  //#region 投递
  /**
   * 把一条消息发给所有已配置的机器人。
   * @param urls - 机器人地址列表。
   * @param message - 飞书消息体。
   * @returns 每个地址的结果数组。
   */
  async function deliver(urls, message) {
    const results = []
    for (const url of urls) {
      try {
        const result = await postToFeishu(url, { message, secret: config.secret, timeoutMs: config.timeoutMs })
        log(`sent -> ${maskUrl(url)} (${result.status})`)
        results.push({ url: maskUrl(url), ok: true, body: result.body })
      } catch (error) {
        log(`send failed -> ${maskUrl(url)}: ${error?.message ?? error}`)
        results.push({ url: maskUrl(url), ok: false, error: String(error?.message ?? error) })
      }
    }
    return results
  }

  /** 日志里不写完整 webhook token。 */
  function maskUrl(url) {
    const text = String(url)
    return text.length <= 24 ? text : `${text.slice(0, 22)}…`
  }

  /** 发出一次通知（不阻塞事件循环）。 */
  function notify(session, event, reasonKind, startedAt) {
    const state = stateFor(session)
    if (state.cwd === '') state.cwd = sessionCwd(session, state)
    const info = describe({ reasonKind, state, endTime: event.time, startedAt, maxChars: config.maxChars, titlePrefix: config.titlePrefix })
    if (config.minDurationMs > 0 && Number.isFinite(info.duration) && info.duration < config.minDurationMs) {
      log(`skip ${reasonKind} (${info.durationText} < minDurationMs)`)
      return
    }
    const message = buildMessage(config, info)
    void deliver(config.webhook, message)
  }

  /**
   * 发一条“需要你处理”的提醒（审批 / 提问 / 目标受阻）。
   * 这类提醒不受 `notifySubagents` 与 `minDurationMs` 限制——用户必须知道。
   * @param session - 会话对象。
   * @param kind - approval / question / goalBlocked。
   * @param detail - 卡片正文。
   * @param extra - 附加上下文（工具名、目标 id 等）。
   */
  function action(session, kind, detail, extra) {
    if (config.webhook.length === 0) {
      log(`action ${kind} 未发送：没有配置 webhook`)
      return
    }
    const state = stateFor(session)
    if (state.cwd === '') state.cwd = sessionCwd(session, state)
    const info = describeAction({ kind, state, detail, extra, endTime: Date.now(), titlePrefix: config.titlePrefix })
    log(`action ${kind}: ${clip(info.detail, 60)}`)
    void deliver(config.webhook, buildActionMessage(config, info))
  }

  /** 去重：同一个审批/目标只提醒一次。 */
  function rememberAction(key) {
    if (seenActions.has(key)) return true
    seenActions.add(key)
    if (seenActions.size > 200) {
      const oldest = seenActions.values().next().value
      if (oldest !== undefined) seenActions.delete(oldest)
    }
    return false
  }
  //#endregion

  //#region 会话事件
  ctx.on('session/event', (session, event) => {
    if (event === null || typeof event !== 'object') return
    const state = stateFor(session)
    switch (event.type) {
      case 'turn/start':
        state.turn = event.data?.turn ?? 0
        state.turnStart = event.time
        state.tools = 0
        state.lastAssistant = ''
        return
      case 'user/message': {
        const source = event.data?.source
        if (source != null && source.kind != null && source.kind !== 'user') return
        const text = messagePartText(event.data?.content)
        if (text.trim() !== '') state.lastUser = text
        return
      }
      case 'assistant/message': {
        const text = messagePartText(event.data?.message?.content)
        if (text.trim() !== '') state.lastAssistant = text
        return
      }
      case 'tool/call': {
        state.tools += 1
        if (config.notifyUserQuestions && QUESTION_TOOLS.has(event.data?.name)) {
          const question = extractQuestion(event.data?.arguments)
          action(session, 'question', question === '' ? `Agent 调用 ${event.data?.name} 等你回答` : question, `工具 ${event.data?.name}`)
        }
        return
      }
      case 'approval/asked': {
        if (!config.notifyApprovals) return
        const id = event.data?.id ?? ''
        const key = `approval:${session?.id ?? ''}:${id}`
        if (rememberAction(key)) return
        const toolName = event.data?.toolName ?? '工具调用'
        const reason = typeof event.data?.reason === 'string' && event.data.reason !== '' ? event.data.reason : ''
        action(session, 'approval', reason === '' ? `${toolName} 需要你的授权` : reason, `工具 ${toolName}`)
        return
      }
      case 'goal/change': {
        if (!config.notifyGoalBlocked) return
        const goal = event.data?.goal
        if (goal?.phase !== 'blocked') return
        const key = `goal:${session?.id ?? ''}:${goal?.id ?? ''}:${event.data?.updatedAt ?? ''}`
        if (rememberAction(key)) return
        const reason = goal?.blockedReason?.message ?? goal?.objective ?? '目标已停止推进'
        action(session, 'goalBlocked', reason, goal?.id ? `目标 ${goal.id}` : '')
        return
      }
      case 'working-directory/change':
        if (typeof event.data?.cwd === 'string') state.cwd = event.data.cwd
        return
      case 'turn/end': {
        const reason = event.data?.reason
        // `kind` 是当前字段；`type` 作为未来形状的兜底，避免升级后静默不发。
        const kind = typeof reason?.kind === 'string' ? reason.kind : typeof reason?.type === 'string' ? reason.type : 'unknown'
        const startedAt = state.turnStart
        state.turnStart = undefined
        if (!config.events.includes(kind)) return
        if (!config.notifySubagents && !isRootSession(session)) return
        if (kind === 'error' && state.lastAssistant === '') {
          const failure = event.data?.reason?.error
          const detail = failure?.message ?? failure?.code
          if (typeof detail === 'string' && detail !== '') state.lastAssistant = `请求失败：${clip(detail, 200)}`
        }
        notify(session, event, kind, startedAt)
        return
      }
      default:
        return
    }
  })

  ctx.effect(() => () => {
    states.clear()
  }, 'feishu-notify: release session state')
  //#endregion

  //#region 配置页
  const webServer = ctx.get('webServer')
  if (webServer === undefined) {
    log('webServer 不可用：仅提供通知功能，没有配置页')
    return
  }

  /** 找出本插件在当前 profile 里的条目（保存配置需要它）。 */
  function findEntry() {
    const own = ctx.fiber?.entry
    if (own?.options && typeof own.options.id === 'string') return own
    let entries
    try {
      entries = ctx.get('loader')?.entries?.() ?? []
    } catch {
      return undefined
    }
    for (const entry of entries) {
      const options = entry?.options
      if (!options) continue
      if (options.id === 'feishu-notify') return entry
      if (typeof options.name === 'string' && options.name.includes('feishu-notify')) return entry
    }
    return undefined
  }

  /** 发送 JSON。 */
  function sendJson(res, status, payload) {
    const body = JSON.stringify(payload)
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(body) })
    res.end(body)
  }

  /** 读取并解析 JSON 请求体。 */
  async function readJson(req) {
    const chunks = []
    let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > BODY_LIMIT) throw new Error('请求体过大')
      chunks.push(chunk)
    }
    if (chunks.length === 0) return {}
    const text = Buffer.concat(chunks).toString('utf8')
    try {
      return JSON.parse(text)
    } catch {
      throw new Error('请求体不是合法 JSON')
    }
  }

  /** 校验写操作：回环地址 + 页面令牌。 */
  function writable(req) {
    if (!LOOPBACK.has(req.socket?.remoteAddress ?? '')) return false
    return req.headers['x-feishu-notify-token'] === token
  }

  /** 把表单提交的字段写成可直接持久化的原始配置。 */
  function rawFrom(configNext) {
    return {
      webhook: configNext.webhook,
      secret: configNext.secret,
      events: configNext.events,
      notifyApprovals: configNext.notifyApprovals,
      notifyUserQuestions: configNext.notifyUserQuestions,
      notifyGoalBlocked: configNext.notifyGoalBlocked,
      notifySubagents: configNext.notifySubagents,
      minDurationMs: configNext.minDurationMs,
      format: configNext.format,
      maxChars: configNext.maxChars,
      titlePrefix: configNext.titlePrefix,
      timeoutMs: configNext.timeoutMs,
    }
  }

  /**
   * 持久化到 profile：优先走 `configEditor`（校验 + 保留注释 + 串行 HMR），
   * 它缺失或内部签名在升级中变了时，退回直接写 patch 文件，保证“保存”不会随宿主 API 一起失效。
   * @param raw - 归一化后的原始配置。
   * @returns `{ mode, path? }`，mode 为 `config-editor` 或 `patch-file`。
   */
  async function persist(raw) {
    const editor = ctx.get('configEditor')
    const entry = findEntry()
    if (editor !== undefined && typeof editor.edit === 'function' && entry !== undefined) {
      try {
        await editor.edit(entry, (current) => ({ ...structuredClone(current ?? {}), ...raw }))
        return { mode: 'config-editor' }
      } catch (error) {
        log(`config-editor 保存失败，改用兜底写入: ${error?.message ?? error}`)
      }
    }
    const file = resolvePatchPath({ configEditor: editor, profileContext: ctx.get('profileContext') })
    if (file === undefined) throw new Error('既没有可用的 config-editor，也定位不到 profile 的 cordis.patch.yml，无法保存')
    const name = entry?.options?.name
    if (typeof name !== 'string' || name === '') throw new Error('找不到本插件条目的 name，无法安全地覆盖配置（避免出现两个实例）')
    const result = writePatchRow({ file, id: 'feishu-notify', name, config: raw })
    return { mode: 'patch-file', path: result.path }
  }

  /** 兼容性快照：升级后一眼看出哪个可选服务不在了。 */
  function compatSnapshot() {
    const services = {}
    for (const key of ['webServer', 'configEditor', 'profileContext', 'agents', 'fs', 'loader']) {
      let present = false
      try {
        present = ctx.get(key) !== undefined
      } catch {
        present = false
      }
      services[key] = present
    }
    let saveMode = 'none'
    if (services.configEditor && typeof ctx.get('configEditor')?.edit === 'function') saveMode = 'config-editor'
    else if (resolvePatchPath({ configEditor: ctx.get('configEditor'), profileContext: ctx.get('profileContext') }) !== undefined) saveMode = 'patch-file'
    return {
      plugin: VERSION,
      node: process.version,
      platform: process.platform,
      listens: 'session/event → turn/end',
      services,
      saveMode,
      patchPath: resolvePatchPath({ configEditor: ctx.get('configEditor'), profileContext: ctx.get('profileContext') }) ?? null,
    }
  }

  /** 样例数据：给“发送测试卡片”用。 */
  function sampleState() {
    let cwd = ''
    try {
      cwd = ctx.get('fs')?.processPath?.() ?? process.cwd()
    } catch {
      cwd = process.cwd()
    }
    return {
      sessionId: 'session-test-0000',
      sessionStart: Date.now() - 102000,
      turn: 1,
      turnStart: Date.now() - 102000,
      tools: 7,
      lastUser: '把本周餐单整理成 docx 并发到群里',
      lastAssistant: '已生成《明日餐单.docx》，共 4 餐 12 道菜，文件在工作区根目录。',
      cwd,
    }
  }

  /** 配置页的请求分发。 */
  async function handle(req, res) {
    const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname.replace(/\/+$/, '') || '/'
    const prefix = config.uiPrefix
    const allowed = LOOPBACK.has(req.socket?.remoteAddress ?? '')
    if (!allowed) {
      sendJson(res, 403, { error: '只允许本机访问' })
      return
    }

    if (pathname === prefix || pathname === `${prefix}/index.html`) {
      const html = renderSettingsPage({ token, version: VERSION, uiPrefix: prefix })
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(html)
      return
    }

    if (pathname === `${prefix}/api/state` && req.method === 'GET') {
      const compat = compatSnapshot()
      sendJson(res, 200, {
        ok: true,
        version: VERSION,
        config: publicConfig(config),
        events: EVENT_KINDS,
        saveSupported: compat.saveMode !== 'none',
        saveMode: compat.saveMode,
        compat,
        entry: findEntry()?.options?.id ?? null,
      })
      return
    }

    if (pathname === `${prefix}/api/log` && req.method === 'GET') {
      sendJson(res, 200, { ok: true, lines: logs.slice(-LOG_LIMIT) })
      return
    }

    if (pathname === `${prefix}/api/save`) {
      if (req.method !== 'POST') {
        sendJson(res, 405, { error: '只支持 POST' })
        return
      }
      if (!writable(req)) {
        sendJson(res, 403, { error: '令牌无效，请刷新页面' })
        return
      }
      try {
        const body = await readJson(req)
        const next = mergeSubmitted(config, body)
        if (next.webhook.length === 0 && config.webhook.length > 0 && body.webhook !== undefined) {
          log('webhook 被清空：插件将空转')
        }
        const saved = await persist(rawFrom(next))
        log(`配置已保存（${saved.mode}${saved.path ? `: ${saved.path}` : ''}），等待重载`)
        sendJson(res, 200, { ok: true, mode: saved.mode, config: publicConfig(next), note: '保存成功，页面会自动刷新' })
      } catch (error) {
        log(`保存失败: ${error?.message ?? error}`)
        sendJson(res, 400, { error: String(error?.message ?? error) })
      }
      return
    }

    if (pathname === `${prefix}/api/test`) {
      if (req.method !== 'POST') {
        sendJson(res, 405, { error: '只支持 POST' })
        return
      }
      if (!writable(req)) {
        sendJson(res, 403, { error: '令牌无效，请刷新页面' })
        return
      }
      try {
        const body = await readJson(req)
        const trial = mergeSubmitted(config, body)
        if (trial.webhook.length === 0) {
          sendJson(res, 400, { error: '还没有填写 webhook 地址' })
          return
        }
        const info = describe({ reasonKind: 'completed', state: sampleState(), endTime: Date.now(), startedAt: Date.now() - 102000, maxChars: trial.maxChars, titlePrefix: trial.titlePrefix })
        const message = buildMessage(trial, info)
        const results = []
        for (const url of trial.webhook) {
          try {
            const result = await postToFeishu(url, { message, secret: trial.secret, timeoutMs: trial.timeoutMs })
            log(`test sent -> ${maskUrl(url)} (${result.status})`)
            results.push({ ok: true, body: result.body })
          } catch (error) {
            log(`test failed -> ${maskUrl(url)}: ${error?.message ?? error}`)
            results.push({ ok: false, error: String(error?.message ?? error) })
          }
        }
        const failed = results.find((item) => !item.ok)
        if (failed !== undefined) {
          sendJson(res, 400, { error: failed.error, results })
          return
        }
        sendJson(res, 200, { ok: true, body: results[0]?.body ?? 'success', results })
      } catch (error) {
        sendJson(res, 400, { error: String(error?.message ?? error) })
      }
      return
    }

    sendJson(res, 404, { error: `未知路径 ${pathname}` })
  }

  try {
    ctx.effect(() => webServer.register({ kind: 'prefix', path: config.uiPrefix, handler: (req, res) => {
      Promise.resolve(handle(req, res)).catch((error) => {
        log(`配置页异常: ${error?.message ?? error}`)
        try {
          sendJson(res, 500, { error: String(error?.message ?? error) })
        } catch {
          // 响应已结束
        }
      })
    } }), 'feishu-notify: settings route')
    log(`配置页: ${config.uiPrefix}（仅本机）`)
  } catch (error) {
    log(`注册配置页失败（可能需要重启 DSH）: ${error?.message ?? error}`)
  }
  //#endregion
}

/** 消息内容 → 纯文本（会话事件里 content 可能是分段数组）。 */
function messagePartText(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const part of content) {
    if (typeof part === 'string') parts.push(part)
    else if (part !== null && typeof part === 'object' && typeof part.text === 'string') parts.push(part.text)
  }
  return parts.join('\n')
}