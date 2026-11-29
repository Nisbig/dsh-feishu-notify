/**
 * `dsh-feishu-notify`：DSH 每轮对话结束时，向飞书群自定义机器人推送任务完成提示，
 * 并自带一个网页配置页（`/plugins/feishu-notify`）。
 *
 * 只依赖 Node 内建模块；宿主侧的 `configEditor`、`webServer` 都是可选注入，
 * 缺失时自动降级（不保存、不提供页面），不会影响通知本身。
 *
 * 投递语义（重要，改代码前请读）：
 * - 发送是 fire-and-forget，**不做重试、不做队列、不做限速**，失败只写日志；
 * - 每个渠道独立开关，启用但未配置的渠道会被跳过；
 * - 修改本文件源码后必须重启 DSH 才会加载（Node ESM 缓存按文件 URL 生效）。
 *
 * @module dsh-feishu-notify
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { resolveConfig, mergeSubmitted, publicConfig, EVENT_KINDS, CHANNEL_DEFS, configuredChannels, DEFAULTS } from './config.js'
import { describe, stamp, clip, describeAction, extractQuestion, QUESTION_TOOLS, projectName, messageText } from './notify.js'
import { dispatch } from './channels/index.js'
import * as feishuChannel from './channels/feishu.js'
import { createApprovalHub, approvalCard, approvalResultCard, mayDecide } from './interactions.js'
import { createQuestionHub, questionCard, questionResultCard } from './questions.js'
import { renderSettingsPage } from './settings-page.js'
import { sessionPickerCard, workspacePickerCard, newSessionFormCard, createdCard } from './pickers.js'
import { resolvePatchPath, writePatchRow } from './persist.js'
import { loadEnvSources, applyEnv, renderEnvTemplate, resolveHome } from './env.js'
import { listBotChats, getBotChat, listChatMembers, loadChatStore, saveChatStore, rememberChat, describeChatsError } from './chats.js'
import { listSessionIndex, readArchivedIds, readWorkspaces, readSessionModel, normalizeSessionId } from './session-index.js'
import { parseRoute, parseAtCommand, parseControl, parseCreate, parseRename, parseGroupCommand, parseArchive, parseUnarchive, looksLikeCreate, matchByLabel, formatSessionList, formatStatus, formatCreated, formatHelp, createSessionRoster } from './session-router.js'
import { appendLogLine } from './logfile.js'
import { createLiveness, describeLiveness, describeOutboundEvents } from './liveness.js'
import { verifyAfterSave, inspectPatch } from './patch-guard.js'
import { parseCallbackPayload, extractMessage, extractCommand, isAttachmentMessage, authorize, createRateLimiter, computeSignature, signatureCandidates, signatureValid, MESSAGE_EVENT, CARD_ACTION_EVENT } from './inbound.js'
import { startWsInbound } from './inbound-ws.js'

/** Cordis 插件名。 */
export const name = 'feishu-notify'

/** 版本号（与 package.json 保持一致，单测会校验）。 */
export const VERSION = '0.30.0'

/** 内存日志上限。 */
const LOG_LIMIT = 200

/** 点过的卡片按钮保留多久（防重复点击用）。 */
const CARD_ACTION_TTL_MS = 30 * 60 * 1000

/** 请求体上限。 */
const BODY_LIMIT = 64 * 1024

/** 只接受回环地址访问配置页。 */
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])

/**
 * Host 头是不是本机名字（DNS rebinding 防护）。
 *
 * 只判 `remoteAddress` 挡不住 rebinding：攻击者把自己的域名解析到 127.0.0.1，
 * 浏览器发来的请求源地址也是回环，但它带的 `Host` 是攻击者的域名。
 * 没有 `Host` 的是非浏览器客户端（curl / HTTP/1.0 / 单测），放行。
 * @param header - `req.headers.host`。
 * @returns 是否放行。
 */
export function isLoopbackHost(header) {
  if (typeof header !== 'string') return true
  const value = header.trim().toLowerCase()
  if (value === '') return true
  const hostname = value.startsWith('[')
    ? value.replace(/^\[([^\]]*)\].*$/, '$1')
    : value.replace(/:\d+$/, '')
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1'
}

/**
 * 安装插件。
 * @param ctx - cordis 上下文。
 * @param rawConfig - profile patch 条目里的 `config`。
 */
export function apply(ctx, rawConfig) {
  // 两条配置线：
  // - `yamlConfig`：cordis.patch.yml 里的那一层，只有它会被设置页写回；
  // - `config`：叠加 `.env`（DSH_NOTIFY_*）之后真正生效的配置。
  // 这样密钥可以只存在于 .env，永远不会被设置页写回 YAML。
  const yamlConfig = resolveConfig(rawConfig)
  const envLoaded = loadEnvSources()
  const envApplied = applyEnv(yamlConfig, envLoaded.values)
  const config = envApplied.config
  const logs = []
  const states = new Map()
  /** 已经提醒过的“需要处理”事件（去重）。 */
  const seenActions = new Set()
  /** 长连接实例（ws 模式下才有）。 */
  let wsInbound
  /** 还没到宽限期的“需要处理”提醒：去重键 → timer。 */
  const pendingActions = new Map()
  const token = crypto.randomUUID()
  /** 「列表」发出去的编号清单快照（10 分钟内有效），多任务路由用。 */
  const sessionRoster = createSessionRoster()
  /**
   * 运行健康：链路是不是活着、最近一次失败是什么。
   * 之前只记「已发起连接」，断了、没连上都看不出来，排障只能靠猜。
   */
  const health = {
    startedAt: Date.now(),
    wsStartedAt: 0,
    lastInboundAt: 0,
    lastCardActionAt: 0,
    /**
     * 最近一次收到**宿主会话事件**的时间。
     * 探活只能证明连得上飞书，证明不了宿主还在给事件；这个字段用来区分
     * 「最近确实没任务」和「插件已经收不到事件、永远发不出通知」。
     */
    lastEventAt: 0,
    lastFailure: undefined,
  }

  /** 记一次失败（页面会显示「最近一次失败」，不用翻日志）。 */
  function noteFailure(where, detail) {
    const text = String(detail ?? '')
    if (text === '') return
    health.lastFailure = { at: Date.now(), where, text }
    log(`失败[${where}]：${text}`)
  }
  /** 唤醒过的休眠会话：得留着 AgentHandle，否则会被宿主回收。 */
  const revivedHandles = new Map()
  /** 最近一次真的投递过指令的会话（`@最近` 用它）。 */
  let lastRoutedSessionId = ''
  /** 最近一次投递的时间（状态 里显示「几分钟前」）。 */
  let lastRoutedAt = 0
  /** 飞书里「新建」时定的标题：模型还没生成标题前，路由按它找 */
  const createdTitles = new Map()
  /** 点过的卡片按钮（`<cardId>:<action>` → 时间戳），防止重复点重复执行。 */
  const usedCardActions = new Map()
  /** 存活探针：定时探一次飞书 API，把断线暴露出来。 */
  let liveness

  //#region 会话目录（群聊 / 单聊）
  /**
   * 会话目录文件：群的来自飞书接口，单聊的来自入站消息。
   * 飞书没有「列出机器人全部私聊」的接口，所以入站见过的会话必须自己记下来。
   */
  const chatStoreFile = typeof config.chatStoreFile === 'string' && config.chatStoreFile !== ''
    ? config.chatStoreFile
    : path.join(resolveHome(), 'dsh-feishu-notify.chats.json')
  /** 已知会话（供配置页下拉选择）。 */
  const knownChats = loadChatStore(chatStoreFile)
  /** 上一次从飞书接口拉到的群列表（缓存 60s，避免每次开页面都打接口）。 */
  let discoveredChats = []
  let discoveredAt = 0
  let discoveredError = ''

  /** 记下一个见过的会话（入站消息触发；同 chatId 去重）。 */
  function rememberKnownChat(chatId, { chatType = '', name = '' } = {}) {
    const id = String(chatId ?? '').trim()
    if (id === '') return
    const existing = knownChats.find((item) => item.chatId === id)
    const kind = chatType === 'p2p' ? 'p2p' : (existing?.kind ?? 'group')
    const next = rememberChat(knownChats, { chatId: id, name, kind, source: 'inbound' })
    knownChats.splice(0, knownChats.length, ...next)
    // 只在「新会话」或「补上了名字」时落盘，避免每条消息都写文件
    const changed = existing === undefined || (existing.name === '' && name !== '')
    if (changed) saveChatStore(chatStoreFile, knownChats)
  }

  /** 拉取机器人所在的群（best effort：失败只记日志，不影响手动填 chat_id）。 */
  async function refreshBotChats(force = false) {
    if (!force && discoveredAt > 0 && Date.now() - discoveredAt < 60_000) return
    const channel = config.channels.feishu
    if (channel?.appId === '' || channel?.appSecret === '') {
      discoveredError = '缺少 App ID / App Secret'
      return
    }
    try {
      const result = await listBotChats({
        appId: channel.appId,
        appSecret: channel.appSecret,
        timeoutMs: config.timeoutMs,
      })
      discoveredChats = result.chats
      discoveredAt = Date.now()
      discoveredError = ''
      log(`会话目录：读到 ${result.chats.length} 个群${result.complete ? '' : '（还有更多，只取前 500）'}`)
      // 「群列表」不返回单聊，所以已经配好的目标要单独查一次详情，才能标成「单聊」
      const known = new Set([...knownChats, ...discoveredChats].map((chat) => chat.chatId))
      const configured = [...new Set([...(channel.receiveChatIds ?? []), ...(config.inbound.allowedChatIds ?? [])])]
      for (const chatId of configured) {
        if (known.has(chatId)) continue
        try {
          const chat = await getBotChat({ appId: channel.appId, appSecret: channel.appSecret, chatId, timeoutMs: config.timeoutMs })
          if (chat !== undefined) discoveredChats.push(chat)
        } catch (error) {
          // 查不到就保留一个占位，至少让用户看见「已配置」的是哪个 id
          discoveredChats.push({ chatId, name: '', kind: 'unknown', source: 'config', lastSeen: 0 })
          log(`会话详情读取失败（${chatId}）: ${describeChatsError(error)}`)
        }
      }

      // 单聊在飞书接口里没有名字，靠成员列表补一个人名出来（页面上显示「钟意」而不是 oc_xxx）
      const unnamed = [...knownChats, ...discoveredChats].filter((chat) => chat === null || chat.name === '')
      const tried = new Set()
      let storeDirty = false
      for (const chat of unnamed) {
        if (chat === null || tried.has(chat.chatId)) continue
        if (tried.size >= 5) break
        tried.add(chat.chatId)
        try {
          const { label } = await listChatMembers({
            appId: channel.appId,
            appSecret: channel.appSecret,
            chatId: chat.chatId,
            timeoutMs: config.timeoutMs,
          })
          if (label === '') continue
          const known = knownChats.find((item) => item.chatId === chat.chatId)
          if (known !== undefined) {
            known.name = label
            storeDirty = true
          } else {
            const discovered = discoveredChats.find((item) => item.chatId === chat.chatId)
            if (discovered !== undefined) discovered.name = label
            else discoveredChats.push({ ...chat, name: label, source: 'api' })
          }
        } catch (error) {
          log(`会话成员读取失败（${chat.chatId}）: ${describeChatsError(error)}`)
        }
      }
      if (storeDirty) saveChatStore(chatStoreFile, knownChats)
    } catch (error) {
      discoveredError = describeChatsError(error)
      discoveredAt = Date.now()
      log(`会话目录读取失败: ${discoveredError}`)
    }
  }

  /** 给配置页的会话清单：合并「接口里的群」「入站见过的会话」与「已经配置的目标」。 */
  function chatChoices() {
    const seen = new Map()
    for (const chat of knownChats) seen.set(chat.chatId, { ...chat })
    for (const chat of discoveredChats) {
      const previous = seen.get(chat.chatId)
      seen.set(chat.chatId, previous === undefined ? { ...chat } : { ...chat, name: previous.name !== '' ? previous.name : chat.name, lastSeen: Math.max(previous.lastSeen, chat.lastSeen) })
    }
    // 配置里有、目录里还没有的：先给个占位，页面上不会「配了却看不见」
    const channel = config.channels.feishu
    for (const chatId of [...(channel?.receiveChatIds ?? []), ...(config.inbound.allowedChatIds ?? [])]) {
      if (seen.has(chatId)) continue
      seen.set(chatId, { chatId, name: '', kind: 'unknown', source: 'config', lastSeen: 0 })
    }
    return [...seen.values()]
      .map((chat) => ({ ...chat, kindLabel: chat.kind === 'p2p' ? '单聊' : chat.kind === 'group' ? '群聊' : '已配置' }))
      .sort((a, b) => {
        const rank = (chat) => (chat.kind === 'p2p' ? 0 : chat.kind === 'group' ? 1 : 2)
        return rank(a) === rank(b) ? b.lastSeen - a.lastSeen : rank(a) - rank(b)
      })
  }
  //#endregion

  /** 记录一行日志：内存环形缓冲 + 可选文件。 */
  const log = (text) => {
    const line = `[${stamp(new Date())}] ${text}`
    logs.push(line)
    if (logs.length > LOG_LIMIT) logs.splice(0, logs.length - LOG_LIMIT)
    if (config.logFile !== '') {
      // 滚动写入：超过 5 MB 就把旧文件改成 .1，避免 notify.log 无限增长
      appendLogLine({ file: config.logFile, line })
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

  log(`feishu-notify ${VERSION} ready (渠道: ${configuredChannels(config).join(',') || '无'} · events=${config.events.join(',')})`)
  const envNames = Object.values(envApplied.overrides)
  if (envNames.length > 0) {
    // 只记录变量名，绝不记录值
    log(`env: ${envNames.length} 项由环境变量提供（${envNames.join(', ')}）`)
  } else {
    log('env: 未使用 DSH_NOTIFY_* 变量')
  }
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
   * 把一条通知派发到所有已启用的渠道，并逐渠道记日志。
   * @param info - `describe()` / `describeAction()` 的产物。
   * @returns 渠道级结果数组。
   */
  async function deliver(info) {
    const outcomes = await dispatch(config, info)
    for (const outcome of outcomes) {
      if (outcome.skipped === 'disabled') continue
      if (outcome.skipped === 'unconfigured') {
        log(`${outcome.channel} 已启用但未配置，跳过`)
        continue
      }
      if (outcome.ok) {
        const truncated = outcome.results.some((item) => item.truncated === true)
        log(`sent via ${outcome.channel} -> ${outcome.results.map((item) => item.target).join(', ')}${truncated ? '（内容超长，已截断后发送）' : ''}`)
        continue
      }
      for (const item of outcome.results) {
        log(`${outcome.channel} failed -> ${item.target}: ${item.error}`)
        noteFailure(`通知发送（${outcome.channel}）`, item.error)
      }
    }
    return outcomes
  }

  /** 发出一次通知（不阻塞事件循环）。 */
  function notify(session, event, reasonKind, startedAt) {
    const state = stateFor(session)
    if (state.cwd === '') state.cwd = sessionCwd(session, state)
    const info = describe({ reasonKind, state, endTime: event.time, startedAt, maxChars: config.maxChars, titlePrefix: config.titlePrefix, content: config.content })
    // 卡片底部按钮：回调走 card.action.trigger。长连接接收开着就有这条通道；
    // 只有 webhook 接收 + 交互审批时也走同一个回调地址。嫌烦可以在配置页关掉。
    if (config.cardButtons !== false && state.sessionId !== ''
      && (config.inbound.enabled === true || config.interactive.enabled === true)) {
      info.actions = sessionActions(state.sessionId, crypto.randomUUID())
    }
    if (config.minDurationMs > 0 && Number.isFinite(info.duration) && info.duration < config.minDurationMs) {
      log(`skip ${reasonKind} (${info.durationText} < minDurationMs)`)
      return
    }
    void deliver(info)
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
    if (configuredChannels(config).length === 0) {
      log(`action ${kind} 未发送：没有可用的推送渠道`)
      return
    }
    // 审批已经由「在飞书里直接批准」发带按钮的卡片了，别再补一张纯提醒卡，
    // 否则一次审批会收到两条消息（实测就是这样，容易以为是重复推送）。
    if (kind === 'approval' && approvalHub !== undefined) {
      log(`action approval 跳过提醒卡：已由交互卡片的按钮接管（${clip(detail, 40)}）`)
      return
    }
    const state = stateFor(session)
    if (state.cwd === '') state.cwd = sessionCwd(session, state)
    const info = describeAction({ kind, state, detail, extra, endTime: Date.now(), titlePrefix: config.titlePrefix })
    log(`action ${kind}: ${clip(info.detail, 60)}`)
    void deliver(info)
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

  /**
   * 延迟 `config.actionGraceMs` 再发一条“需要你处理”的提醒；
   * 期间若事情已经处理完（审批 decided / 提问 tool/result），就取消——不发假警报。
   * @param key - 去重键。
   * @param run - 真正发送的动作。
   */
  function scheduleAction(key, run) {
    if (rememberAction(key)) return
    const grace = config.actionGraceMs
    if (!(grace > 0)) {
      run()
      return
    }
    const timer = setTimeout(() => {
      pendingActions.delete(key)
      run()
    }, grace)
    timer.unref?.()
    pendingActions.set(key, timer)
  }

  /** 事情已经处理完：撤掉还没发出去的提醒。 */
  function cancelScheduled(key) {
    const timer = pendingActions.get(key)
    if (timer === undefined) return
    clearTimeout(timer)
    pendingActions.delete(key)
    log(`取消未发提醒（${key}）：宽限期内已有结果`)
  }
  //#endregion

  //#region 会话事件
  ctx.on('session/event', (session, event) => {
    if (event === null || typeof event !== 'object') return
    // 任何一个会话事件都算「宿主还在给我喂事件」，不限于 turn/end：
    // 长任务跑 30 分钟也不该被误判成"收不到事件"。
    health.lastEventAt = Date.now()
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
        const text = messagePartText(event.data?.content, config.content.reasoning === true)
        if (text.trim() !== '') {
          state.lastUser = text
          // 卡片新建的空会话：第一句话进来就把它当标题（中文原文，不让模型起成英文）
          void renameFromFirstPrompt(session?.id ?? state.sessionId, text)
        }
        return
      }
      case 'assistant/message': {
        const text = messagePartText(event.data?.message?.content, config.content.reasoning === true)
        if (text.trim() !== '') state.lastAssistant = text
        return
      }
      case 'tool/call': {
        state.tools += 1
        if (config.notifyUserQuestions && QUESTION_TOOLS.has(event.data?.name)) {
          const callId = event.data?.callId ?? ''
          const question = extractQuestion(event.data?.arguments)
          const detail = question === '' ? `Agent 调用 ${event.data?.name} 等你回答` : question
          const extra = `工具 ${event.data?.name}`
          // 宽限一下：如果这条工具调用马上就有了结果（用户已经在 GUI 里答完），就不推了。
          scheduleAction(`question:${session?.id ?? ''}:${callId}`, () => action(session, 'question', detail, extra))
        }
        return
      }
      case 'tool/result': {
        const callId = event.data?.message?.source?.callId
        if (typeof callId === 'string' && callId !== '') cancelScheduled(`question:${session?.id ?? ''}:${callId}`)
        return
      }
      case 'approval/asked': {
        if (!config.notifyApprovals) return
        const id = event.data?.id ?? ''
        const toolName = event.data?.toolName ?? '工具调用'
        const reason = typeof event.data?.reason === 'string' && event.data.reason !== '' ? event.data.reason : ''
        const detail = reason === '' ? `${toolName} 需要你的授权` : reason
        const extra = `工具 ${toolName}`
        scheduleAction(`approval:${session?.id ?? ''}:${id}`, () => action(session, 'approval', detail, extra))
        return
      }
      case 'approval/decided': {
        cancelScheduled(`approval:${session?.id ?? ''}:${event.data?.id ?? ''}`)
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
    for (const timer of pendingActions.values()) clearTimeout(timer)
    pendingActions.clear()
  }, 'feishu-notify: release session state')
  //#endregion

  //#region 配置页
  /** 发送 JSON 应答（配置页与回调端点共用，所以放在 apply 作用域）。 */
  function sendJson(res, status, payload) {
    const body = JSON.stringify(payload)
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(body) })
    res.end(body)
  }

  /**
   * 兼容性快照：升级后一眼看出哪个可选服务不在了。
   * 定义在 `apply` 作用域（而不是配置页内部），因为启动日志也要用它。
   */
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
      channels: configuredChannels(config),
    }
  }

  /**
   * 挂载配置页。
   *
   * 注意：**不要**在这里用一次性的 `ctx.get('webServer')` 判空就放弃——
   * 宿主里 `webServer` 可能在插件之后才注册（重启后实测就出现过），
   * 那样配置页会永久 404。改用 `ctx.inject(['webServer'], …)` 等它就绪再挂。
   * @param scope - 带 webServer 的上下文。
   */
  function mountSettingsPage(scope) {
    const webServer = scope.get('webServer')
    if (webServer === undefined) return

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

  /** 把表单提交的结果写成可直接持久化的原始配置（渠道 + 全局开关）。 */
  function rawFrom(configNext) {
    const channels = {}
    for (const def of CHANNEL_DEFS) channels[def.id] = configNext.channels[def.id]
    return {
      channels,
      events: configNext.events,
      notifyApprovals: configNext.notifyApprovals,
      notifyUserQuestions: configNext.notifyUserQuestions,
      notifyGoalBlocked: configNext.notifyGoalBlocked,
      notifySubagents: configNext.notifySubagents,
      // 卡片底部按钮的总开关（关掉就是纯通知卡片）
      cardButtons: configNext.cardButtons,
      minDurationMs: configNext.minDurationMs,
      format: configNext.format,
      includeDetails: configNext.includeDetails,
      // 正文里显示哪些块（项目/指令/回答/工具/耗时/时间/会话/思考过程）在页面上是勾选框，
      // 漏写回去就变成「页面说保存成功、重启又复原」（config-editor 会保留旧值）
      content: configNext.content,
      maxChars: configNext.maxChars,
      actionGraceMs: configNext.actionGraceMs,
      titlePrefix: configNext.titlePrefix,
      timeoutMs: configNext.timeoutMs,
      // 下面两项不在设置页表单里，但保存时必须原样带回，否则会被这次保存抹掉
      logFile: configNext.logFile,
      uiPrefix: configNext.uiPrefix,
      // 接收指令的配置也归本插件，同样要写回，不然页面保存一次就把接收设置清空
      inbound: configNext.inbound,
      interactive: configNext.interactive,
      // 页面只显示哪些渠道；不写回就每次保存都会把 ui 抹掉
      ui: configNext.ui,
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
    // 隧道/反向代理会把远端地址变成 127.0.0.1，仅靠回环判断挡不住；
    // 带转发头的请求一律拒绝配置页（回调端点走的是另一条路由，不受影响）。
    const proxied = req.headers['x-forwarded-for'] !== undefined
      || req.headers['cf-connecting-ip'] !== undefined
      || req.headers['x-real-ip'] !== undefined
    if (proxied) {
      sendJson(res, 403, { error: '配置页不接受代理或隧道访问，请在本机打开' })
      return
    }
    // DNS rebinding：域名指向 127.0.0.1 时源地址同样是回环，只有 Host 头能分辨
    if (!isLoopbackHost(req.headers?.host)) {
      sendJson(res, 403, { error: '配置页只接受本机地址访问（Host 头不是 127.0.0.1 / localhost）' })
      return
    }

    if (pathname === prefix || pathname === `${prefix}/index.html`) {
      const html = renderSettingsPage({ token, version: VERSION, uiPrefix: prefix })
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(html)
      return
    }

    // 自检：发一张真实的审批卡片，等你点，然后把结论回显（不依赖 DSH 是否真的在问审批）
    if (pathname === `${prefix}/api/approval-test`) {
      if (req.method !== 'POST') {
        sendJson(res, 405, { error: '只支持 POST' })
        return
      }
      if (!writable(req)) {
        sendJson(res, 403, { error: '令牌无效，请刷新页面' })
        return
      }
      if (approvalHub === undefined) {
        sendJson(res, 400, { error: '交互审批未启用：先把「在飞书里直接批准」打开并保存' })
        return
      }
      const chats = approvalChatIds()
      const channel = config.channels.feishu
      if (chats.length === 0 || channel.appId === '' || channel.appSecret === '') {
        sendJson(res, 400, { error: '没有可用的推送目标（需要应用机器人 + 目标会话）' })
        return
      }
      const id = `test-${crypto.randomUUID()}`
      const pending = approvalHub.register({
        id,
        toolName: 'approval-test（这是一次自检）',
        reason: '点任意按钮，验证「卡片 → 点击 → 结论」整条链路',
        cwd: '',
        project: '',
      })
      if (pending === undefined) {
        sendJson(res, 429, { error: '待决审批已满，稍后再试' })
        return
      }
      log(`审批自检：发卡片（${id}），等你在飞书里点…`)
      let sent = false
      try {
        const results = await feishuChannel.sendRaw(
          channel,
          approvalCard({ pending: { ...pending, toolName: 'approval-test（这是一次自检）', reason: '点任意按钮，验证「卡片 → 点击 → 结论」整条链路' }, timeoutMs: pending.timeoutMs, titlePrefix: config.titlePrefix }),
          { chatIds: chats, timeoutMs: config.timeoutMs },
        )
        sent = results.some((item) => item.ok)
        if (!sent) log(`审批自检：发送失败 ${results.map((item) => item.error).filter(Boolean).join('; ')}`)
      } catch (error) {
        log(`审批自检：发送异常 ${error?.message ?? error}`)
      }
      if (!sent) {
        approvalHub.abandon(id)
        sendJson(res, 400, { error: '测试卡片发送失败，看日志' })
        return
      }
      const outcome = await pending.promise
      log(`审批自检：结论 ${outcome ?? 'timeout'}`)
      sendJson(res, 200, { ok: true, outcome: outcome ?? 'timeout', id })
      return
    }

    // 自检：发一张真实的「选择题」卡片，验证选项 → 回答 → 结论这条链路
    if (pathname === `${prefix}/api/question-test`) {
      if (req.method !== 'POST') {
        sendJson(res, 405, { error: '只支持 POST' })
        return
      }
      if (!writable(req)) {
        sendJson(res, 403, { error: '令牌无效，请刷新页面' })
        return
      }
      if (questionHub === undefined) {
        sendJson(res, 400, { error: '交互问答未启用：先把「在飞书里直接批准」打开并保存' })
        return
      }
      const chats = approvalChatIds()
      const channel = config.channels.feishu
      if (chats.length === 0 || channel.appId === '' || channel.appSecret === '') {
        sendJson(res, 400, { error: '没有可用的推送目标（需要应用机器人 + 目标会话）' })
        return
      }
      const id = `qtest-${crypto.randomUUID()}`
      // `?multi=1` 时发一张多选卡片（验证「多选下拉 + 提交」那条链路）
      const params = new URL(req.url ?? '/', 'http://localhost').searchParams
      const wantMulti = params.get('multi') === '1'
      // ?timeout=180000 让自检多等一会儿（调试用）
      const wantTtl = Number(params.get('timeout'))
      const ttl = Number.isFinite(wantTtl) && wantTtl >= 5000 ? Math.min(wantTtl, 600_000) : undefined
      const testQuestion = {
        id,
        header: '自检',
        question: wantMulti ? '这是一次自检：随便选几个' : '这是一次自检：请随便选一个',
        options: [
          { label: '选项 A', description: '选我就对了' },
          { label: '选项 B', description: '也可以' },
          { label: '选项 C' },
        ],
        multiSelect: wantMulti,
      }
      const pending = questionHub.register({ ...testQuestion, chatId: chats[0], ...(ttl === undefined ? {} : { timeoutMs: ttl }) })
      if (pending === undefined) {
        sendJson(res, 429, { error: '待答问题已满，稍后再试' })
        return
      }
      log(`问答自检：发卡片（${id}），等你点选项或回编号…`)
      let sent = false
      try {
        const results = await feishuChannel.sendRaw(
          channel,
          questionCard({ pending: { ...testQuestion }, timeoutMs: pending.timeoutMs, titlePrefix: config.titlePrefix }),
          { chatIds: chats, timeoutMs: config.timeoutMs },
        )
        sent = results.some((item) => item.ok)
        if (!sent) log(`问答自检：发送失败 ${results.map((item) => item.error).filter(Boolean).join('; ')}`)
      } catch (error) {
        log(`问答自检：发送异常 ${error?.message ?? error}`)
      }
      if (!sent) {
        questionHub.abandon(id)
        sendJson(res, 400, { error: '测试卡片发送失败，看日志' })
        return
      }
      const answers = await pending.promise
      const answer = answers?.answers?.[0]
      const chosen = answer === undefined ? 'timeout' : (answer.custom ?? (answer.selected ?? []).join('、'))
      log(`问答自检：结论 ${chosen}`)
      sendJson(res, 200, { ok: true, outcome: chosen, id })
      return
    }

    if (pathname === `${prefix}/api/state` && req.method === 'GET') {
      const compat = compatSnapshot()
      // 配置页可以只显示部分渠道（ui.focusChannels）。功能都在，只是不摆出来。
      const focus = config.ui.focusChannels
      const shown = CHANNEL_DEFS.filter((def) => focus.length === 0 || focus.includes(def.id))
      const hidden = CHANNEL_DEFS.filter((def) => focus.length > 0 && !focus.includes(def.id))
      // 一次读到位：列表本身要给页面，同时用来数「正在跑的会话」供出站活性判断
      const sessionsNow = listSessions()
      const runningSessions = sessionsNow.filter((item) => item.status === 'running').length
      sendJson(res, 200, {
        ok: true,
        version: VERSION,
        config: publicConfig(config),
        channelDefs: shown.map((def) => ({ id: def.id, label: def.label, fields: def.fields, docs: def.docs ?? '', note: def.note ?? '' })),
        hiddenChannels: hidden.map((def) => ({ id: def.id, label: def.label })),
        activeChannels: configuredChannels(config),
        events: EVENT_KINDS,
        saveSupported: compat.saveMode !== 'none',
        saveMode: compat.saveMode,
        compat,
        // 哪些字段由 .env / 环境变量接管（只给变量名与文件路径，不含值）
        env: {
          overrides: envApplied.overrides,
          files: envLoaded.files.map((file) => ({ path: file, exists: fs.existsSync(file) })),
        },
        // 接收指令的目标会话：可选列表 + 当前会自动选中的那个
        sessions: sessionsNow,
        inboundTarget: resolveTargetAgent()?.id ?? null,
        entry: findEntry()?.options?.id ?? null,
        // 群聊 / 单聊选择器：接口里的群 + 入站见过的会话
        chats: chatChoices(),
        chatStore: chatStoreFile,
        chatsError: discoveredError,
        // 当前挂起的审批 / 待答问题（配置页展示用）
        pendingApprovals: approvalHub?.list() ?? [],
        pendingQuestions: questionHub?.list() ?? [],
        interactiveReady: approvalHub !== undefined,
        // 链路健康：最近收到消息的时间、最近一次失败（页面直接显示，不用翻日志）
        health: {
          startedAt: health.startedAt,
          wsStartedAt: health.wsStartedAt,
          lastInboundAt: health.lastInboundAt,
          lastCardActionAt: health.lastCardActionAt,
          lastFailure: health.lastFailure,
          // 出站活性：插件还在收宿主的会话事件吗？（探活只管飞书那条线，管不了这个）
          lastEventAt: health.lastEventAt,
          outbound: {
            lastEventAt: health.lastEventAt,
            runningSessions,
            summary: describeOutboundEvents({ lastEventAt: health.lastEventAt, runningSessions }),
          },
          liveness: liveness === undefined ? undefined : { ...liveness.snapshot(), summary: describeLiveness(liveness.snapshot()) },
          inboundEnabled: config.inbound.enabled,
          inboundMode: config.inbound.mode,
        },
      })
      return
    }

    if (pathname === `${prefix}/api/env-template` && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(renderEnvTemplate())
      return
    }

    if (pathname === `${prefix}/api/log` && req.method === 'GET') {
      sendJson(res, 200, { ok: true, lines: logs.slice(-LOG_LIMIT) })
      return
    }

    // 会话目录：给「群聊 / 单聊」选择器用
    if (pathname === `${prefix}/api/chats` && req.method === 'GET') {
      const query = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams
      await refreshBotChats(query.get('refresh') === '1')
      sendJson(res, 200, {
        ok: true,
        chats: chatChoices(),
        error: discoveredError,
        known: knownChats.length,
        discovered: discoveredChats.length,
        store: chatStoreFile,
      })
      return
    }

    // 给单个会话发一条测试消息（不需要先保存配置）
    if (pathname === `${prefix}/api/chat-test`) {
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
        const chatId = typeof body.chatId === 'string' ? body.chatId.trim() : ''
        if (chatId === '') {
          sendJson(res, 400, { error: '缺少 chatId' })
          return
        }
        // 用当前生效配置（含 .env 里的 appId/appSecret），只把目标换成一个会话
        const trial = mergeSubmitted(config, { channels: { feishu: { enabled: true, useAppBot: true, receiveChatIds: [chatId] } } })
        const info = describe({ reasonKind: 'completed', state: sampleState(), endTime: Date.now(), startedAt: Date.now() - 102000, maxChars: trial.maxChars, titlePrefix: trial.titlePrefix, content: trial.content })
        const outcomes = await dispatch(trial, info, { only: 'feishu' })
        const outcome = outcomes[0]
        const results = outcome?.results ?? []
        const failed = results.filter((item) => !item.ok)
        if (failed.length > 0 || results.length === 0) {
          const error = failed.map((item) => item.error).join('; ') || (outcome?.skipped === 'unconfigured' ? '飞书渠道未配置（缺 App ID / App Secret）' : '没有可发送的目标')
          log(`chat-test 失败 -> ${chatId}: ${error}`)
          sendJson(res, 400, { error, outcomes })
          return
        }
        log(`chat-test 已发送 -> ${chatId}`)
        sendJson(res, 200, { ok: true, chatId, outcomes })
      } catch (error) {
        sendJson(res, 400, { error: String(error?.message ?? error) })
      }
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
        // 只把「不由 env 接管」的字段写回 YAML：密钥留在 .env，绝不落进 cordis.patch.yml。
        const { cleaned, skipped } = stripEnvOverridden(body, envApplied.overrides)
        const next = mergeSubmitted(yamlConfig, cleaned)
        const effective = applyEnv(next, envLoaded.values).config
        const active = configuredChannels(effective)
        if (active.length === 0) log('没有任何可用渠道：插件将空转，只在配置页可见')
        const saved = await persist(rawFrom(next))
        log(`配置已保存（${saved.mode}${saved.path ? `: ${saved.path}` : ''}），渠道=${active.join(',') || '无'}${skipped.length > 0 ? `，跳过 ${skipped.length} 个 env 字段` : ''}`)

        // 保存后自检：确认本插件的挂载条目还在，否则重启后插件就不加载了
        let guardWarning = ''
        try {
          const patchFile = saved.path ?? resolvePatchPath({ configEditor: ctx.get('configEditor'), profileContext: ctx.get('profileContext') })
          if (patchFile !== undefined) {
            const check = verifyAfterSave(patchFile)
            if (!check.ok) {
              guardWarning = check.message
              noteFailure('保存后自检', check.message)
            }
          }
        } catch (error) {
          log(`保存后自检异常: ${error?.message ?? error}`)
        }

        sendJson(res, 200, {
          ok: true,
          mode: saved.mode,
          config: publicConfig(effective),
          activeChannels: active,
          skippedEnvFields: skipped,
          note: guardWarning !== ''
            ? guardWarning
            : skipped.length > 0 ? '已保存；由 .env 提供的字段不会被写入 YAML' : '保存成功，页面会自动刷新',
          warning: guardWarning !== '' ? guardWarning : undefined,
        })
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
        const only = typeof body.channel === 'string' && body.channel !== '' ? body.channel : undefined
        const targets = only === undefined ? configuredChannels(trial) : configuredChannels(trial).filter((id) => id === only)
        if (targets.length === 0) {
          sendJson(res, 400, { error: only === undefined ? '还没有启用任何已配置的渠道' : `渠道 ${only} 未启用或未配置` })
          return
        }
        const info = describe({ reasonKind: 'completed', state: sampleState(), endTime: Date.now(), startedAt: Date.now() - 102000, maxChars: trial.maxChars, titlePrefix: trial.titlePrefix, content: trial.content })
        const outcomes = await dispatch(trial, info, { only })
        const failed = []
        for (const outcome of outcomes) {
          if (outcome.skipped !== undefined) continue
          if (outcome.ok) {
            log(`test sent via ${outcome.channel} -> ${outcome.results.map((item) => item.target).join(', ')}`)
            continue
          }
          for (const item of outcome.results) {
            log(`test failed via ${outcome.channel} -> ${item.target}: ${item.error}`)
            failed.push({ channel: outcome.channel, error: item.error })
          }
        }
        if (failed.length > 0) {
          sendJson(res, 400, { error: failed.map((item) => `${item.channel}: ${item.error}`).join('; '), outcomes })
          return
        }
        sendJson(res, 200, { ok: true, outcomes })
      } catch (error) {
        sendJson(res, 400, { error: String(error?.message ?? error) })
      }
      return
    }

    sendJson(res, 404, { error: `未知路径 ${pathname}` })
  }

  try {
      scope.effect(() => webServer.register({ kind: 'prefix', path: config.uiPrefix, handler: (req, res) => {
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
  }

  //#region 飞书回调（@机器人下发指令）
  /** 入站消息限流器（webhook 与长连接共用）。`maxPerMinute: 0` = 不限制。 */
  const inboundLimiter = createRateLimiter(config.inbound.maxPerMinute)
  log(inboundLimiter.unlimited
    ? '限流：不限制（inbound.maxPerMinute = 0）'
    : `限流：每个会话每分钟 ${config.inbound.maxPerMinute} 条`)

  //#region 在飞书里直接批准（approval/request 瀑布）
  /** 待决审批登记处；关闭时不存在。 */
  const approvalHub = config.interactive.enabled === true
    ? createApprovalHub({ timeoutMs: config.interactive.timeoutMs })
    : undefined

  /** 待答问题登记处（`user-questions/request` 瀑布）；同样只在开启时存在。 */
  const questionHub = config.interactive.enabled === true
    ? createQuestionHub({ timeoutMs: config.interactive.timeoutMs })
    : undefined

  /** 审批卡片发到哪些会话（复用通知目标）。 */
  function approvalChatIds() {
    return config.channels.feishu.receiveChatIds ?? []
  }

  /** 谁有权点按钮：优先 interactive.allowFromUsers，回退到接收白名单。 */
  function approvalUsers() {
    const own = config.interactive.allowFromUsers
    return Array.isArray(own) && own.length > 0 ? own : config.inbound.allowedUserIds
  }

  /**
   * 接管一次工具审批：发卡片 → 等点击 / 文字回复 → 返回 outcome。
   *
   * 设计要点：任何异常、发送失败、超时、turn 被中止，都走 `next()` 交还给 GUI——
   * 插件只做「加速」，绝不能让审批卡在这里没人处理。
   */
  async function handleApprovalRequest(request, next) {
    const channel = config.channels.feishu
    const chats = approvalChatIds()
    if (channel?.enabled !== true || chats.length === 0 || channel.appId === '' || channel.appSecret === '') return next()
    const sessionId = request?.agent?.session?.id ?? ''
    const state = states.get(sessionId)
    const cwd = state?.cwd ?? ''
    const pending = approvalHub.register({
      id: request.id,
      toolName: request.toolName ?? '',
      reason: request.reason ?? '',
      cwd,
      project: projectName(cwd),
      sessionId,
      chatId: chats[0],
    })
    if (pending === undefined) return next()

    // turn 被中止时立刻放弃等待，避免 promise 悬着
    const signal = request.signal
    const onAbort = () => approvalHub.abandon(pending.id)
    if (signal !== undefined && typeof signal.addEventListener === 'function') {
      if (signal.aborted === true) {
        approvalHub.abandon(pending.id)
      } else {
        signal.addEventListener('abort', onAbort, { once: true })
      }
    }

    let sent = false
    try {
      const results = await feishuChannel.sendRaw(
        channel,
        approvalCard({ pending: { ...request, id: pending.id }, timeoutMs: pending.timeoutMs, titlePrefix: config.titlePrefix }),
        { chatIds: chats, timeoutMs: config.timeoutMs },
      )
      sent = results.some((item) => item.ok)
      if (!sent) log(`审批卡片发送失败: ${results.map((item) => item.error).filter(Boolean).join('; ')}`)
    } catch (error) {
      log(`审批卡片发送异常: ${error?.message ?? error}`)
    }
    if (!sent) {
      approvalHub.abandon(pending.id)
      return next()
    }

    log(`审批：已推送到飞书（${request.toolName ?? '工具'}，${Math.round(pending.timeoutMs / 1000)}s 内可点）`)
    const outcome = await pending.promise
    if (signal !== undefined && typeof signal.removeEventListener === 'function') signal.removeEventListener('abort', onAbort)
    if (outcome === undefined) {
      log('审批：超时或被中止，交还给 GUI')
      void notifySettledElsewhere({ chatIds: chats, text: '⏳ 这条审批已过期，请到电脑上的 DSH 界面处理。' })
      return next()
    }
    log(`审批：飞书侧已决定 -> ${outcome}`)
    return outcome
  }

  /**
   * 补一条飞书纯文本消息：卡片过期、或在电脑上已经答过了。
   * 目的是别让那张卡片看起来还能点。
   */
  async function notifySettledElsewhere({ chatIds, text }) {
    const channel = config.channels.feishu
    if (channel?.enabled !== true) return
    const targets = Array.isArray(chatIds) && chatIds.length > 0 ? chatIds : approvalChatIds()
    if (targets.length === 0 || channel.appId === '' || channel.appSecret === '') return
    try {
      await feishuChannel.sendRaw(channel, { msg_type: 'text', content: { text } }, { chatIds: targets, timeoutMs: config.timeoutMs })
      log(`提示已发：${clip(text, 50)}`)
    } catch (error) {
      log(`提示发送失败: ${error?.message ?? error}`)
    }
  }

  /**
   * 接管一次 `ask_user_question`：发选项卡片 → 等点击 / 编号回复 → 返回 `{ answers }`。
   *
   * 只处理**单问题**请求（最常见）。多问题请求直接交还 GUI，避免答案错位。
   * 任何失败（发送异常、超时、被中止）都 `next()`，绝不让 agent 卡住。
   */
  async function handleQuestionRequest(request, next) {
    const channel = config.channels.feishu
    const chats = approvalChatIds()
    if (channel?.enabled !== true || chats.length === 0 || channel.appId === '' || channel.appSecret === '') return next()
    const questions = Array.isArray(request?.questions) ? request.questions : []
    if (questions.length !== 1) {
      log(`问答：一次问了 ${questions.length} 个问题，交还 GUI（飞书只接管单问题）`)
      return next()
    }
    const question = questions[0]
    const sessionId = request?.agent?.session?.id ?? ''
    const pending = questionHub.register({
      id: question.id ?? `q-${crypto.randomUUID()}`,
      question: question.question ?? '',
      header: question.header ?? '',
      detail: question.detail ?? '',
      options: Array.isArray(question.options) ? question.options : [],
      multiSelect: question.multiSelect === true,
      chatId: chats[0],
      sessionId,
    })
    if (pending === undefined) return next()

    const signal = request.signal
    const onAbort = () => questionHub.abandon(pending.id)
    if (signal !== undefined && typeof signal.addEventListener === 'function') {
      if (signal.aborted === true) questionHub.abandon(pending.id)
      else signal.addEventListener('abort', onAbort, { once: true })
    }

    let sent = false
    try {
      const results = await feishuChannel.sendRaw(
        channel,
        questionCard({
          pending: {
            id: pending.id,
            header: question.header ?? '',
            question: question.question ?? '',
            detail: question.detail ?? '',
            options: Array.isArray(question.options) ? question.options : [],
            multiSelect: question.multiSelect === true,
          },
          timeoutMs: pending.timeoutMs,
          titlePrefix: config.titlePrefix,
        }),
        { chatIds: chats, timeoutMs: config.timeoutMs },
      )
      sent = results.some((item) => item.ok)
      if (!sent) log(`问答卡片发送失败: ${results.map((item) => item.error).filter(Boolean).join('; ')}`)
    } catch (error) {
      log(`问答卡片发送异常: ${error?.message ?? error}`)
    }
    if (!sent) {
      questionHub.abandon(pending.id)
      return next()
    }

    const optionCount = Array.isArray(question.options) ? question.options.length : 0
    log(`问答：已推送到飞书（「${clip(question.question ?? '', 40)}」，${optionCount} 个选项，${Math.round(pending.timeoutMs / 1000)}s）`)

    // 双通道：电脑上的弹窗照常出现（next()），飞书卡片也发；谁先答谁生效。
    if (config.interactive.dualQuestions === true && typeof next === 'function') {
      const guiPromise = Promise.resolve()
        .then(() => next())
        .then((value) => ({ side: 'gui', value }))
        .catch((error) => ({ side: 'gui', value: undefined, error }))
      const feishuPromise = pending.promise.then((value) => ({ side: 'feishu', value }))
      const winner = await Promise.race([guiPromise, feishuPromise])
      if (signal !== undefined && typeof signal.removeEventListener === 'function') signal.removeEventListener('abort', onAbort)

      if (winner.side === 'gui') {
        // 电脑上先答了：飞书那张卡作废，并告诉用户别在飞书再点了
        const value = winner.value
        const answered = value?.answers?.[0]
        log(`问答：电脑侧先回答（${answered?.custom ?? (answered?.selected ?? []).join('、') ?? '—'}），飞书卡片作废`)
        if (questionHub.abandon(pending.id)) {
          // 等它发完再返回，避免调用方紧接着读到「还没发出去」的状态
          await notifySettledElsewhere({
            chatIds: chats,
            text: `💻 这条已经在电脑上回答了（${answered?.custom ?? (answered?.selected ?? []).join('、') ?? ''}），飞书这张卡片作废。`,
          })
        }
        return value
      }

      // 飞书先答：把答案同步回宿主，让电脑上的弹窗也关掉
      const answers = winner.value
      if (answers === undefined) {
        log('问答：飞书侧超时，电脑弹窗继续等你')
        void notifySettledElsewhere({ chatIds: chats, text: '⏳ 这条问题已过期，请在电脑上回答。' })
        return undefined === answers ? next() : answers
      }
      const answer = answers.answers?.[0]
      log(`问答：飞书侧已回答 -> ${answer?.custom ?? (answer?.selected ?? []).join('、')}`)
      const callId = request?.wait?.callId ?? request?.callId
      try {
        const seam = ctx.get('userQuestions')
        if (seam !== undefined && typeof seam.answer === 'function' && callId !== undefined) {
          await seam.answer(request.agent, callId, answers)
          log('问答：已把飞书答案同步回宿主（电脑弹窗会关闭）')
        }
      } catch (error) {
        log(`问答：同步答案回宿主失败（${error?.message ?? error}），仍按飞书答案返回`)
      }
      return answers
    }

    const answers = await pending.promise
    if (signal !== undefined && typeof signal.removeEventListener === 'function') signal.removeEventListener('abort', onAbort)
    if (answers === undefined) {
      log('问答：超时或被中止，交还给 GUI')
      void notifySettledElsewhere({ chatIds: chats, text: '⏳ 这条问题已过期，请在电脑上回答。' })
      return next()
    }
    const answer = answers.answers?.[0]
    log(`问答：飞书侧已回答 -> ${answer?.custom ?? (answer?.selected ?? []).join('、')}`)
    return answers
  }

  /**
   * 通知卡片底部的按钮。`value` 会原样回到 `handleCardAction`。
   * @param sessionId - 这条通知属于哪个会话。
   * @param cardId - 这条通知的卡片 id（防重复点击用；老卡片可能没有）。
   */
  function sessionActions(sessionId, cardId = '') {
    const base = cardId === '' ? { sessionId } : { sessionId, cardId }
    return [
      { text: '重试', value: { kind: 'session', action: 'retry', ...base } },
      { text: '继续', type: 'primary', value: { kind: 'session', action: 'continue', ...base } },
      { text: '历史对话', value: { kind: 'session', action: 'history', ...base } },
      { text: '新开会话', value: { kind: 'session', action: 'new', ...base } },
      { text: '归档', value: { kind: 'session', action: 'archive', ...base } },
    ]
  }

  /**
   * 防重复点击：同一条通知的同一个按钮只认一次。
   *
   * 卡片按钮本身没有状态，飞书也不会自动禁用；不拦的话「重试」点两次就
   * 真的重跑两次、「新开会话」能连开好几个。键是 `<cardId>:<action>`，
   * 30 分钟后自动过期（顺便清垃圾）。
   * @param value - `action.value`。
   * @returns 是否第一次点（true = 放行）。
   */
  function claimCardAction(value) {
    const cardId = typeof value?.cardId === 'string' ? value.cardId : ''
    // 老卡片没带 cardId：没法区分，放行（向后兼容）
    if (cardId === '') return true
    const action = String(value?.action ?? '')
    // 「历史对话」只是把选择卡再发一遍，重复点无害，不拦
    if (action === 'history') return true
    const key = `${cardId}:${action}`
    const now = Date.now()
    for (const [existing, at] of usedCardActions) {
      if (now - at > CARD_ACTION_TTL_MS) usedCardActions.delete(existing)
    }
    if (usedCardActions.has(key)) return false
    usedCardActions.set(key, now)
    return true
  }

  /**
   * 用应用机器人**另发一条**卡片（不覆盖原通知）。
   * @param chatId - 目标会话。
   * @param card - 卡片 data。
   * @returns `{ ok, error? }`。
   */
  async function sendCard(chatId, card) {
    const channel = config.channels.feishu
    if (channel?.enabled !== true || channel.useAppBot !== true || channel.appId === '' || channel.appSecret === '') {
      return { ok: false, error: '发卡片需要启用飞书应用机器人（App ID / App Secret）' }
    }
    try {
      const results = await feishuChannel.sendRaw(channel, { msg_type: 'interactive', card }, {
        chatIds: chatId === '' ? channel.receiveChatIds : [chatId],
        timeoutMs: config.timeoutMs,
      })
      if (results.some((item) => item.ok)) return { ok: true }
      return { ok: false, error: results.map((item) => item.error).filter(Boolean).join('; ') }
    } catch (error) {
      return { ok: false, error: String(error?.message ?? error) }
    }
  }

  /**
   * 给当前会话改名（`改名 新标题`）。
   * 会话标题由 DSH 的起名模型按第一句话生成，短消息（「嗯嗯」「好的」）常被起成英文，
   * 这条命令用来改回中文。
   * @param options - title / message / via。
   */
  async function applyRename({ title, message, via }) {
    const target = resolveTargetAgent()
    if (target === undefined) {
      void replyToChat(message.chatId, '现在没有可用的会话可以改名：先在 DSH 里打开一个，或发「列表」选一个。')
      return { ok: false, renamed: false, reason: 'no-target' }
    }
    const titles = ctx.get('sessionTitle')
    if (titles === undefined || typeof titles.rename !== 'function') {
      void replyToChat(message.chatId, '这个宿主版本不支持改标题（没有 sessionTitle 服务）。')
      return { ok: false, renamed: false, reason: 'unsupported' }
    }
    try {
      await titles.rename(target.session ?? target, title)
    } catch (error) {
      const detail = String(error?.message ?? error)
      log(`[${via}] 改名失败：${detail}`)
      void replyToChat(message.chatId, `❌ 改名失败：${detail}`)
      return { ok: false, renamed: false, error: detail }
    }
    // 插件自己的标题缓存和路由清单一起更新，否则「@新标题」还找不到
    createdTitles.set(target.id, title)
    sessionRoster.remember([{ id: target.id, label: title, status: typeof target.status === 'string' ? target.status : '', live: true }, ...rosterSessions()])
    log(`[${via}] 改名：${target.id} -> ${title}`)
    void replyToChat(message.chatId, `✅ 已改名：「${title}」`)
    return { ok: true, renamed: true, session: target.id, title }
  }

  /** 卡片新建的空会话：等着第一句话来当标题。 */
  const awaitingFirstPrompt = new Set()

  /**
   * 把当前会话归档（`归档`）。DSH 的归档是可恢复的：会话从侧栏收进归档列表，文件还在。
   * @param options - target（留空 = 当前会话）/ message / via。
   */
  async function applyArchive({ target, message, via, silent = false }) {
    const registry = ctx.get('workspaceRegistry')
    if (registry === undefined || typeof registry.archiveSession !== 'function') {
      if (!silent) void replyToChat(message.chatId, '这个宿主版本不支持归档（没有 workspaceRegistry.archiveSession）。')
      return { ok: false, archived: false, reason: 'unsupported' }
    }
    const sessionId = resolveSessionByHint(target) ?? resolveTargetAgent()?.id ?? ''
    if (sessionId === '') {
      if (!silent) void replyToChat(message.chatId, '现在没有可归档的会话：先在 DSH 里打开一个，或发「列表」选一个。')
      return { ok: false, archived: false, reason: 'no-target' }
    }
    try {
      // stopActivity：会话正在跑的时候也能归档（不然宿主会拒）
      await registry.archiveSession(sessionId, { stopActivity: true })
    } catch (error) {
      const detail = String(error?.message ?? error)
      log(`[${via}] 归档失败：${detail}`)
      if (!silent) void replyToChat(message.chatId, `❌ 归档失败：${detail}`)
      return { ok: false, archived: false, error: detail }
    }
    if (lastRoutedSessionId === sessionId) lastRoutedSessionId = ''
    log(`[${via}] 归档：${sessionId}`)
    if (!silent) void replyToChat(message.chatId, `🗄 已归档（可恢复）：发「恢复 ${sessionId.slice(-4)}」就能捞回来`)
    return { ok: true, archived: true, session: sessionId }
  }

  /**
   * 把归档里的会话恢复（`恢复 91f7`）。
   * 归档后它不在常规清单里，所以按 id 后几位 / 标题模糊匹配。
   * @param options - target（id 后几位或标题）/ message / via。
   */
  async function applyUnarchive({ target, message, via }) {
    const registry = ctx.get('workspaceRegistry')
    if (registry === undefined || typeof registry.unarchiveSession !== 'function') {
      void replyToChat(message.chatId, '这个宿主版本不支持恢复归档（没有 workspaceRegistry.unarchiveSession）。')
      return { ok: false, unarchived: false, reason: 'unsupported' }
    }
    const archived = Array.isArray(registry.archivedSessionIds) ? registry.archivedSessionIds.map((id) => String(id)) : []
    if (archived.length === 0) {
      void replyToChat(message.chatId, '归档列表是空的，没有要恢复的会话。')
      return { ok: false, unarchived: false, reason: 'empty' }
    }
    const wanted = String(target ?? '').trim().toLowerCase()
    const picked = wanted === ''
      ? archived[archived.length - 1]
      : archived.find((id) => id.toLowerCase() === wanted || normalizeSessionId(id).toLowerCase() === normalizeSessionId(wanted).toLowerCase())
        ?? archived.find((id) => normalizeSessionId(id).toLowerCase().endsWith(normalizeSessionId(wanted).toLowerCase()))
    if (picked === undefined) {
      const hints = archived.slice(-8).map((id) => id.slice(-6)).join('、')
      void replyToChat(message.chatId, `归档里没找到「${target}」。最近归档的（发「恢复 <这一串>」）：${hints || '（空）'}`)
      return { ok: false, unarchived: false, reason: 'no-match' }
    }
    try {
      await registry.unarchiveSession(picked)
    } catch (error) {
      const detail = String(error?.message ?? error)
      log(`[${via}] 恢复失败：${detail}`)
      void replyToChat(message.chatId, `❌ 恢复失败：${detail}`)
      return { ok: false, unarchived: false, error: detail }
    }
    log(`[${via}] 恢复归档：${picked}`)
    void replyToChat(message.chatId, `♻️ 已恢复：${picked.slice(-6)}（发「列表」就能看到它）`)
    return { ok: true, unarchived: true, session: picked }
  }

  /**
   * 按用户的写法找会话：id 全等 / id 后缀 / 标题前缀。
   * @param hint - 用户写的目标。
   * @returns 会话 id 或 undefined。
   */
  function resolveSessionByHint(hint) {
    const wanted = String(hint ?? '').trim().toLowerCase()
    if (wanted === '') return undefined
    const sessions = rosterSessions()
    const exact = sessions.find((item) => item.id.toLowerCase() === wanted)
    if (exact !== undefined) return exact.id
    const bySuffix = sessions.find((item) => normalizeSessionId(item.id).toLowerCase().endsWith(wanted))
    if (bySuffix !== undefined) return bySuffix.id
    const byLabel = sessions.find((item) => String(item.label ?? '').toLowerCase().startsWith(wanted))
    return byLabel?.id
  }

  /**
   * 把当前会话挂到某个分组（`分组 日常`）。
   * @param options - group（工作区名）/ message / via。
   */
  async function applyGroup({ group, message, via }) {
    const target = resolveTargetAgent()
    if (target === undefined) {
      void replyToChat(message.chatId, '现在没有可用的会话可以归组：先在 DSH 里打开一个，或发「列表」选一个。')
      return { ok: false, grouped: false, reason: 'no-target' }
    }
    const hit = findWorkspace(group)
    if (hit === undefined) {
      const names = workspaceInfo().workspaces.map((item) => `· ${item.title || item.path}`).join('\n')
      void replyToChat(message.chatId, `没找到叫「${group}」的分组。现有：\n${names || '（一个都没有）'}\n\n用法：\`分组 日常\``)
      return { ok: false, grouped: false, reason: 'no-workspace' }
    }
    const ok = await attachToWorkspace(hit.id, target.id)
    if (!ok) {
      void replyToChat(message.chatId, '归组失败：这个宿主没有 workspaceRegistry（或没有 attachSession），只能在 DSH 界面里拖。')
      return { ok: false, grouped: false, reason: 'unsupported' }
    }
    log(`[${via}] 归组：${target.id} -> ${hit.title || hit.path}`)
    void replyToChat(message.chatId, `✅ 已归到分组「${hit.title || hit.path}」`)
    return { ok: true, grouped: true, session: target.id, group: hit.title || hit.path }
  }

  /**
   * 把会话挂到工作区（DSH 的分组）。
   *
   * 分组不是按目录自动归的：`workspace.json` 里每个工作区有自己的 `sessionIds` 列表，
   * GUI 新建会话后调的是 `ctx.workspaceRegistry.get(id).attachSession(sessionId)`。
   * 我们建的会话也必须走这一步，否则目录对、但侧栏仍显示「未分组」（实测踩过）。
   * @param workspaceId - 工作区 id。
   * @param sessionId - 会话 id。
   * @returns 是否成功挂上。
   */
  async function attachToWorkspace(workspaceId, sessionId) {
    if (typeof workspaceId !== 'string' || workspaceId === '') return false
    if (typeof sessionId !== 'string' || sessionId === '') return false
    const registry = ctx.get('workspaceRegistry')
    if (registry === undefined || typeof registry.get !== 'function') {
      log('宿主没有 workspaceRegistry，分组只能靠目录（GUI 里会显示未分组）')
      return false
    }
    try {
      const workspace = registry.get(workspaceId)
      if (workspace === undefined || workspace === null) return false
      if (typeof workspace.attachSession !== 'function') return false
      await workspace.attachSession(sessionId)
      log(`会话 ${sessionId} 已挂到分组「${workspace.title || workspace.path || workspaceId}」`)
      return true
    } catch (error) {
      log(`挂分组失败：${error?.message ?? error}`)
      return false
    }
  }

  /**
   * 卡片新建的会话拿到第一句话时，把标题改成那句话。
   *
   * 为什么不用 DSH 自己的起名模型：它对「嗯嗯」「好的」这种超短内容会起成英文
   * （实测出现过 `Greeting` / `Casual acknowledgement`）。这里直接用原文，
   * 中文进中文出，和「第一句话当标题」的直觉一致；想换再发 `改名 新标题`。
   * @param sessionId - 会话 id。
   * @param text - 第一句用户消息。
   */
  async function renameFromFirstPrompt(sessionId, text) {
    if (typeof sessionId !== 'string' || sessionId === '') return
    if (!awaitingFirstPrompt.has(sessionId)) return
    awaitingFirstPrompt.delete(sessionId)
    const titles = ctx.get('sessionTitle')
    if (titles === undefined || typeof titles.rename !== 'function') return
    const title = clip(String(text).replace(/\s+/g, ' ').trim(), 24)
    if (title === '') return
    try {
      const agent = ctx.get('agents')?.get?.(sessionId)
      await titles.rename(agent?.session ?? agent ?? { id: sessionId }, title)
      createdTitles.set(sessionId, title)
      log(`新会话按第一句设置标题：「${title}」`)
    } catch (error) {
      log(`按第一句改名失败（不影响使用）：${error?.message ?? error}`)
    }
  }

  /**
   * 执行卡片按钮：重试 / 继续 / 历史对话 / 新开会话（选分组）。
   *
   * 权限由调用方（`handleCardAction`）先按「允许操作的人」白名单校验过。
   * @param value - `action.value`：`{ kind:'session', action, sessionId }`。
   * @param operator - 点击者的 open_id。
   * @param event - 原始事件（取 chat_id 用）。
   * @returns 卡片回调响应体。
   */
  async function runSessionAction(value, operator, event) {
    const sessionId = String(value.sessionId ?? '')
    const action = String(value.action ?? '')
    const chatId = String(event?.context?.open_chat_id ?? event?.context?.openChatId ?? '')
    const meta = { chatId, userId: operator, via: 'card' }
    const KNOWN = new Set(['retry', 'continue', 'history', 'pick', 'new', 'new-here', 'archive'])
    if (!KNOWN.has(action)) return { toast: { type: 'error', content: '不认识的按钮' } }

    // 「归档」：直接把这个会话收进归档（可恢复）
    if (action === 'archive') {
      const outcome = await applyArchive({ target: sessionId, message: { chatId, userId: operator }, via: 'card', silent: true })
      if (outcome?.archived === true) {
        return { toast: { type: 'success', content: `已归档（可恢复）：发「恢复 ${String(outcome.session).slice(-4)}」就能捞回来` } }
      }
      return { toast: { type: 'error', content: `归档失败：${outcome?.error ?? outcome?.reason ?? '未知原因'}` } }
    }

    // 「历史对话」：单独发一张选择卡（不覆盖原通知），点哪个就切到哪个
    if (action === 'history') {
      const card = sessionPickerCard({
        sessions: rosterSessions(),
        titlePrefix: config.titlePrefix,
        currentSessionId: lastRoutedSessionId,
      })
      const sent = await sendCard(chatId, card)
      if (sent.ok !== true) return { toast: { type: 'error', content: `发不了选择卡：${sent.error}` } }
      log(`卡片按钮：${operator || '未知'} 打开历史对话选择卡`)
      return { toast: { type: 'success', content: '历史对话已发到会话里，点一个就切过去' } }
    }

    // 选中某个历史会话：唤醒并设为「粘性目标」，之后的普通消息都发给它
    if (action === 'pick') {
      const label = rosterSessions().find((item) => normalizeSessionId(item.id) === normalizeSessionId(sessionId))?.label ?? ''
      const resolved = await resolveAgentFor(sessionId)
      if (resolved.agent === undefined) return { toast: { type: 'error', content: `切不过去：${resolved.error}` } }
      lastRoutedSessionId = resolved.agent.id
      lastRoutedAt = Date.now()
      log(`卡片按钮：${operator || '未知'} 切换目标会话 -> ${resolved.agent.id}${label === '' ? '' : `（${label}）`}`)
      // 把这**张选择卡**重画一遍：蓝框要跟着挪到刚选的那个上，
      // 否则用户点完 2，卡片上还是 1 高亮（看起来像没生效）。
      return {
        toast: { type: 'success', content: `已切到「${label || resolved.agent.id.slice(-6)}」，之后的消息都发给它` },
        card: {
          type: 'raw',
          data: sessionPickerCard({
            sessions: rosterSessions(),
            titlePrefix: config.titlePrefix,
            currentSessionId: resolved.agent.id,
          }),
        },
      }
    }

    // 「新开会话」：弹一张表单卡——标题自己填、分组下拉选、还能顺手新建分组
    if (action === 'new') {
      const card = newSessionFormCard({
        workspaces: workspaceInfo().workspaces,
        titlePrefix: config.titlePrefix,
        // 表单字段名里带这个 id：提交时靠它把指令还给同一条通知背后的会话
        sessionId: sessionId !== '' ? sessionId : lastRoutedSessionId,
        cardId: typeof value.cardId === 'string' ? value.cardId : '',
      })
      const sent = await sendCard(chatId, card)
      if (sent.ok !== true) return { toast: { type: 'error', content: `发不了新建卡片：${sent.error}` } }
      return { toast: { type: 'success', content: '填标题、选分组，然后点「创建会话」' } }
    }

    if (action === 'new-here') {
      return createFromCard({ group: String(value.group ?? ''), sessionId, chatId, operator })
    }

    // 「重试」重放这个会话里记到的上一条用户指令；「继续」就是发两个字
    const text = action === 'retry' ? String(states.get(sessionId)?.lastUser ?? '').trim() : '继续'
    if (text === '') {
      return { toast: { type: 'error', content: '没记到上一条指令，直接把内容发给我更快' } }
    }
    const resolved = await resolveAgentFor(sessionId)
    if (resolved.agent === undefined) {
      return { toast: { type: 'error', content: `会话唤不醒：${resolved.error}` } }
    }
    try {
      await enqueue(text, meta, resolved.agent)
    } catch (error) {
      return { toast: { type: 'error', content: `提交失败：${String(error?.message ?? error)}` } }
    }
    log(`卡片按钮：${operator || '未知'} 让 ${sessionId} ${action === 'retry' ? '重试上一条指令' : '继续'}`)
    return { toast: { type: 'success', content: action === 'retry' ? '已重试上一条指令' : '已让它继续' } }
  }

  /**
   * 这次卡片回调是不是「新开会话」表单的提交。
   *
   * 飞书表单提交**不回传按钮 value**（只给 `action.name` 和 `action.form_value`），
   * 所以靠字段名前缀认：`title:` / `group:` / `dir:` 都是我们这张卡独有的。
   * @param event - `card.action.trigger` 的 event。
   */
  function isNewSessionFormSubmit(event) {
    const form = event?.action?.form_value ?? event?.action?.formValue ?? {}
    if (form === null || typeof form !== 'object') return false
    return Object.keys(form).some((key) => key.startsWith('title:') || key.startsWith('group:') || key.startsWith('dir:'))
  }

  /**
   * 从表单里按前缀取一个字段（飞书给的都是字符串，多选可能给数组）。
   * @param form - `action.form_value`。
   * @param prefix - 字段名前缀，如 `title:`。
   */
  function formField(form, prefix) {
    const key = Object.keys(form ?? {}).find((name) => name.startsWith(prefix))
    if (key === undefined) return ''
    const value = form[key]
    if (typeof value === 'string') return value.trim()
    if (Array.isArray(value)) return String(value[0] ?? '').trim()
    return ''
  }

  /**
   * 处理「新开会话」表单：标题可留空（用第一句话），分组可选已有、也可填目录新建。
   * @param event - 卡片事件（取 chat_id 与表单值）。
   * @param operator - 点击者 open_id。
   */
  async function submitNewSessionForm(event, operator) {
    const action = event?.action ?? {}
    const form = action.form_value ?? action.formValue ?? {}
    const chatId = String(event?.context?.open_chat_id ?? '')
    const title = formField(form, 'title:')
    const rawGroup = formField(form, 'group:')
    const dir = formField(form, 'dir:')
    // 字段名里带着发起这次新建的会话 id：没有运行中的会话时靠它借模型和目录
    const titleKey = Object.keys(form ?? {}).find((name) => name.startsWith('title:'))
    const sessionHint = titleKey === undefined ? '' : titleKey.slice('title:'.length)
    // 按钮名是 `submit:<sessionId>:<cardId>`——带上卡 id 才能拦住重复提交
    const nameParts = String(action.name ?? '').split(':')
    const cardId = typeof nameParts[2] === 'string' ? nameParts[2] : ''
    log(`新开会话表单：title=${title || '(空)'} group=${rawGroup || '(空)'} dir=${dir || '(空)'} from=${sessionHint || '(无)'}`)

    if (cardId !== '' && usedCardActions.has(`form:${cardId}`)) {
      return { toast: { type: 'info', content: '这张表单已经提交过了，要再建一个请点通知卡片上的「新开会话」' } }
    }

    try {
      // ① 选了「＋ 新建分组」：填名字就行（自动建在当前项目的同级目录下），也接受绝对路径
      if (rawGroup === '__new__') {
        if (dir === '') {
          return { toast: { type: 'error', content: '选了「新建分组」，在第三个框里填个名字就行（例如 周报），我会建在当前项目的同级目录下' } }
        }
        const groupPath = resolveNewGroupPath(dir)
        if (groupPath === '') {
          return { toast: { type: 'error', content: `「${dir}」没法当分组名。换个名字（例如 周报），或者直接填绝对路径 D:\\DSHdata\\周报` } }
        }
        const workspace = await ensureWorkspace(groupPath)
        if (workspace === undefined) {
          return { toast: { type: 'error', content: `建不了分组「${dir}」：宿主没有 workspaceRegistry，或这个路径建不出来` } }
        }
        return finishNewSession(await createFromCard({ title, workspaceId: workspace.id, sessionId: sessionHint, chatId, operator }), cardId)
      }

      // ② 选了下拉里的已有分组（dir 里有东西也忽略——多半是填错框）
      if (rawGroup !== '' && rawGroup !== '__none__') {
        const hit = workspaceInfo().workspaces.find((item) => item.id === rawGroup)
        if (hit !== undefined) {
          return finishNewSession(await createFromCard({ title, workspaceId: hit.id, sessionId: sessionHint, chatId, operator }), cardId)
        }
        // 下拉里存的可能是名字（旧卡）——按名字再试一次
        return finishNewSession(await createFromCard({ title, group: rawGroup, sessionId: sessionHint, chatId, operator }), cardId)
      }

      // ③ 不分组
      return finishNewSession(await createFromCard({ title, group: '', sessionId: sessionHint, chatId, operator }), cardId)
    } catch (error) {
      const detail = String(error?.message ?? error)
      log(`新开会话表单异常：${detail}`)
      return { toast: { type: 'error', content: `新建失败：${detail}` } }
    }
  }

  /**
   * 表单新建成功后：把那张表单换成结果卡（这样就没法重复提交了）。
   * @param result - `createFromCard()` 的返回值。
   * @param cardId - 表单卡 id（记进已用集合，双保险）。
   */
  function finishNewSession(result, cardId) {
    if (result?.created === undefined) return result
    if (cardId !== '') usedCardActions.set(`form:${cardId}`, Date.now())
    return {
      toast: result.toast,
      card: {
        type: 'raw',
        data: createdCard({ title: result.created.title, group: result.created.group, titlePrefix: config.titlePrefix }),
      },
    }
  }

  /**
   * 路径是不是绝对路径（Windows 盘符 / UNC / POSIX 都认）。
   * 宿主对非绝对路径会直接抛 `Workspace path is not fully qualified`，
   * 所以先自己拦一下，给一句人话。
   * @param value - 用户填的目录。
   */
  function isAbsolutePath(value) {
    const text = String(value ?? '').trim()
    if (text === '') return false
    return /^[A-Za-z]:[\\/]/.test(text) || text.startsWith('\\\\') || text.startsWith('/')
  }

  /**
   * 把用户填的「新分组」解析成绝对路径。
   *
   * 用户在表单里通常只会填一个名字（比如「周报」），不该逼他背绝对路径：
   * - 填了绝对路径 → 就用它；
   * - 只填名字 → 建在**当前项目的同级目录**下（`D:\DSHdata\个人项目` → `D:\DSHdata\周报`），
   *   和 DSH 自己的工作区摆放习惯一致。
   * @param value - 用户填的内容。
   * @returns 绝对路径；无法解析时返回空串。
   */
  function resolveNewGroupPath(value) {
    const raw = String(value ?? '').trim()
    if (raw === '') return ''
    if (isAbsolutePath(raw)) return raw
    // 名字里不能带路径分隔符和 Windows 非法字符，避免建出奇怪的目录
    const safeName = raw.replace(/[\\/:*?"<>|]+/g, '-').replace(/^\.+$/, '').trim()
    if (safeName === '') return ''
    const base = projectRoot()
    const parent = base === '' ? '' : path.dirname(base)
    if (parent === '' || parent === base) return ''
    return path.join(parent, safeName)
  }

  /**
   * 按路径拿到工作区：已存在就复用，不存在就新建（目录不存在时先建出来）。
   *
   * 注意 `resolveByPath` / `create` 都是**异步**的，必须 await——
   * 之前漏了 await，把 Promise 当成工作区，`workspace.id` 是 undefined，
   * 最后冒出来一个 "Workspace path is not fully qualified" 让飞书显示"处理失败"。
   * @param dirPath - 绝对路径。
   * @returns 工作区对象（含 id）或 undefined。
   */
  async function ensureWorkspace(dirPath) {
    const registry = ctx.get('workspaceRegistry')
    if (registry === undefined) return undefined
    try {
      // 目录先建出来：宿主建工作区时要求路径存在
      try {
        if (typeof dirPath === 'string' && dirPath !== '') fs.mkdirSync(dirPath, { recursive: true })
      } catch (error) {
        log(`建目录失败（继续尝试）：${error?.message ?? error}`)
      }
      if (typeof registry.resolveByPath === 'function') {
        const existing = await registry.resolveByPath(dirPath)
        if (existing !== undefined && existing !== null && typeof existing === 'object' && existing.id !== undefined) {
          log(`分组已存在，复用：${dirPath}`)
          return existing
        }
      }
      if (typeof registry.create === 'function') {
        const created = await registry.create(dirPath)
        if (created !== undefined && created !== null && typeof created === 'object' && created.id !== undefined) {
          log(`已新建分组：${dirPath}`)
          return created
        }
      }
    } catch (error) {
      log(`新建分组失败：${error?.message ?? error}`)
    }
    return undefined
  }

  /**
   * 从卡片按钮新建会话（可指定分组）。
   * @param options - group（工作区名）/ workspaceId（已知工作区 id）/ title（留空用默认名）
   *   / sessionId（借模型的参照）/ chatId / operator。
   */
  async function createFromCard({ group, title, workspaceId, workspaceLabel, sessionId, chatId, operator }) {
    // 没给标题就先给个中文默认名：否则 DSH 的起名模型按第一句（常是「嗯嗯」）会起成英文。
    const finalTitle = typeof title === 'string' && title !== '' ? title : `飞书 · ${stamp(new Date()).slice(5, 16)}`
    const created = await createSession({
      title: finalTitle,
      text: '',
      group: group === '' || group === undefined ? undefined : group,
      workspaceId: workspaceId === undefined ? '' : workspaceId,
      message: { chatId, userId: operator },
      via: 'card',
      hintSessionId: sessionId,
    })
    if (created?.created === true) {
      const groupLabel = typeof workspaceLabel === 'string' && workspaceLabel !== '' ? workspaceLabel : (group ?? '')
      log(`卡片按钮：${operator || '未知'} 新建了会话 ${created.session}${groupLabel === '' ? '' : `（分组 ${groupLabel}）`}`)
      return {
        toast: { type: 'success', content: `已新建会话${groupLabel === '' ? '' : `（${groupLabel}）`}，直接发第一句话就能用` },
        // 给调用方拼结果卡用（表单提交成功后要替换掉那张表单）
        created: { session: created.session, title: finalTitle, group: groupLabel },
      }
    }
    return { toast: { type: 'error', content: `新建失败：${created?.reason ?? created?.error ?? '未知原因'}` } }
  }

  /**
   * 处理交互卡片按钮点击。
   * @param event - `card.action.trigger` 的 event。
   * @returns 飞书卡片回调的响应体 `{ toast, card }`。
   */
  function handleCardAction(event) {
    health.lastCardActionAt = Date.now()
    // 飞书不同版本的表单提交字段位置不一样，原始载荷必须留下来才能适配
    log(`卡片动作原始载荷：${clip(JSON.stringify(event?.action ?? {}), 500)}`)
    const value = event?.action?.value ?? {}
    const operator = event?.operator?.open_id ?? event?.operator?.user_id ?? ''

    // 通知卡片上的「重试 / 继续 / 历史对话 / 新开会话」——不依赖交互审批，接收开着就能用
    if (value.kind === 'session') {
      const allowedUsers = approvalUsers()
      // 名单为空时**拒绝**而不是放行：这些按钮能让本机跑指令，不能谁点都算
      if (allowedUsers.length === 0 || !mayDecide(operator, allowedUsers)) {
        log(`会话按钮：${operator || '未知'} 无权限（${value.action ?? '?'}，白名单 ${allowedUsers.length} 人）`)
        return { toast: { type: 'error', content: allowedUsers.length === 0 ? '还没配置「允许操作的人」，先在配置页填上你的 open_id' : '你没有权限操作这个会话' } }
      }
      // 同一条通知的同一个按钮只认一次（否则「重试」点两次会真跑两次）
      if (!claimCardAction(value)) {
        log(`卡片按钮：${operator || '未知'} 重复点击 ${value.action ?? '?'}（已忽略）`)
        return { toast: { type: 'info', content: '这条通知的这个按钮已经点过了，等下一轮的新通知再点' } }
      }
      return runSessionAction(value, operator, event)
    }

    // 「新开会话」表单提交（字段名 title: / group: / dir:）——同样不依赖交互审批
    if (isNewSessionFormSubmit(event)) {
      const allowedUsers = approvalUsers()
      if (allowedUsers.length === 0 || !mayDecide(operator, allowedUsers)) {
        return { toast: { type: 'error', content: allowedUsers.length === 0 ? '还没配置「允许操作的人」，先在配置页填上你的 open_id' : '你没有权限新建会话' } }
      }
      return submitNewSessionForm(event, operator)
    }

    // 下面都是审批 / 问答卡片，需要交互服务
    if (approvalHub === undefined) {
      return { toast: { type: 'error', content: '插件未启用交互问答' } }
    }

    // 问题卡片：一个选项一个按钮
    if (value.kind === 'question') {
      const verdict = questionHub?.resolveById(String(value.id ?? ''), value.selected, {
        byUserId: operator,
        allowedUserIds: approvalUsers(),
      })
      if (verdict === undefined || verdict.ok !== true) {
        const reason = verdict?.reason === 'not-allowed' ? '你没有权限回答这个问题' : '这个问题已回答或已超时'
        log(`问答：${operator || '未知'} 的点击被忽略（${verdict?.reason ?? 'no-hub'}）`)
        return { toast: { type: 'error', content: reason } }
      }
      const answer = verdict.answers[0]
      log(`问答：${operator || '未知'} 选了「${(answer.selected ?? []).join('、')}」`)
      return {
        toast: { type: 'success', content: '已回答，DSH 继续' },
        card: {
          type: 'raw',
          data: questionResultCard({ pending: { question: verdict.question }, answer, byUserId: operator }),
        },
      }
    }

    // 问题卡片：多选下拉 + 提交
    if (value.kind === 'question-submit') {
      // 飞书表单提交时选中项在 action.form_value 里；不同版本字段名可能不同，都认
      const form = event?.action?.form_value ?? event?.action?.formValue ?? {}
      const raw = form.choice ?? form.choices ?? value.choice ?? value.choices
      const list = Array.isArray(raw) ? raw : (typeof raw === 'string' && raw !== '' ? [raw] : [])
      log(`问答（表单）：${operator || '未知'} 提交 ${JSON.stringify(list)}（form=${clip(JSON.stringify(form), 120)}）`)
      if (list.length === 0) return { toast: { type: 'error', content: '先选一个再提交' } }
      const verdict = questionHub?.resolveById(String(value.id ?? ''), list, {
        byUserId: operator,
        allowedUserIds: approvalUsers(),
      })
      if (verdict === undefined || verdict.ok !== true) {
        const reason = verdict?.reason === 'not-allowed' ? '你没有权限回答这个问题' : '这个问题已回答或已超时'
        log(`问答（表单）：${operator || '未知'} 的提交被忽略（${verdict?.reason ?? 'no-hub'}）`)
        return { toast: { type: 'error', content: reason } }
      }
      const answer = verdict.answers[0]
      log(`问答（表单）：${operator || '未知'} 选了「${(answer.selected ?? []).join('、')}」`)
      return {
        toast: { type: 'success', content: '已回答，DSH 继续' },
        card: {
          type: 'raw',
          data: questionResultCard({ pending: { question: verdict.question }, answer, byUserId: operator }),
        },
      }
    }

    // 表单提交：飞书**不会**回传按钮的 value，只给 `name` 和 `form_value`。
    // 所以问题 id 藏在字段名里（`choice:<id>` / `submit:<id>`），从这里还原。
    if (value.kind === undefined) {
      const action = event?.action ?? {}
      const formValues = action.form_value ?? action.formValue ?? {}
      const idFromName = (text) => {
        const raw = String(text ?? '')
        const index = raw.lastIndexOf(':')
        return index >= 0 ? raw.slice(index + 1) : ''
      }
      const keyWithId = Object.keys(formValues).find((key) => key.startsWith('choice:') || key.startsWith('choice'))
      const raw = formValues.choice
        ?? Object.entries(formValues).find(([key]) => key.startsWith('choice'))?.[1]
        ?? value.choice
        ?? value.choices
      const picked = Array.isArray(raw) ? raw : (typeof raw === 'string' && raw !== '' ? [raw] : [])
      const idFromKey = keyWithId !== undefined ? idFromName(keyWithId) : ''
      const id = idFromName(action.name) || idFromKey || value.id || ''
      const pending = questionHub?.list?.() ?? []
      // 实在认不出 id 时，只有一个待答问题就当成它的提交
      const targetId = id !== '' ? id : (pending.length === 1 ? pending[0].id : '')
      if (picked.length > 0 && targetId !== '') {
        const verdict = questionHub.resolveById(targetId, picked, {
          byUserId: operator,
          allowedUserIds: approvalUsers(),
        })
        if (verdict !== undefined && verdict.ok === true) {
          const answer = verdict.answers[0]
          log(`问答（表单）：${operator || '未知'} 选了「${(answer.selected ?? []).join('、')}」`)
          return {
            toast: { type: 'success', content: '已回答，DSH 继续' },
            card: { type: 'raw', data: questionResultCard({ pending: { question: verdict.question }, answer, byUserId: operator }) },
          }
        }
        log(`问答（表单）：提交未生效（${verdict?.reason ?? 'unknown'}，id=${targetId}）`)
      }
    }

    if (value.kind !== 'approval') {
      return { toast: { type: 'info', content: '未知操作' } }
    }
    const verdict = approvalHub.resolveById(String(value.id ?? ''), value.outcome, {
      byUserId: operator,
      allowedUserIds: approvalUsers(),
    })
    if (verdict.ok !== true) {
      const reason = verdict.reason === 'not-allowed' ? '你没有权限操作这条审批' : '这条审批已处理或已超时'
      log(`审批：${operator || '未知'} 的点击被忽略（${verdict.reason}）`)
      return { toast: { type: 'error', content: reason } }
    }
    log(`审批：${operator || '未知'} 点了 ${value.outcome}（${verdict.toolName || '工具'}）`)
    return {
      toast: { type: 'success', content: value.outcome === 'allowed-once' ? '已允许，DSH 继续执行' : '已拒绝' },
      card: {
        type: 'raw',
        data: approvalResultCard({
          pending: { toolName: verdict.toolName, project: verdict.project },
          outcome: value.outcome,
          byUserId: operator,
        }),
      },
    }
  }

  /**
   * 瀑布监听器的参数形状不可靠：cordis 的 `waterfall()` 会把可选 `this` 一起传下来，
   * 所以监听器可能收到 `(request, next)`，也可能收到 `(scopedThis, request, next)`。
   * 早期版本按 `(request, next)` 取，结果 `next` 拿到的是 request 对象，一调用就抛错
   * 被宿主吞掉——表现为「卡片从不出现，GUI 接管」。
   *
   * @param args - 监听器收到的原始参数。
   * @param isRequest - 判断「像不像这个事件的请求对象」。
   * @param fallbackValue - 找不到 next 时的兜底返回值。
   * @returns `{ request, next, types }`
   */
  function pickWaterfallArgs(args, isRequest, fallbackValue) {
    const fallback = async () => fallbackValue
    const looksLike = (item) => {
      if (item === null || typeof item !== 'object') return false
      if (item.agent === undefined) return false
      try {
        return isRequest(item)
      } catch {
        return false
      }
    }
    let request
    try {
      request = args.find(looksLike)
        ?? args.find((item) => item !== null && typeof item === 'object' && item.agent !== undefined)
    } catch {
      request = undefined
    }
    let next = fallback
    try {
      next = args.find((item) => typeof item === 'function') ?? fallback
    } catch {
      next = fallback
    }
    return { request, next, types: args.map((item) => (item === null ? 'null' : typeof item)).join(', ') }
  }

  if (approvalHub !== undefined) {
    ctx.on('approval/request', (...args) => {
      const { request, next, types } = pickWaterfallArgs(
        args,
        (item) => item.id !== undefined || item.toolName !== undefined || item.callId !== undefined,
        'unavailable',
      )
      log(`审批：收到 approval/request（参数 ${types}，request=${request === undefined ? '未识别' : 'ok'}）`)
      // 认不出请求就立刻交还——拿个空对象去跑只会白等一次超时
      if (request === undefined) return next()
      return Promise.resolve()
        .then(() => handleApprovalRequest(request ?? {}, next))
        .catch((error) => {
          log(`审批：处理异常，交还 GUI（${error?.message ?? error}）`)
          return next()
        })
    })
    ctx.effect(() => () => approvalHub.cancelAll(), 'feishu-notify: release approvals')
    log(`交互审批：已接管 approval/request（${Math.round(config.interactive.timeoutMs / 1000)}s 超时，点按钮或回复「允许/拒绝」）`)
  }

  if (questionHub !== undefined) {
    ctx.on('user-questions/request', (...args) => {
      const { request, next, types } = pickWaterfallArgs(
        args,
        (item) => Array.isArray(item.questions) || item.question !== undefined,
        { answers: [] },
      )
      log(`问答：收到 user-questions/request（参数 ${types}，request=${request === undefined ? '未识别' : 'ok'}）`)
      if (request === undefined) return next()
      return Promise.resolve()
        .then(() => handleQuestionRequest(request ?? {}, next))
        .catch((error) => {
          log(`问答：处理异常，交还 GUI（${error?.message ?? error}）`)
          return next()
        })
    })
    ctx.effect(() => () => questionHub.cancelAll(), 'feishu-notify: release questions')
    log(`交互问答：已接管 user-questions/request（${Math.round(config.interactive.timeoutMs / 1000)}s 超时，点选项或回复编号）`)
  }
  //#endregion

  /** 用已配置的 webhook 渠道回一句（可选，失败不影响主流程）。 */
  /**
   * 给用户回一句「收到了」。
   *
   * 之前的实现只在 **webhook 模式**下发回执（`webhooks.length === 0` 直接 return），
   * 于是用应用机器人的场景（绝大多数人）**一条回执都没有**——用户以为消息没被收到。
   * 现在应用机器人走 `sendRaw` 发文本，webhook 模式保持原样。
   * @param text - 回执正文。
   * @param chatId - 发到哪个会话；省略则用第一个推送目标。
   */
  async function acknowledge(text, chatId) {
    const channel = config.channels.feishu
    if (channel?.enabled !== true) return
    const target = typeof chatId === 'string' && chatId !== ''
      ? chatId
      : (Array.isArray(channel.receiveChatIds) && channel.receiveChatIds.length > 0 ? channel.receiveChatIds[0] : '')
    try {
      if (channel.useAppBot === true && channel.appId !== '' && channel.appSecret !== '') {
        const results = await feishuChannel.sendRaw(
          channel,
          { msg_type: 'text', content: { text } },
          { chatIds: target === '' ? channel.receiveChatIds : [target], timeoutMs: config.timeoutMs },
        )
        if (results.some((item) => item.ok)) {
          log(`回执已发（${target || '默认目标'}）：${clip(text, 40)}`)
        } else {
          log(`回执发送失败: ${results.map((item) => item.error).filter(Boolean).join('; ')}`)
        }
        return
      }
      if (!Array.isArray(channel.webhooks) || channel.webhooks.length === 0) return
      const summary = { title: '📥 DSH 收到指令', head: [text], body: '', footer: '', color: 'blue', plain: text }
      await feishuChannel.deliver(channel, summary, { style: 'text', timeoutMs: config.timeoutMs })
    } catch (error) {
      log(`回执发送失败: ${error?.message ?? error}`)
    }
  }

  /**
   * 列出可用作目标的可写会话（供配置页下拉选择）。
   * @returns `[{ id, status }]`
   */
  /**
   * 列出可选的会话：**当前在跑的**（带运行状态）+ **磁盘上的历史会话**。
   * 只用 `agents.roots()` 只能看到正在运行的，历史对话在会话索引里。
   * @returns `[{ id, status, label, live, cwd, updatedAt }]`
   */
  function listSessions() {
    const live = new Map()
    try {
      const agents = ctx.get('agents')
      const roots = agents !== undefined && typeof agents.roots === 'function' ? agents.roots() : []
      for (const agent of roots) {
        live.set(agent.id, {
          id: agent.id,
          status: typeof agent.status === 'string' ? agent.status : '',
          label: sessionLabel(agent),
          live: true,
          cwd: '',
          updatedAt: 0,
        })
      }
    } catch {
      // agents 不可用时只靠历史
    }

    const history = (() => {
      const dir = sessionIndexDir()
      const projectDir = projectRoot()
      // 已归档的一律不列（用户明确要求）
      const excludeIds = workspaceInfo().archived
      // 先按当前项目过滤；一个都筛不出来时退回全量，别让下拉空着
      const scoped = projectDir === '' ? [] : listSessionIndex({ dir, cwd: projectDir, limit: 50, excludeIds })
      const raw = scoped.length > 0 ? scoped : listSessionIndex({ dir, limit: 50, excludeIds })
      // 再按「工作区登记表」过滤：索引目录里还躺着已删工作区/临时目录的孤儿会话
      const known = knownSessionIds()
      const filtered = known.trusted ? raw.filter((item) => known.ids.has(normalizeSessionId(item.id))) : raw
      // 空会话（一个字都没聊）GUI 也不显示，别让下拉里多一条
      return filtered.filter((item) => String(item.title ?? '').trim() !== '')
    })()
    const out = []
    const seen = new Set()
    for (const item of history) {
      const running = live.get(item.id)
      out.push({
        id: item.id,
        status: running?.status ?? '',
        // 标题优先用历史里的（更稳定），运行中的话 status 会显示出来
        label: (running?.label !== undefined && running.label !== '' ? running.label : item.title) || '',
        live: running !== undefined,
        cwd: item.cwd,
        updatedAt: item.updatedAt,
      })
      seen.add(item.id)
    }
    // 正在跑但索引里还没有的（刚开的会话）
    for (const [id, item] of live) {
      if (seen.has(id)) continue
      out.push(item)
    }
    return out
  }

  /** 会话索引目录（`<DSH_HOME>/storages/session_projcache/sessions`）。 */
  function sessionIndexDir() {
    try {
      return path.join(resolveHome(), 'storages', 'session_projcache', 'sessions')
    } catch {
      return ''
    }
  }

  /** 当前项目目录（用来把会话列表限定在这个项目里）。 */
  function projectRoot() {
    try {
      const value = ctx.get('fs')?.processPath?.()
      if (typeof value === 'string' && value !== '') return value
    } catch {
      // 忽略
    }
    return typeof process.cwd === 'function' ? process.cwd() : ''
  }

  /**
   * 给会话取一个**中文可读**的名字：
   * 1. 宿主的标题投影（`sessionProjections` 的 `title` 单元，就是 GUI 里那个会话标题）；
   * 2. 拿不到就用我们见过的第一句用户消息（比 id 有意义得多）；
   * 3. 都没有返回空串，页面显示「未命名会话」。
   * @param agent - 宿主给的会话对象。
   * @returns 标题或空串。
   */
  function sessionLabel(agent) {
    const id = agent?.id ?? ''
    try {
      const projections = ctx.get('sessionProjections')
      const session = agent?.session ?? agent
      const snapshot = projections?.snapshot?.(session, ['title'])
      const value = snapshot?.values?.title
      const raw = typeof value === 'string' ? value : value?.title
      if (typeof raw === 'string' && raw.trim() !== '') return clip(raw.trim(), 40)
    } catch {
      // 投影不可用就当没有标题
    }
    const state = states.get(id)
    if (typeof state?.lastUser === 'string' && state.lastUser.trim() !== '') return clip(state.lastUser.trim(), 30)
    // 飞书里「新建」时给的名字：模型还没生成标题前先顶用
    if (createdTitles.has(id)) return clip(createdTitles.get(id), 40)
    return ''
  }

  /**
   * 解析指令该交给哪个会话：配置了 sessionId 就用它，否则用最近的根会话。
   * @returns agent 或 undefined。
   */
  function resolveTargetAgent() {
    const agents = ctx.get('agents')
    if (agents === undefined) return undefined
    // ① 粘性：上次显式指定的会话（@标题 / 编号 / 新建）还活着，就用它
    if (config.inbound.stickyTarget !== false && lastRoutedSessionId !== '') {
      const sticky = typeof agents.get === 'function' ? agents.get(lastRoutedSessionId) : undefined
      if (sticky !== undefined && sticky !== null) return sticky
    }
    // ② 配置页固定
    if (config.inbound.sessionId !== '') return agents.get(config.inbound.sessionId)
    // ③ 最近的根会话（原行为）
    const roots = typeof agents.roots === 'function' ? agents.roots() : []
    return roots[roots.length - 1]
  }

  /**
   * 把指令塞进目标会话。
   *
   * 消息体自己构造，**不 import `@deepseek-ai/dsh-llm`**：插件常被装在 profile 之外
   * （`file://` 路径），从插件目录解析不到 DSH 的包，动态 import 会报
   * `Cannot find package '@deepseek-ai/dsh-llm'`。官方 `createUserMessage()` 的实现就是
   * `deepFreeze({ ...input, role: 'user', id: uuid })`，所以这里生成同构对象即可。
   */
  async function enqueue(text, meta, agentOverride) {
    if (ctx.get('agents') === undefined) throw new Error('agents 服务不可用')
    let agent = agentOverride ?? resolveTargetAgent()
    /** 从会话索引里救回来的那个会话的标题（`sessionLabel()` 可能给不出来）。 */
    let revivedLabel = ''
    if (agent === undefined && agentOverride === undefined && config.inbound.sessionId === '') {
      // 宿主只为「正在跑」的会话建 agent：DSH 重启后窗口里没打开任何会话时 `roots()` 是空的，
      // 早先这种情况直接报「没有可用的根会话」，用户得在飞书里再发一次才成功。
      // 这里退一步：从会话索引里挑最近的那个，走 `@标题` 同一条唤醒路径。
      const revived = await reviveMostRecentSession()
      if (revived.agent !== undefined) {
        agent = revived.agent
        revivedLabel = revived.label
        log(`兜底：当前没有运行中的会话，已自动接手最近的会话 ${revived.id}${revivedLabel === '' ? '' : `（${revivedLabel}）`}`)
      } else {
        const detail = revived.error !== '' ? `（${revived.error}）` : ''
        throw new Error(`没有可用的根会话：宿主里没有运行中的会话，磁盘上也没有能唤醒的历史会话${detail}；可以先用「新建」建一个，或在 DSH 里打开一个会话`)
      }
    }
    if (agent === undefined) {
      throw new Error(config.inbound.sessionId === '' ? '没有可用的根会话，请配置 inbound.sessionId' : `找不到会话 ${config.inbound.sessionId}`)
    }
    const message = {
      id: crypto.randomUUID(),
      role: 'user',
      content: [{ type: 'text', text }],
      source: { kind: 'user' },
    }
    agent.followup(message)
    lastRoutedSessionId = agent.id
    lastRoutedAt = Date.now()
    log(`${meta.via ?? 'inbound'}：已提交指令到会话 ${agent.id}（来自 ${meta.chatId}/${meta.userId}）`)
    return { id: agent.id, label: sessionLabel(agent) || revivedLabel }
  }

  /** 机器人自己的身份（群里判断有没有 @ 我），取一次就缓存。 */
  let botIdentityCache
  async function botIdentity() {
    if (botIdentityCache !== undefined) return botIdentityCache
    botIdentityCache = { openId: '', name: '' }
    try {
      const channel = config.channels.feishu
      if (channel?.appId !== '' && channel?.appSecret !== '') {
        botIdentityCache = await feishuChannel.fetchBotInfo({
          appId: channel.appId,
          appSecret: channel.appSecret,
          timeoutMs: config.timeoutMs,
        })
        log(`机器人身份：${botIdentityCache.name || '(无名)'} ${botIdentityCache.openId || '(无 open_id)'}`)
      }
    } catch (error) {
      log(`取机器人身份失败（群里 @ 判断会退化成「有 @ 就算」）：${error?.message ?? error}`)
    }
    return botIdentityCache
  }

  /** 当前正在运行的会话（多任务路由用）。 */
  function liveSessions() {
    try {
      const agents = ctx.get('agents')
      const roots = agents !== undefined && typeof agents.roots === 'function' ? agents.roots() : []
      return roots.map((agent) => ({
        id: agent.id,
        label: sessionLabel(agent),
        status: typeof agent.status === 'string' ? agent.status : '',
      }))
    } catch {
      return []
    }
  }

  /**
   * GUI 里**真实存在**的会话 id：各工作区登记的 `sessionIds`（去掉归档的）+ 运行中的。
   *
   * 为什么不直接扫索引目录：`session_projcache/sessions` 里还有已删工作区、临时目录
   * 留下的孤儿文件（实测 15 个文件里只有 3 个在侧栏里看得到），直接列会把它们带出来。
   * @returns `{ ids, trusted }`；`trusted` = 是否拿到了工作区登记表（拿不到时调用方放宽）。
   */
  function knownSessionIds() {
    // 注意：`workspaceInfo().archived` 是 **Set**（已归一化过的 id）
    const archivedRaw = workspaceInfo().archived
    const archived = archivedRaw instanceof Set ? archivedRaw : new Set(archivedRaw ?? [])
    const ids = new Set()
    let trusted = false
    try {
      const registry = ctx.get('workspaceRegistry')
      if (registry !== undefined && typeof registry.list === 'function') {
        for (const workspace of registry.list() ?? []) {
          for (const id of workspace?.sessionIds ?? []) {
            const key = normalizeSessionId(id)
            if (archived.has(key)) continue
            ids.add(key)
            trusted = true
          }
        }
      }
    } catch {
      // 拿不到就退化成"不信任"，调用方按老逻辑列
    }
    for (const item of liveSessions()) {
      const key = normalizeSessionId(item.id)
      if (!archived.has(key)) ids.add(key)
    }
    return { ids, trusted }
  }

  /**
   * 「列表」用的候选会话：**运行中的在前**，再补上本项目最近的会话。
   * 只用 roots() 只有 1 条，因为宿主只为「正在跑」的会话建 agent；
   * 界面里开着的其它会话在索引里，得从磁盘补出来。
   * @returns `[{ id, label, status, live }]`，最多 12 条。
   */
  function rosterSessions() {
    const { workspaces, archived } = workspaceInfo()
    const workspaceOf = new Map()
    for (const workspace of workspaces) {
      for (const id of workspace.sessionIds) workspaceOf.set(normalizeSessionId(id), workspace.title || workspace.path)
    }

    const live = liveSessions()
    const seen = new Set()
    const out = []
    for (const item of live) {
      seen.add(normalizeSessionId(item.id))
      out.push({ ...item, live: true, hint: workspaceOf.get(normalizeSessionId(item.id)) ?? '' })
    }

    let index = []
    try {
      index = listSessionIndex({ dir: sessionIndexDir(), limit: 200, excludeIds: archived })
    } catch {
      index = []
    }
    const known = knownSessionIds()
    for (const item of index) {
      const key = normalizeSessionId(item.id)
      if (seen.has(key)) continue
      // 只保留 GUI 里真实存在的会话（登记在工作区里的），
      // 否则会把已删工作区 / 临时目录留下的孤儿会话也列出来
      if (known.trusted && !known.ids.has(key)) continue
      // 空会话（标题和首句都没有，一个字都没聊）GUI 也不显示，别列出来占位
      if (String(item.title ?? '').trim() === '') continue
      seen.add(key)
      out.push({ id: item.id, label: item.title, status: '', live: false, hint: workspaceOf.get(key) ?? '' })
    }
    return out.slice(0, 12)
  }

  /** 归档清单 + 工作区分组（都来自 `workspace.json`）。 */
  function workspaceInfo() {
    const file = path.join(resolveHome(), 'storages', 'workspace.json')
    return { workspaces: readWorkspaces(file), archived: readArchivedIds(file) }
  }

  /**
   * 按名字找作区：先比标题，再比目录名，最后比完整路径（都不区分大小写）。
   * @param name - 用户写的分组名。
   * @returns 工作区对象或 undefined。
   */
  function findWorkspace(name) {
    const wanted = String(name ?? '').trim().toLowerCase()
    if (wanted === '') return undefined
    const list = workspaceInfo().workspaces
    return list.find((item) => (item.title ?? '').toLowerCase() === wanted)
      ?? list.find((item) => path.basename(item.path ?? '').toLowerCase() === wanted)
      ?? list.find((item) => (item.path ?? '').toLowerCase() === wanted)
  }

  /**
   * 把指令交给指定会话：运行中直接 followup；休眠的用 `agents.resume()` 唤醒。
   *
   * 宿主签名是 `resume({ resumeSessionId })` → `AgentHandle`（真正的 agent 用
   * `agents.get(id)` 取），handle 要留着，不然会被回收。
   * @param id - 会话 id。
   * @returns `{ agent }` 或 `{ error }`。
   */
  async function resolveAgentFor(id) {
    const agents = ctx.get('agents')
    if (agents === undefined) return { error: 'agents 服务不可用' }
    try {
      const direct = typeof agents.get === 'function' ? agents.get(id) : undefined
      if (direct !== undefined && direct !== null) return { agent: direct }
    } catch {
      // 继续试唤醒
    }
    if (typeof agents.resume !== 'function') return { error: '宿主没有 resume 能力' }
    // 唤醒必须带上模型，否则 prompt 里的 `{{model}}` 没有值，整轮直接失败
    const model = sessionModelFor(id)
    if (model === undefined) {
      return { error: '这个会话没有记录模型（modelSelection 为空），唤醒会因为没有 {{model}} 而失败；先在 DSH 里打开它一次' }
    }
    try {
      const handle = await agents.resume({
        resumeSessionId: id,
        agentOptions: { provider: model.provider, model: model.model, ...(model.reasoningEffort === undefined ? {} : { reasoningEffort: model.reasoningEffort }) },
      })
      if (handle !== undefined && handle !== null) revivedHandles.set(id, handle)
      const agent = typeof agents.get === 'function' ? agents.get(id) : undefined
      const resolved = agent ?? handle?.agent ?? handle?.value
      if (resolved !== undefined && resolved !== null && typeof resolved.followup === 'function') {
        log(`路由：已唤醒休眠会话 ${id}（${model.provider}/${model.model}）`)
        return { agent: resolved }
      }
      return { error: `resume 成功但拿不到可用 agent（handle 字段：${Object.keys(handle ?? {}).join(',') || '空'}）` }
    } catch (error) {
      const message = String(error?.message ?? error)
      noteFailure('唤醒会话', message)
      return { error: message }
    }
  }

  /**
   * 兜底：宿主没为任何会话建 agent 时，从会话索引里挑最近的可唤醒会话。
   *
   * 典型场景是 DSH 刚重启、窗口里还没打开任何会话：`agents.roots()` 是空的，
   * 但磁盘上明明有历史会话。排序与「列表」一致：优先当前项目的会话，
   * 一个都筛不出来再退回全量；每个候选都试一次唤醒，失败了换下一个
   * （没有 `modelSelection` 的老会话唤不醒，不该堵住后面更近的那些）。
   * @returns `{ id, label, agent }` 或 `{ id: '', label: '', agent: undefined, error }`。
   */
  async function reviveMostRecentSession() {
    const { archived } = workspaceInfo()
    const dir = sessionIndexDir()
    const projectDir = projectRoot()
    const scoped = projectDir === '' ? [] : listSessionIndex({ dir, cwd: projectDir, limit: 5, excludeIds: archived })
    const candidates = scoped.length > 0 ? scoped : listSessionIndex({ dir, limit: 5, excludeIds: archived })
    let lastError = ''
    for (const item of candidates) {
      const resolved = await resolveAgentFor(item.id)
      if (resolved.agent !== undefined) return { id: item.id, label: item.title, agent: resolved.agent }
      lastError = resolved.error ?? ''
    }
    return { id: '', label: '', agent: undefined, error: lastError }
  }

  /**
   * 取某个会话上次用的模型；自己没记录就用当前运行中会话的（同部署同配置）。
   * @param id - 会话 id。
   * @returns `{ provider, model, reasoningEffort? }` 或 undefined。
   */
  function sessionModelFor(id) {
    const dir = sessionIndexDir()
    const own = readSessionModel({ dir, id })
    if (own !== undefined) return own
    for (const item of liveSessions()) {
      const fallback = readSessionModel({ dir, id: item.id })
      if (fallback !== undefined) return fallback
    }
    return undefined
  }

  /** 给某个飞书会话回一条纯文本（多任务路由的回执）。 */
  async function replyToChat(chatId, text) {
    const channel = config.channels.feishu
    if (channel?.enabled !== true || channel.appId === '' || channel.appSecret === '') return
    try {
      await feishuChannel.sendRaw(channel, { msg_type: 'text', content: { text } }, { chatIds: [chatId], timeoutMs: config.timeoutMs })
    } catch (error) {
      log(`回执发送失败: ${error?.message ?? error}`)
    }
  }

  /** 附件保存目录（`~/.dsh/dsh-feishu-notify.inbox`），不往项目目录里丢东西。 */
  function inboxDir() {
    return path.join(resolveHome(), 'dsh-feishu-notify.inbox')
  }

  /**
   * 按 `Content-Type` 猜扩展名。
   * 飞书会把图片重新编码成 JPEG 再给你，所以**不能**想当然按 png 存——
   * 扩展名和真实格式对不上时，很多工具（包括本项目的 read_image）会直接拒读。
   */
  function extensionFor(contentType, kind) {
    const type = typeof contentType === 'string' ? contentType.toLowerCase() : ''
    const map = [
      ['image/jpeg', 'jpg'],
      ['image/jpg', 'jpg'],
      ['image/png', 'png'],
      ['image/webp', 'webp'],
      ['image/gif', 'gif'],
      ['image/bmp', 'bmp'],
      ['application/pdf', 'pdf'],
      ['application/zip', 'zip'],
      ['text/plain', 'txt'],
      ['text/csv', 'csv'],
      ['application/json', 'json'],
    ]
    for (const [prefix, ext] of map) {
      if (type.includes(prefix)) return ext
    }
    return kind === 'image' ? 'jpg' : 'bin'
  }

  /** 把飞书的文件名收拾干净：去掉路径分隔符，限长。 */
  function safeFileName(rawName, kind, messageId, contentType) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const base = typeof rawName === 'string' && rawName.trim() !== '' ? rawName.trim() : ''
    const cleaned = base.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(-60)
    if (cleaned !== '' && cleaned.includes('.')) return `${stamp}-${cleaned}`
    const ext = extensionFor(contentType, kind)
    return `${stamp}-${messageId || crypto.randomUUID()}.${ext}`
  }

  /**
   * 下载一条附件消息并落盘，返回给会话看的提示文本。
   * @param message - `extractMessage()` 的产物。
   * @param via - 来源标记，只用于日志。
   * @returns `{ ok, path, prompt, kindLabel }` 或 `{ ok: false, error }`。
   */
  async function saveAttachment(message, via) {
    const channel = config.channels.feishu
    if (channel?.enabled !== true || channel.appId === '' || channel.appSecret === '') {
      return { ok: false, error: '飞书通道未启用或缺少 App ID / App Secret' }
    }
    const kind = message.msgType === 'image' ? 'image' : 'file'
    const key = kind === 'image' ? message.imageKey || message.fileKey : message.fileKey || message.imageKey
    if (typeof key !== 'string' || key === '') return { ok: false, error: '消息里没有 file_key，无法下载' }

    let buffer
    let contentType = ''
    try {
      const result = await feishuChannel.downloadResource({
        appId: channel.appId,
        appSecret: channel.appSecret,
        messageId: message.messageId,
        key,
        type: kind,
        timeoutMs: Math.max(config.timeoutMs, 30_000),
      })
      buffer = result.buffer
      contentType = result.contentType ?? ''
    } catch (error) {
      const text = String(error?.message ?? error)
      const friendly = text.includes('99991672') || text.includes('99991663')
        ? '应用缺少「获取消息中的资源」权限（im:resource），去开放平台加上并发布版本'
        : text
      noteFailure('附件下载', friendly)
      return { ok: false, error: friendly }
    }
    if (buffer.length > 50 * 1024 * 1024) return { ok: false, error: '文件超过 50 MB，先别往飞书里塞' }

    let filePath
    try {
      const dir = inboxDir()
      fs.mkdirSync(dir, { recursive: true })
      filePath = path.join(dir, safeFileName(message.fileName, kind, message.messageId, contentType))
      fs.writeFileSync(filePath, buffer)
    } catch (error) {
      const text = String(error?.message ?? error)
      noteFailure('附件保存', text)
      return { ok: false, error: `保存失败：${text}` }
    }

    const sizeKb = Math.max(1, Math.round(buffer.length / 1024))
    const kindLabel = kind === 'image' ? '一张图片' : '一个文件'
    const prompt = kind === 'image'
      ? `用户从飞书发来一张图片（${sizeKb} KB），已保存到：${filePath}\n需要的话用工具打开或分析它。`
      : `用户从飞书发来一个文件${message.fileName ? `（${message.fileName}，${sizeKb} KB）` : `（${sizeKb} KB）`}，已保存到：${filePath}\n需要的话用工具读取它。`
    log(`[${via}] 附件已保存：${filePath}（${sizeKb} KB）`)
    return { ok: true, path: filePath, prompt, kindLabel }
  }

  /**
   * 生成一个不会撞车的会话 id（`session-<uuid>`，与 DSH 自己的命名习惯一致）。
   * @returns 会话 id。
   */
  function newSessionId() {
    return `session-${crypto.randomUUID()}`
  }

  /**
   * 新建会话时借一个模型配置。
   *
   * 优先用宿主给活会话的 `agent.options`（最准，不读磁盘），
   * 再退回会话索引里的 `modelSelection.lastUsed`，最后借其它活会话的。
   * @param agent - 借用的活会话。
   * @returns `{ provider, model, reasoningEffort? }` 或 undefined。
   */
  function modelForCreate(agent) {
    const options = agent?.options
    if (typeof options?.provider === 'string' && options.provider !== ''
      && typeof options?.model === 'string' && options.model !== '') {
      return {
        provider: options.provider,
        model: options.model,
        ...(typeof options.reasoningEffort === 'string' ? { reasoningEffort: options.reasoningEffort } : {}),
      }
    }
    const fromIndex = sessionModelFor(agent?.id ?? '')
    if (fromIndex !== undefined) return fromIndex
    for (const item of liveSessions()) {
      if (item.id === agent?.id) continue
      const other = sessionModelFor(item.id)
      if (other !== undefined) return other
    }
    return undefined
  }

  /**
   * 兜底：从会话索引里找最近一个「有模型记录」的会话，给新会话借模型和目录。
   *
   * 触发场景：点的是很旧的一张通知卡片（按钮里没带 sessionId），或者飞书那边
   * 根本给不出参照会话。只有磁盘上一个会话都没有时才返回 undefined。
   * @returns `{ id, model, cwd }` 或 undefined。
   */
  function recentSessionForCreate() {
    const { archived } = workspaceInfo()
    const dir = sessionIndexDir()
    const projectDir = projectRoot()
    const scoped = projectDir === '' ? [] : listSessionIndex({ dir, cwd: projectDir, limit: 5, excludeIds: archived })
    const candidates = scoped.length > 0 ? scoped : listSessionIndex({ dir, limit: 5, excludeIds: archived })
    for (const item of candidates) {
      const model = sessionModelFor(item.id)
      if (model !== undefined) return { id: item.id, model, cwd: item.cwd !== '' ? item.cwd : projectRoot() }
    }
    return undefined
  }

  /**
   * 新建一个会话（`新建 [标题] [指令]`）。
   * 宿主签名：`agents.create({ agentOptions, meta: { cwd } })` → `AgentHandle { agent, dispose }`。
   * handle 必须留着，否则会被回收；模型用「当前运行中会话」的，避免又踩 `{{model}}` 为空。
   * @param options - title / text / message / via / hintSessionId（没有活会话时用它当参照）。
   * @returns 结构化结果。
   */
  async function createSession({ title, text, group, message, via, hintSessionId, workspaceId }) {
    const agents = ctx.get('agents')
    if (agents === undefined || typeof agents.create !== 'function') {
      void replyToChat(message.chatId, '这个宿主版本不支持新建会话（没有 agents.create）。')
      return { ok: false, created: false, reason: 'unsupported' }
    }

    // 指定分组：分组就是工作区，按名字或目录名找它的 path 当 cwd
    let targetCwd = ''
    let targetWorkspaceId = ''
    if (typeof workspaceId === 'string' && workspaceId !== '') {
      // 调用方已经解析好了工作区（例如刚新建的那个），直接用
      const registry = ctx.get('workspaceRegistry')
      const known = workspaceInfo().workspaces.find((item) => item.id === workspaceId)
      const workspace = known ?? (typeof registry?.get === 'function' ? registry.get(workspaceId) : undefined)
      targetCwd = typeof workspace?.path === 'string' ? workspace.path : ''
      targetWorkspaceId = workspaceId
    } else if (typeof group === 'string' && group !== '') {
      const hit = findWorkspace(group)
      if (hit === undefined) {
        const names = workspaceInfo().workspaces.map((item) => `· ${item.title || item.path}`).join('\n')
        void replyToChat(message.chatId, `没找到叫「${group}」的工作区。现有：\n${names || '（一个都没有）'}\n\n用法：\`新建@灵畿 标题 内容\``)
        return { ok: false, created: false, reason: 'no-workspace' }
      }
      targetCwd = hit.path
      targetWorkspaceId = hit.id
    }
    // 借一个「活着的」agent 来取模型配置（liveSessions() 是投影对象，没有 options）。
    // 一个都没有时（DSH 刚重启、窗口里没开会话）退一步用 `hintSessionId`：
    // 卡片按钮从飞书点进来时就带着会话 id，模型和目录都在会话索引里。
    const anchorAgent = (() => {
      try {
        const roots = ctx.get('agents')?.roots?.() ?? []
        return Array.isArray(roots) ? roots[0] : undefined
      } catch {
        return undefined
      }
    })()
    const hint = typeof hintSessionId === 'string' ? hintSessionId : ''
    let model
    let cwd
    if (anchorAgent !== undefined) {
      const anchor = { label: sessionLabel(anchorAgent), id: anchorAgent.id }
      model = modelForCreate(anchorAgent)
      if (model === undefined) {
        void replyToChat(message.chatId, `借不到模型配置（${anchor.label || anchor.id.slice(-6)} 没有 modelSelection），先在 DSH 里给它选个模型。`)
        return { ok: false, created: false, reason: 'no-model' }
      }
      // 目录一定要用**当前会话的项目目录**：用 processPath() 会落进 profile 目录，
      // 新会话就会跑到「未分组」里去。
      cwd = targetCwd !== '' ? targetCwd : sessionCwd(anchorAgent.session, stateFor(anchorAgent.session))
    } else if (hint !== '') {
      model = sessionModelFor(hint)
      if (model === undefined) {
        void replyToChat(message.chatId, `借不到模型配置（${hint.slice(-6)} 没有记录模型），先在 DSH 里给它选个模型。`)
        return { ok: false, created: false, reason: 'no-model' }
      }
      const entry = listSessionIndex({ dir: sessionIndexDir(), limit: 200 })
        .find((item) => normalizeSessionId(item.id) === normalizeSessionId(hint))
      cwd = targetCwd !== '' ? targetCwd : (entry?.cwd !== undefined && entry.cwd !== '' ? entry.cwd : projectRoot())
    } else {
      // 连参照会话都没有（例如点的是很旧的一张卡片）：退到磁盘上最近的会话借模型和目录
      const recent = recentSessionForCreate()
      if (recent === undefined) {
        void replyToChat(message.chatId, '现在没有运行中的会话，磁盘上也还没有历史会话可以参照。先在 DSH 里建一个会话再试。')
        return { ok: false, created: false, reason: 'no-model-anchor' }
      }
      model = recent.model
      cwd = targetCwd !== '' ? targetCwd : recent.cwd
    }

    let handle
    try {
      handle = await agents.create({
        // 必须自己给一个唯一 id：不给的话宿主会生成 `session-1`、`session-2` 这种，
        // 一旦上一次那个还活着，第二次建就直接报 `session "session-1" already exists`。
        sessionId: newSessionId(),
        agentOptions: {
          provider: model.provider,
          model: model.model,
          ...(model.reasoningEffort === undefined ? {} : { reasoningEffort: model.reasoningEffort }),
        },
        meta: { cwd: cwd === '' ? projectRoot() : cwd },
      })
    } catch (error) {
      const detail = String(error?.message ?? error)
      log(`[${via}] 新建会话失败：${detail}`)
      noteFailure('新建会话', detail)
      void replyToChat(message.chatId, `❌ 新建失败：${detail}`)
      return { ok: false, created: false, error: detail }
    }

    const agent = handle?.agent
    if (agent === undefined || agent === null) {
      void replyToChat(message.chatId, '宿主返回了空 handle，新建失败。')
      return { ok: false, created: false, reason: 'empty-handle' }
    }
    revivedHandles.set(agent.id, handle)

    // 挂到分组：DSH 的分组是**显式成员关系**（workspace.json 里的 sessionIds），
    // 光把 cwd 设对不够——不 attach 的话 GUI 里还是显示在「未分组」。
    if (targetWorkspaceId !== '') {
      const attached = await attachToWorkspace(targetWorkspaceId, agent.id)
      if (!attached) log(`[${via}] 会话 ${agent.id} 没能挂到分组 ${targetWorkspaceId}（GUI 里会显示在未分组）`)
    }

    // 新会话立刻成为「当前目标」：否则下一句普通消息还会发到上一个会话，
    // 新会话永远是空的（实测：建完发「哈哈」，进了旧会话）。
    lastRoutedSessionId = agent.id
    lastRoutedAt = Date.now()
    // 没带内容就建：等第一句话来了再拿它当标题
    if (typeof text !== 'string' || text === '') awaitingFirstPrompt.add(agent.id)

    // 记下标题，页面上新会话还没有模型标题时，路由也能按名字找到它
    if (typeof title === 'string' && title !== '') {
      createdTitles.set(agent.id, title)
      sessionRoster.remember([{ id: agent.id, label: title, status: 'running', live: true }, ...rosterSessions()])
      // 真的把标题写进会话（否则模型会按第一句自动起名，你看到的就不是「测试」）
      try {
        const titles = ctx.get('sessionTitle')
        if (titles !== undefined && typeof titles.rename === 'function') {
          await titles.rename(agent.session, title)
          log(`[${via}] 新会话标题已设为「${title}」`)
        } else {
          log(`[${via}] 宿主没有 sessionTitle 服务，标题只在插件内生效`)
        }
      } catch (error) {
        log(`[${via}] 设置标题失败（不影响使用）：${error?.message ?? error}`)
      }
    }

    let sent = false
    if (typeof text === 'string' && text !== '') {
      try {
        await enqueue(text, { chatId: message.chatId, userId: message.userId, via }, agent)
        sent = true
      } catch (error) {
        log(`[${via}] 新会话投递失败：${error?.message ?? error}`)
      }
    }
    log(`[${via}] 新建会话 ${agent.id}${title ? `（${title}）` : ''}${sent ? '，已投递第一条指令' : ''}`)
    void replyToChat(message.chatId, formatCreated({ title, id: agent.id, sent }))
    return { ok: true, created: true, session: agent.id, sent, title }
  }

  /**
   * 执行控制命令（`停止` / `状态`），目标会话由调用方解析好。
   * @param options - control / target / message / via。
   * @returns 结构化结果。
   */
  async function applyControl({ control, target, message, via }) {
    if (control.kind === 'release') {
      const previous = lastRoutedSessionId
      lastRoutedSessionId = ''
      log(`[${via}] 控制：已解除粘性目标（原 ${previous || '无'}）`)
      void replyToChat(message.chatId, previous === ''
        ? '本来就没有固定目标。'
        : '🔓 已解除，之后普通消息回到「配置页选定 / 最近的根会话」。')
      return { ok: true, control: 'release' }
    }
    if (control.kind === 'status') {
      const text = formatStatus(rosterSessions(), {
        currentId: config.inbound.sessionId !== '' ? config.inbound.sessionId : lastRoutedSessionId,
        lastRoutedId: lastRoutedSessionId,
        lastRoutedAt,
      })
      log(`[${via}] 控制：回报状态`)
      void replyToChat(message.chatId, text)
      return { ok: true, control: 'status' }
    }

    if (target === undefined) {
      void replyToChat(message.chatId, '没有可中断的会话，先发「列表」看看。')
      return { ok: true, control: 'stop', stopped: false }
    }
    const name = target.label || target.id.slice(-6)
    const agent = ctx.get('agents')?.get?.(target.id)
    if (agent === undefined || agent === null) {
      void replyToChat(message.chatId, `「${name}」现在没在运行，不需要停止。`)
      return { ok: true, control: 'stop', stopped: false, reason: 'not-running' }
    }
    if (typeof agent.cancel !== 'function') {
      void replyToChat(message.chatId, '这个宿主版本不支持中断（没有 agent.cancel）。')
      return { ok: true, control: 'stop', stopped: false, reason: 'unsupported' }
    }
    try {
      agent.cancel({ kind: 'user' })
      log(`[${via}] 控制：已请求中断「${name}」（${target.id}）`)
      void replyToChat(message.chatId, `⏹ 已请求停止「${name}」`)
      return { ok: true, control: 'stop', stopped: true, session: target.id }
    } catch (error) {
      log(`[${via}] 控制：中断失败 ${error?.message ?? error}`)
      void replyToChat(message.chatId, `❌ 停止失败：${String(error?.message ?? error)}`)
      return { ok: false, control: 'stop', error: String(error?.message ?? error) }
    }
  }

  /**
   * 处理一条入站消息：白名单 → 前缀 → 限流 → dry-run / 执行。
   * webhook 与长连接走同一条逻辑，避免两套行为。
   * @param message - `extractMessage()` 的产物。
   * @param via - 来源标记（webhook / ws），只用于日志。
   * @returns 给调用方的结构化结果。
   */
  async function handleInboundMessage(message, via) {
    // 先记下这个会话：配置页的「群聊 / 单聊」下拉就靠它认出来
    rememberKnownChat(message.chatId, { chatType: message.chatType })
    health.lastInboundAt = Date.now()
    const verdict = authorize({ inbound: config.inbound, chatId: message.chatId, userId: message.userId })
    if (!verdict.ok) {
      log(`[${via}] 拒绝（${verdict.reason}）`)
      return { ok: true, rejected: verdict.reason }
    }

    // 群里默认要 @ 机器人（私聊永远不用）。@ 别人的话不抢答。
    if (message.chatType === 'group' && config.inbound.requireMentionInGroups !== false) {
      const botOpenId = await botIdentity()
      const mentionedMe = (message.mentioned ?? []).some((item) => (
        (botOpenId.openId !== '' && item.openId === botOpenId.openId)
        || (botOpenId.name !== '' && item.name === botOpenId.name)
      ))
      if (!mentionedMe) {
        log(`[${via}] 群聊：没 @ 机器人，忽略（提到 ${(message.mentioned ?? []).length} 个其他人）`)
        return { ok: true, ignored: 'no-mention' }
      }
    }
    // 有待答问题时，任何非空文本都当作回答（认不出编号就当自定义输入）。
    // 问答优先于审批判断：正在等你回答时，你打字本来就是在回答。
    if (questionHub !== undefined && questionHub.size > 0) {
      const answered = questionHub.resolveByText(message.text, {
        byUserId: message.userId,
        allowedUserIds: approvalUsers(),
      })
      if (answered !== undefined) {
        if (answered.ok === true) {
          const answer = answered.answers[0]
          const shown = answer.custom !== undefined ? answer.custom : (answer.selected ?? []).join('、')
          log(`[${via}] 问答：文字回复「${clip(message.text, 30)}」-> ${shown}`)
          void acknowledge(`✅ 已回答：${clip(shown ?? '', 200)}`, message.chatId)
          return { ok: true, question: shown }
        }
        log(`[${via}] 问答：回复未生效（${answered.reason}）`)
        void acknowledge(`⚠️ 没生效：${answered.reason === 'not-allowed' ? '你没有权限回答' : '当前没有待回答的问题'}`, message.chatId)
        return { ok: true, question: 'ignored', reason: answered.reason }
      }
    }

    // 有待决审批时，先看这条消息是不是「允许 / 拒绝」——这一步放在限流之前，
    // 否则审批回复可能被限流挡住，反而更麻烦。
    if (approvalHub !== undefined && approvalHub.size > 0) {
      const decided = approvalHub.resolveByText(message.text, {
        byUserId: message.userId,
        allowedUserIds: approvalUsers(),
      })
      if (decided !== undefined) {
        if (decided.ok === true) {
          log(`[${via}] 审批：文字回复「${clip(message.text, 20)}」-> ${decided.outcome}`)
          void acknowledge(decided.outcome === 'allowed-once' ? '✅ 已允许，DSH 继续执行' : '❌ 已拒绝', message.chatId)
          return { ok: true, approval: decided.outcome }
        }
        log(`[${via}] 审批：回复未生效（${decided.reason}）`)
        void acknowledge(`⚠️ 这条回复没有生效：${decided.reason === 'not-allowed' ? '你没有权限' : decided.reason === 'none' ? '当前没有待批的请求' : '序号不对'}`, message.chatId)
        return { ok: true, approval: 'ignored', reason: decided.reason }
      }
    }

    // 附件（图片 / 文件 / 语音）：下载到本地，再把路径告诉会话
    if (isAttachmentMessage(message)) {
      if (config.inbound.dryRun) {
        log(`[${via}] dry-run，收到附件「${message.msgType}」（未下载）`)
        void acknowledge(`🧪 dry-run 收到附件（${message.msgType}），未下载`, message.chatId)
        return { ok: true, dryRun: true, attachment: message.msgType }
      }
      const saved = await saveAttachment(message, via)
      if (saved.ok !== true) {
        void acknowledge(`❌ 附件没取到：${saved.error}`, message.chatId)
        return { ok: false, error: saved.error }
      }
      try {
        await enqueue(saved.prompt, { chatId: message.chatId, userId: message.userId, via })
        void acknowledge(`📎 已收到${saved.kindLabel}并交给会话`, message.chatId)
        return { ok: true, attachment: message.msgType, path: saved.path }
      } catch (error) {
        log(`[${via}] 附件提交失败 ${error?.message ?? error}`)
        void acknowledge(`❌ 提交失败：${String(error?.message ?? error)}`, message.chatId)
        return { ok: false, error: String(error?.message ?? error) }
      }
    }

    const command = extractCommand(message.text, config.inbound.commandPrefix, { requirePrefix: config.inbound.requirePrefix !== false })
    if (command === '') return { ok: true, ignored: config.inbound.requirePrefix === false ? 'empty' : 'no-prefix' }

    const gate = inboundLimiter.take(message.chatId)
    if (!gate.ok) {
      const seconds = Math.ceil(gate.retryAfterMs / 1000)
      log(`[${via}] 触发限流（${message.chatId}，${seconds}s 后重试）`)
      void acknowledge(`⏳ 太频繁了，${seconds} 秒后再试`, message.chatId)
      return { ok: true, throttled: true }
    }

    if (config.inbound.dryRun) {
      log(`[${via}] dry-run，解析到指令「${clip(command, 80)}」（未执行）`)
      void acknowledge(`🧪 dry-run 已收到：${clip(command, 600)}（未执行）`, message.chatId)
      return { ok: true, dryRun: true, command }
    }

    // 多任务路由：「@标题 内容」按标题投递；「帮助」回用法；「列表」出编号；「2 内容」按编号投递
    const at = parseAtCommand(command, rosterSessions().map((item) => item.label).filter((label) => label !== ''))
    if (at !== undefined) {
      const sessions = rosterSessions()
      let target
      if (at.alias === 'recent') {
        // 「@最近」：优先上次真的投递过的会话，其次最近活跃的那个
        target = sessions.find((item) => item.id === lastRoutedSessionId) ?? sessions[0]
        if (target === undefined) {
          void replyToChat(message.chatId, '还没有可用的会话，先发「列表」看看。')
          return { ok: true, routed: false, reason: 'no-session' }
        }
      } else {
        const hits = matchByLabel(sessions, at.label)
        if (hits.length === 0) {
          log(`[${via}] 路由：@${at.label} 没找到会话`)
          void replyToChat(message.chatId, `没找到叫「${at.label}」的会话。发「列表」看现有的，或用 \`2 内容\` 按编号投递，或 \`@最近 内容\` 交给上次那个。`)
          return { ok: true, routed: false, reason: 'no-title-match' }
        }
        if (hits.length > 1 && at.text !== '') {
          const names = hits.slice(0, 8).map((item) => `· ${item.label || item.id.slice(-6)}`).join('\n')
          log(`[${via}] 路由：@${at.label} 命中 ${hits.length} 个会话`)
          void replyToChat(message.chatId, `「${at.label}」匹配到 ${hits.length} 个会话，写完整一点：\n${names}`)
          return { ok: true, routed: false, reason: 'ambiguous', candidates: hits.length }
        }
        target = hits[0]
      }
      if (at.text === '') {
        void replyToChat(message.chatId, `要发给「${target.label || target.id.slice(-6)}」的话，跟上内容，例如：@${at.alias === 'recent' ? '最近' : at.label} 帮我看下日志`)
        return { ok: true, routed: false, reason: 'empty-body' }
      }
      // `@标题 停止` / `@标题 状态`
      const control = parseControl(at.text)
      if (control !== undefined) return applyControl({ control, target, message, via })
      const resolvedAt = await resolveAgentFor(target.id)
      if (resolvedAt.agent === undefined) {
        log(`[${via}] 路由：@${at.label} 唤醒失败（${resolvedAt.error}）`)
        void replyToChat(message.chatId, `「${target.label || target.id.slice(-6)}」唤醒失败：${resolvedAt.error}`)
        return { ok: true, routed: false, reason: 'not-running', error: resolvedAt.error }
      }
      try {
        await enqueue(at.text, { chatId: message.chatId, userId: message.userId, via }, resolvedAt.agent)
        log(`[${via}] 路由：@${at.label} -> ${target.label || target.id}`)
        void replyToChat(message.chatId, `✅ 已交给「${target.label || target.id.slice(-6)}」：${clip(at.text, 120)}`)
        return { ok: true, routed: true, session: target.id }
      } catch (error) {
        log(`[${via}] 路由提交失败 ${error?.message ?? error}`)
        void replyToChat(message.chatId, `❌ 提交失败：${String(error?.message ?? error)}`)
        return { ok: false, error: String(error?.message ?? error) }
      }
    }

    // 裸控制命令：`停止` / `状态`（不带 @ 时作用于最近一次投递的会话）
    const bareControl = parseControl(command)
    if (bareControl !== undefined && !command.trim().startsWith('@') && !command.trim().startsWith('＠')) {
      const sessions = rosterSessions()
      const target = sessions.find((item) => item.id === lastRoutedSessionId) ?? sessions[0]
      return applyControl({ control: bareControl, target, message, via })
    }

    // 改名：`改名 新标题`（自动起名成英文时用它救回来）
    const renameCommand = parseRename(command)
    if (renameCommand !== undefined) {
      return applyRename({ title: renameCommand.title, message, via })
    }

    // 归组：`分组 日常`（把当前会话挂到那个工作区）
    const groupCommand = parseGroupCommand(command)
    if (groupCommand !== undefined) {
      return applyGroup({ group: groupCommand.group, message, via })
    }

    // 归档 / 恢复：`归档` 收进归档（可恢复），`恢复 91f7` 按 id 后几位捞回来
    const archiveCommand = parseArchive(command)
    if (archiveCommand !== undefined) {
      return applyArchive({ target: archiveCommand.target, message, via })
    }
    const unarchiveCommand = parseUnarchive(command)
    if (unarchiveCommand !== undefined) {
      return applyUnarchive({ target: unarchiveCommand.target, message, via })
    }

    // 新建会话：`新建[@分组] [标题] [指令]`
    const createCommand = parseCreate(command)
    if (createCommand !== undefined) {
      return createSession({ title: createCommand.title, text: createCommand.text, group: createCommand.group, message, via })
    }
    // 长得像「新建」但没解析出来：给用法，别当成普通指令投给别的会话
    if (looksLikeCreate(command)) {
      log(`[${via}] 新建命令解析失败：${clip(command, 60)}`)
      void replyToChat(message.chatId, '这不是有效的「新建」写法。用法：\n· `新建 标题`\n· `新建 标题 内容`\n· `新建@工作区 标题 内容`')
      return { ok: true, created: false, reason: 'bad-create-syntax' }
    }

    const route = parseRoute(command)
    if (route !== undefined && route.kind === 'help') {
      log(`[${via}] 路由：发送用法说明`)
      void replyToChat(message.chatId, formatHelp({ maxPerMinute: config.inbound.maxPerMinute, prefix: config.inbound.requirePrefix ? config.inbound.commandPrefix : '' }))
      return { ok: true, helped: true }
    }
    if (route !== undefined && route.kind === 'list') {
      const sessions = rosterSessions()
      sessionRoster.remember(sessions)
      log(`[${via}] 路由：发出会话清单（${sessions.length} 个，运行中 ${sessions.filter((item) => item.live).length} 个）`)
      void replyToChat(message.chatId, formatSessionList(sessions))
      return { ok: true, listed: sessions.length }
    }
    if (route !== undefined && route.kind === 'route') {
      const target = sessionRoster.pick(route.index)
      if (target === undefined) {
        log(`[${via}] 路由：编号 ${route.index} 没有有效清单`)
        void replyToChat(message.chatId, `编号 ${route.index} 已失效（清单 10 分钟过期）。先发「列表」拿一份新的。`)
        return { ok: true, routed: false, reason: 'stale-roster' }
      }
      const resolved = await resolveAgentFor(target.id)
      if (resolved.agent === undefined) {
        log(`[${via}] 路由：会话 ${target.id} 无法唤醒（${resolved.error}）`)
        void replyToChat(message.chatId, `「${target.label || target.id.slice(-6)}」唤醒失败：${resolved.error}\n可以先用「列表」挑一个正在运行的会话。`)
        return { ok: true, routed: false, reason: 'not-running', error: resolved.error }
      }
      const agent = resolved.agent
      try {
        await enqueue(route.text, { chatId: message.chatId, userId: message.userId, via }, agent)
        log(`[${via}] 路由：第 ${route.index} 个 -> ${target.label || target.id}`)
        void replyToChat(message.chatId, `✅ 已交给「${target.label || target.id.slice(-6)}」：${clip(route.text, 120)}`)
        return { ok: true, routed: true, session: target.id }
      } catch (error) {
        log(`[${via}] 路由提交失败 ${error?.message ?? error}`)
        void replyToChat(message.chatId, `❌ 提交失败：${String(error?.message ?? error)}`)
        return { ok: false, error: String(error?.message ?? error) }
      }
    }

    try {
      const delivered = await enqueue(command, { chatId: message.chatId, userId: message.userId, via })
      const targetName = delivered?.label || (delivered?.id ? delivered.id.slice(-6) : '会话')
      void acknowledge(`✅ 已收到，交给「${targetName}」：${clip(command, 300)}`, message.chatId)
      return { ok: true, accepted: true }
    } catch (error) {
      log(`[${via}] 提交失败 ${error?.message ?? error}`)
      void acknowledge(`❌ 提交失败：${clip(String(error?.message ?? error), 600)}`, message.chatId)
      return { ok: false, error: String(error?.message ?? error) }
    }
  }

  /**
   * 注册飞书事件订阅回调（webhook 模式）。
   *
   * 与配置页不同，这个端点**要接受公网流量**（通过隧道），所以：
   * 未启用时直接 404；启用后必须过验签、白名单、前缀、限流四道闸；默认 `dryRun` 只记录不执行。
   * @param scope - 带 webServer 的上下文。
   */
  function mountCallback(scope) {
    const webServer = scope.get('webServer')
    if (webServer === undefined) return
    const path = `${config.uiPrefix}/callback`

    /** 读请求体（有上限）。 */
    async function readBody(req) {
      const chunks = []
      let size = 0
      for await (const chunk of req) {
        size += chunk.length
        if (size > BODY_LIMIT) throw new Error('请求体过大')
        chunks.push(chunk)
      }
      return Buffer.concat(chunks).toString('utf8')
    }

    try {
    scope.effect(() => webServer.register({
      kind: 'exact',
      path,
      handler: (req, res) => {
        void (async () => {
          // 飞书要求响应体是 JSON，连错误也得以 JSON 返回（否则控制台只报“不是合法的JSON格式”）
          // 交互审批的卡片回调也走这个地址（cardTransport: webhook），所以判断要放宽一点
          const interactiveViaHttp = config.interactive.enabled === true && config.interactive.cardTransport === 'webhook'
          if (config.inbound.enabled !== true && interactiveViaHttp !== true) {
            sendJson(res, 404, { error: 'inbound disabled' })
            return
          }
          if (req.method !== 'POST') {
            sendJson(res, 405, { error: 'method not allowed' })
            return
          }
          try {
            const raw = await readBody(req)
            const channel = config.channels.feishu

            // 0) 先看请求体长什么样：飞书只在「加密策略」真正生效后才加密并加签，
            //    没加密的请求不带 X-Lark-Signature，这时不能因为本地配了 Encrypt Key 就拒绝。
            let parsed
            try {
              parsed = JSON.parse(raw)
            } catch {
              log('回调：请求体不是 JSON，已拒绝')
              sendJson(res, 400, { error: 'invalid json' })
              return
            }
            const encrypted = parsed !== null && typeof parsed === 'object' && typeof parsed.encrypt === 'string'
            const signature = String(req.headers['x-lark-signature'] ?? '')

            // 1) 验签：加密请求必须带签名且必须匹配；明文请求带了签名就校验，没带则放行（靠 token + 白名单）
            if (encrypted || signature !== '') {
              const timestamp = String(req.headers['x-lark-request-timestamp'] ?? '')
              const nonce = String(req.headers['x-lark-request-nonce'] ?? '')
              const candidates = signatureCandidates({ timestamp, nonce, encryptKey: channel.encryptKey, body: raw })
              if (!signatureValid(signature, candidates)) {
                log(`回调：签名不匹配，已拒绝（加密=${encrypted}，收到 ${signature.slice(0, 8) || '空'}…，算出 ${candidates[0].slice(0, 8)}…，ts=${timestamp || '空'}）`)
                sendJson(res, 401, { error: 'invalid signature' })
                return
              }
            } else if (channel.encryptKey !== '') {
              log('回调：本次请求未加密也未签名（飞书侧的加密策略可能还没生效），按明文处理')
            }

            // 2) 解析（含解密）
            const payload = parseCallbackPayload(parsed, channel.encryptKey)
            if (payload === undefined) throw new Error('解析结果为空')

            // 3) token 校验（配置了才校验；challenge 请求里也带 token）
            if (channel.verifyToken !== '' && payload.token !== '' && payload.token !== channel.verifyToken) {
              log('回调：verification token 不匹配，已拒绝')
              sendJson(res, 401, { error: 'invalid token' })
              return
            }

            // 4) URL 校验
            if (payload.kind === 'challenge') {
              log('回调：完成 URL 校验（challenge）')
              sendJson(res, 200, { challenge: payload.challenge })
              return
            }

            // 交互卡片按钮点击（cardTransport: webhook 时飞书会把它 POST 到这里）
            if (payload.eventType === CARD_ACTION_EVENT) {
              // 会话按钮的处理是异步的（要唤醒会话 / 新建会话），这里必须 await
              const response = await handleCardAction(payload.event)
              sendJson(res, 200, response)
              return
            }

            if (payload.eventType !== MESSAGE_EVENT) {
              sendJson(res, 200, { ok: true, ignored: payload.eventType })
              return
            }

            const message = extractMessage(payload.event)
            const result = await handleInboundMessage(message, 'webhook')
            sendJson(res, 200, result)
          } catch (error) {
            log(`回调处理异常: ${error?.message ?? error}`)
            if (/Encrypt Key|密文|JSON/.test(String(error?.message ?? ''))) {
              log('提示：多半是 Encrypt Key 与飞书后台不一致，或请求体不是飞书发的（复制 Encrypt Key 时别带空格）')
            }
            try {
              sendJson(res, 400, { error: String(error?.message ?? error).slice(0, 200) })
            } catch {
              // 响应已结束
            }
          }
        })()
      },
    }), 'feishu-notify: feishu callback route')
    log(`回调端点: ${path}（${config.inbound.enabled ? (config.inbound.dryRun ? 'dry-run' : '已启用执行') : '未启用，返回 404'}）`)
    } catch (error) {
      log(`注册回调端点失败（可能需要重启 DSH）: ${error?.message ?? error}`)
    }
  }
  //#endregion

  //#region 长连接模式（不需要公网地址）
  // 交互审批也要长连接（卡片按钮回调走 WS），所以两个开关任一打开都要连；
// 但 cardTransport 选 webhook 时不用额外连，回调走已有的 HTTP 端点。
  const needWs = (config.inbound.enabled && config.inbound.mode === 'ws')
    || (config.interactive.enabled === true && config.interactive.cardTransport !== 'webhook')
  if (needWs) {
    try {
      const channel = config.channels.feishu
      if (channel.appId === '' || channel.appSecret === '') {
        log('长连接：缺少 App ID / App Secret，已跳过')
      } else {
        wsInbound = startWsInbound({
          appId: channel.appId,
          appSecret: channel.appSecret,
          encryptKey: channel.encryptKey,
          verificationToken: channel.verifyToken,
          onMessage: (event, via) => handleInboundMessage(extractMessage(event), via),
          onCardAction: approvalHub === undefined && config.inbound.enabled !== true ? undefined : (event) => handleCardAction(event),
          log,
        })
        health.wsStartedAt = Date.now()
        // 存活探针：每 3 分钟调一次 bot/v3/info，断了/超时就能在页面上看出来
        liveness = createLiveness({
          probe: () => feishuChannel.fetchBotInfo({ appId: channel.appId, appSecret: channel.appSecret, timeoutMs: config.timeoutMs }),
        })
        liveness.start()
        ctx.effect(() => () => {
          wsInbound?.stop?.()
          liveness?.stop?.()
        }, 'feishu-notify: ws inbound')
      }
    } catch (error) {
      noteFailure('长连接启动', error?.message ?? error)
    }
  }
  //#endregion

  // webServer 可能晚于本插件注册：用 inject 等它就绪；没有 inject（老版本）时退化为一次性判断。
  if (typeof ctx.inject === 'function') {
    ctx.inject(['webServer'], (scope) => {
      mountSettingsPage(scope)
      mountCallback(scope)
    })
  } else if (ctx.get('webServer') !== undefined) {
    mountSettingsPage(ctx)
    mountCallback(ctx)
  } else {
    log('webServer 不可用：仅提供通知功能，没有配置页')
  }
  //#endregion
}

/**
 * 从设置页提交的数据里，剔除由 .env 接管的字段。
 * @param body - 表单提交的原始对象。
 * @param overrides - `{ 'channels.feishu.webhooks': 'DSH_NOTIFY_FEISHU_WEBHOOKS' }`。
 * @returns `{ cleaned, skipped }`
 */
function stripEnvOverridden(body, overrides) {
  const skipped = []
  if (body === null || typeof body !== 'object') return { cleaned: body, skipped }
  const cleaned = { ...body }
  if (cleaned.channels !== null && typeof cleaned.channels === 'object') {
    const channels = { ...cleaned.channels }
    for (const key of Object.keys(overrides)) {
      const match = key.match(/^channels\.([^.]+)\.(.+)$/)
      if (match === null) {
        delete cleaned[key]
        skipped.push(key)
        continue
      }
      const [, channelId, field] = match
      const channel = channels[channelId]
      if (channel === null || typeof channel !== 'object') continue
      if (channel[field] !== undefined) {
        const nextChannel = { ...channel }
        delete nextChannel[field]
        channels[channelId] = nextChannel
        skipped.push(key)
      }
    }
    cleaned.channels = channels
  } else {
    for (const key of Object.keys(overrides)) {
      if (!key.startsWith('channels.') && cleaned[key] !== undefined) {
        delete cleaned[key]
        skipped.push(key)
      }
    }
  }
  return { cleaned, skipped }
}

/** 消息内容 → 纯文本（会话事件里 content 可能是分段数组）。 */
/** 抽纯文本：思考过程默认过滤掉（逻辑在 notify.messageText）。 */
function messagePartText(content, reasoning = false) {
  return messageText(content, { reasoning })
}