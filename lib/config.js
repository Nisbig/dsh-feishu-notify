/**
 * 渠道描述表：每个渠道的 id、展示名、字段与默认值。
 * 配置页、配置归一化和文档都从这里取真源。
 * @module dsh-feishu-notify/config
 */

/** 全部渠道定义（顺序即设置页展示顺序）。 */
export const CHANNEL_DEFS = [
  {
    id: 'feishu',
    label: '飞书 / Lark',
    docs: 'https://open.feishu.cn/document/client-docs/bot-v3/add-custom-bot',
    note: '只想收通知：用「群自定义机器人」的 webhook 就够（2 步、单向、3 分钟，不用建应用）。想在飞书里点「允许/拒绝」、收 @机器人 指令、收发文件：再建「企业自建应用」并填下面的 App ID/Secret（详见 docs/inbound.md）。关键词白名单会校验正文（否则 code=19024），把标题前缀设成该关键词即可。',
    fields: [
      { key: 'webhooks', type: 'list', label: 'Webhook 地址（发消息）', placeholder: 'https://open.feishu.cn/open-apis/bot/v2/hook/xxxx' },
      { key: 'secret', type: 'password', label: '签名密钥', placeholder: '开了「签名校验」才需要' },
      { key: 'appId', type: 'text', label: '自建应用 App ID（收消息）', placeholder: 'cli_xxxx，留空则不接收回调' },
      { key: 'appSecret', type: 'password', label: '自建应用 App Secret', placeholder: '仅当你需要接收回调时填' },
      { key: 'encryptKey', type: 'password', label: 'Encrypt Key', placeholder: '事件订阅的加密密钥' },
      { key: 'verifyToken', type: 'password', label: 'Verification Token', placeholder: '事件订阅的校验 Token' },
      { key: 'useAppBot', type: 'boolean', label: '用应用机器人发消息（统一身份，推荐）', placeholder: '' },
      { key: 'receiveChatIds', type: 'chats', label: '通知发到这些会话（群 / 单聊）', placeholder: 'oc_xxxx（在下面「飞书会话」里选）' },
    ],
  },
  {
    id: 'wecom',
    label: '企业微信',
    docs: 'https://developer.work.weixin.qq.com/document/path/91770',
    note: '只支持「关键词」或「IP 白名单」，没有加签；开了关键词就把标题前缀设成关键词。约 20 条/分钟，插件不做重试。',
    fields: [
      { key: 'webhooks', type: 'list', label: '群机器人地址', placeholder: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=xxxx' },
    ],
  },
  {
    id: 'dingtalk',
    label: '钉钉',
    docs: 'https://open.dingtalk.com/document/robots/custom-robot-access',
    note: '安全设置三选一：加签（填密钥）、自定义关键词（把标题前缀设成关键词）、IP 白名单。关键词不匹配返回 errcode=310000。',
    fields: [
      { key: 'webhooks', type: 'list', label: '机器人地址', placeholder: 'https://oapi.dingtalk.com/robot/send?access_token=xxxx' },
      { key: 'secret', type: 'password', label: '加签密钥', placeholder: '机器人「加签」选项里的 SEC 开头密钥' },
    ],
  },
  {
    id: 'slack',
    label: 'Slack',
    docs: 'https://api.slack.com/messaging/webhooks',
    fields: [
      { key: 'webhooks', type: 'list', label: 'Incoming Webhook 地址', placeholder: 'https://hooks.slack.com/services/xxx/yyy/zzz' },
    ],
  },
  {
    id: 'discord',
    label: 'Discord',
    docs: 'https://support.discord.com/hc/en-us/articles/228383668',
    fields: [
      { key: 'webhooks', type: 'list', label: 'Webhook 地址', placeholder: 'https://discord.com/api/webhooks/xxx/yyy' },
    ],
  },
  {
    id: 'telegram',
    label: 'Telegram',
    docs: 'https://core.telegram.org/bots/api#sendmessage',
    fields: [
      { key: 'botToken', type: 'password', label: 'Bot Token', placeholder: '123456:ABC-DEF...' },
      { key: 'chatIds', type: 'list', label: 'Chat ID', placeholder: '填 @channelname 或数字 chat id' },
    ],
  },
  {
    id: 'email',
    label: '邮件 (SMTP)',
    docs: 'https://datatracker.ietf.org/doc/html/rfc5321',
    note: '密码填邮箱的「授权码」而不是登录密码；465 勾选直连 TLS，587 不要勾（自动 STARTTLS）。',
    fields: [
      { key: 'host', type: 'text', label: 'SMTP 服务器', placeholder: 'smtp.qq.com' },
      { key: 'port', type: 'number', label: '端口', placeholder: '465' },
      { key: 'secure', type: 'boolean', label: '直连 TLS（465）' },
      { key: 'user', type: 'text', label: '账号', placeholder: 'you@qq.com' },
      { key: 'pass', type: 'password', label: '授权码', placeholder: '不是登录密码' },
      { key: 'to', type: 'list', label: '收件人', placeholder: 'you@example.com, team@example.com' },
    ],
  },
  {
    id: 'webhook',
    label: '通用 Webhook',
    docs: '',
    fields: [
      { key: 'webhooks', type: 'list', label: 'POST 地址', placeholder: 'https://your-endpoint/notify' },
      { key: 'secret', type: 'password', label: 'X-Feishu-Notify-Secret 头', placeholder: '可选，会作为请求头发送' },
    ],
  },
]

/** 渠道 id 列表。 */
export const CHANNEL_IDS = CHANNEL_DEFS.map((def) => def.id)

/** 单个渠道的默认值。 */
function channelDefaults(def) {
  const config = { enabled: false }
  for (const field of def.fields) {
    if (field.type === 'list' || field.type === 'chats') config[field.key] = []
    else if (field.type === 'boolean') config[field.key] = field.key === 'secure'
    else if (field.type === 'number') config[field.key] = field.key === 'port' ? 465 : 0
    else config[field.key] = ''
  }
  return config
}

/** 默认配置。 */
export const DEFAULTS = {
  channels: Object.fromEntries(CHANNEL_DEFS.map((def) => [def.id, channelDefaults(def)])),
  // 接收飞书回调（@机器人下发指令）。默认全关，白名单为空时拒绝一切请求。
  inbound: {
    enabled: false,
    // 接收方式：webhook = 飞书推到你配置的公网地址；ws = 长连接（插件主动连飞书，无需公网）
    mode: 'webhook',
    dryRun: true,
    // 是否需要指令前缀。false = 直发模式：白名单里的会话说什么都当成指令
    requirePrefix: true,
    allowedChatIds: [],
    allowedUserIds: [],
    commandPrefix: '#dsh',
    maxPerMinute: 6,
    sessionId: '',
    // 普通消息发给「上次显式指定的会话」；关掉则退回「最近的根会话」
    stickyTarget: true,
    // 群里要 @ 机器人才响应（私聊不需要）
    requireMentionInGroups: true,
  },
  // 「在飞书里直接批准」：把工具审批发成带按钮的卡片，点一下就地生效。
  // 默认关闭——打开后等于「飞书里点一下 = 这台机器允许执行命令」，只能靠白名单兜底。
  interactive: {
    enabled: false,
    // 等多久（毫秒），超时就交回 GUI
    timeoutMs: 60_000,
    // 允许点击/回复的人；空 = 回退到 inbound.allowedUserIds
    allowFromUsers: [],
    // 卡片按钮的回调从哪来：ws = 长连接（默认，无需公网）/ webhook = 复用已有的回调地址
    cardTransport: 'ws',
    // 提问是否「双通道」：电脑弹窗照常出现，飞书卡片也发，谁先答谁生效。
    // 审批没有「按 id 落定」的接口，所以只能单通道（见 docs/inbound.md）。
    dualQuestions: true,
  },
  events: ['completed', 'error', 'blocked'],
  notifyApprovals: true,
  notifyUserQuestions: true,
  notifyGoalBlocked: false,
  notifySubagents: false,
  // 通知卡片底部是否带按钮（重试 / 继续 / 历史对话 / 新开会话）。
  // 关掉就是纯通知卡片；按钮回调依赖接收通道，接收关着时自然也点不了。
  cardButtons: true,
  minDurationMs: 0,
  // 「需要你处理」类提醒的宽限期（毫秒）。审批在 ask 之后、提问在 tool/call 之后，
  // 如果这么快就有结果（decided / tool/result），说明事情已经处理完了，不再打扰用户。
  actionGraceMs: 1200,
  format: 'card',
  // 正文详略：true = 带耗时 / 工具次数 / 目录；false = 只留项目、任务、结果、回答
  includeDetails: true,
  // 最终回答的截断长度；0 = 不截断（只受飞书消息体积的硬上限约束）
  maxChars: 0,
  // 推送内容的结构：每一项单独开/关（`includeDetails` 是粗档位，这里是细调）
  content: {
    project: true,
    prompt: true,
    answer: true,
    tools: true,
    duration: true,
    time: true,
    session: true,
    // 思考过程（reasoning / thinking）。默认**不发**：又长又没信息量
    reasoning: false,
  },
  // 标题前缀。它总会出现在消息标题里，所以飞书/钉钉/企业微信开了「自定义关键词」
  // 白名单时，把它设成那个关键词是最省事的做法。
  titlePrefix: 'DSH',
  timeoutMs: 8000,
  uiPrefix: '/plugins/feishu-notify',
  logFile: '',
  // 配置页只显示这些渠道。空数组 = 全部显示。
  // 用一个数组而不是 bool，是为了以后「主推飞书、其它暂缓」时不用改代码。
  ui: {
    focusChannels: [],
  },
}

/** 归一化「配置页显示哪些渠道」。 */
export function resolveUi(raw) {
  const source = raw !== null && typeof raw === 'object' ? raw : {}
  const list = normalizeList(source.focusChannels).filter((id) => CHANNEL_IDS.includes(id))
  return { focusChannels: [...new Set(list)] }
}

/** 「推送内容」有哪些可开关的项。 */
export const CONTENT_KEYS = ['project', 'prompt', 'answer', 'tools', 'duration', 'time', 'session', 'reasoning']

/**
 * 归一化「推送内容」：只认已知键，缺省按默认值。
 * @param raw - 用户配置。
 * @returns 每个键都是 boolean。
 */
export function resolveContent(raw) {
  const source = raw !== null && typeof raw === 'object' ? raw : {}
  const out = {}
  for (const key of CONTENT_KEYS) {
    const value = source[key]
    out[key] = typeof value === 'boolean' ? value : DEFAULTS.content[key]
  }
  return out
}

/** `turn/end` 支持的全部原因。 */
export const EVENT_KINDS = ['completed', 'error', 'blocked', 'aborted', 'max-tokens', 'interrupted', 'forked']

/** 邮箱端口与安全模式联动时的常见组合。 */
const EMAIL_SECURE_PORTS = new Set([465])

/** 归一化地址列表（支持数组或逗号/空白分隔的字符串）。 */
export function normalizeList(value) {
  if (Array.isArray(value)) return value.map((item) => String(item).trim()).filter((item) => item !== '')
  if (typeof value === 'string') return value.split(/[,\s]+/).map((item) => item.trim()).filter((item) => item !== '')
  return []
}

/** 归一化 webhook 地址（只保留 http/https）。 */
export function normalizeWebhooks(value) {
  return normalizeList(value).filter((item) => /^https?:\/\//.test(item))
}

/** 归一化单个渠道。 */
export function resolveChannel(id, raw) {
  const def = CHANNEL_DEFS.find((item) => item.id === id)
  if (def === undefined) return undefined
  const config = channelDefaults(def)
  if (raw !== null && typeof raw === 'object') {
    config.enabled = raw.enabled === true
    for (const field of def.fields) {
      const value = raw[field.key]
      if (value === undefined || value === null) continue
      if (field.type === 'list' || field.type === 'chats') config[field.key] = field.key === 'webhooks' ? normalizeWebhooks(value) : normalizeList(value)
      else if (field.type === 'boolean') config[field.key] = value === true
      else if (field.type === 'number') config[field.key] = Number.isFinite(Number(value)) ? Number(value) : config[field.key]
      else config[field.key] = String(value).trim()
    }
  }
  if (id === 'email' && config.port === 0) config.port = 465
  if (id === 'email' && EMAIL_SECURE_PORTS.has(config.port) && raw?.secure === undefined) config.secure = true
  if (id === 'email' && !EMAIL_SECURE_PORTS.has(config.port) && raw?.secure === undefined) config.secure = false
  return config
}

/**
 * 归一化「每分钟上限」。
 * `0`（或任何 <= 0 的数）= 不限制；最大值 600；空值/null/非数字回到默认值。
 * @param value - 原始值。
 * @param fallback - 默认值。
 * @returns 0..600
 */
export function resolveMaxPerMinute(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  if (number <= 0) return 0
  return Math.max(1, Math.min(600, Math.floor(number)))
}

/** 归一化「接收回调」配置。 */
export function resolveInbound(raw) {
  const source = raw !== null && typeof raw === 'object' ? raw : {}
  const base = DEFAULTS.inbound
  return {
    enabled: source.enabled === true,
    mode: source.mode === 'ws' ? 'ws' : 'webhook',
    // dryRun 默认 true：只有显式 false 才真的执行
    dryRun: source.dryRun !== false,
    // requirePrefix 默认 true：只有显式 false 才进入「直发」模式
    requirePrefix: source.requirePrefix !== false,
    allowedChatIds: normalizeList(source.allowedChatIds),
    allowedUserIds: normalizeList(source.allowedUserIds),
    commandPrefix: typeof source.commandPrefix === 'string' && source.commandPrefix.trim() !== '' ? source.commandPrefix.trim() : base.commandPrefix,
    // 每分钟上限：0 = 不限制；上限 600，避免一个手滑的数字把机器打爆。
    // 空值/null 视为「没配」，用默认值，而不是被 Number(null)=0 误判成「不限制」。
    maxPerMinute: resolveMaxPerMinute(source.maxPerMinute, base.maxPerMinute),
    sessionId: typeof source.sessionId === 'string' ? source.sessionId.trim() : '',
    // 群里必须 @ 机器人才响应（私聊永远不需要）；默认开，避免在群里抢话
    requireMentionInGroups: source.requireMentionInGroups !== false,
    stickyTarget: source.stickyTarget !== false,
  }
}

/** 归一化「在飞书里批准」配置。 */
export function resolveInteractive(raw) {
  const source = raw !== null && typeof raw === 'object' ? raw : {}
  const base = DEFAULTS.interactive
  const timeout = Number(source.timeoutMs)
  return {
    // 默认关闭：打开它等于把「执行权限」交给飞书那一侧
    enabled: source.enabled === true,
    // 5 秒 ~ 10 分钟，避免手滑配成 0（立刻超时）或一天（永远挂着）
    timeoutMs: Number.isFinite(timeout) && timeout > 0
      ? Math.max(5_000, Math.min(600_000, Math.floor(timeout)))
      : base.timeoutMs,
    allowFromUsers: normalizeList(source.allowFromUsers),
    cardTransport: source.cardTransport === 'webhook' ? 'webhook' : 'ws',
    dualQuestions: source.dualQuestions !== false,
  }
}

/** 合并默认值并做字段级归一化（含旧版 `webhook`/`secret` 兼容）。 */
export function resolveConfig(raw) {
  const source = raw !== null && typeof raw === 'object' ? raw : {}
  const config = {
    channels: {},
    inbound: resolveInbound(source.inbound),
    interactive: resolveInteractive(source.interactive),
    events: DEFAULTS.events.slice(),
    notifyApprovals: DEFAULTS.notifyApprovals,
    notifyUserQuestions: DEFAULTS.notifyUserQuestions,
    notifyGoalBlocked: DEFAULTS.notifyGoalBlocked,
    notifySubagents: DEFAULTS.notifySubagents,
    cardButtons: DEFAULTS.cardButtons,
    minDurationMs: 0,
    format: 'card',
    includeDetails: DEFAULTS.includeDetails,
    maxChars: DEFAULTS.maxChars,
    content: resolveContent(source.content),
    titlePrefix: DEFAULTS.titlePrefix,
    timeoutMs: DEFAULTS.timeoutMs,
    uiPrefix: DEFAULTS.uiPrefix,
    logFile: '',
    ui: resolveUi(source.ui),
  }

  const channelsRaw = source.channels !== null && typeof source.channels === 'object' ? source.channels : {}
  for (const def of CHANNEL_DEFS) {
    config.channels[def.id] = resolveChannel(def.id, channelsRaw[def.id])
  }

  // 旧版（0.1/0.2）配置：顶层 webhook/secret 就是飞书渠道。
  const legacyWebhooks = normalizeWebhooks(source.webhook)
  if (legacyWebhooks.length > 0 && (channelsRaw.feishu === undefined || channelsRaw.feishu === null)) {
    config.channels.feishu = resolveChannel('feishu', { enabled: true, webhooks: legacyWebhooks, secret: source.secret ?? '' })
  }

  config.events = (Array.isArray(source.events) ? source.events : DEFAULTS.events).filter((kind) => EVENT_KINDS.includes(kind))
  if (config.events.length === 0) config.events = DEFAULTS.events.slice()
  config.notifyApprovals = source.notifyApprovals !== false
  config.notifyUserQuestions = source.notifyUserQuestions !== false
  config.notifyGoalBlocked = source.notifyGoalBlocked === true
  config.notifySubagents = source.notifySubagents === true
  config.cardButtons = source.cardButtons !== false
  config.minDurationMs = Number.isFinite(Number(source.minDurationMs)) ? Math.max(0, Number(source.minDurationMs)) : 0
  config.actionGraceMs = Number.isFinite(Number(source.actionGraceMs)) ? Math.max(0, Math.min(10000, Number(source.actionGraceMs))) : DEFAULTS.actionGraceMs
  config.format = source.format === 'text' ? 'text' : 'card'
  // 正文详略：只有显式 false 才精简（默认给全量信息）
  config.includeDetails = source.includeDetails !== false
  // 0 = 不截断；上限给到 20000 字，避免一条卡片过大被飞书拒收
  config.maxChars = Number.isFinite(Number(source.maxChars)) ? Math.max(0, Math.min(20000, Number(source.maxChars))) : DEFAULTS.maxChars
  config.titlePrefix = typeof source.titlePrefix === 'string' && source.titlePrefix.trim() !== '' ? source.titlePrefix.trim() : DEFAULTS.titlePrefix
  config.timeoutMs = Number.isFinite(Number(source.timeoutMs)) ? Math.max(1000, Number(source.timeoutMs)) : DEFAULTS.timeoutMs
  config.uiPrefix = typeof source.uiPrefix === 'string' && source.uiPrefix.startsWith('/') ? source.uiPrefix.replace(/\/+$/, '') : DEFAULTS.uiPrefix
  config.logFile = typeof source.logFile === 'string' ? source.logFile : ''
  return config
}

/** 设置页可写字段（渠道之外的部分）。 */
export const EDITABLE_FIELDS = {
  events: (value) => (Array.isArray(value) ? value.filter((kind) => EVENT_KINDS.includes(kind)) : []),
  notifyApprovals: (value) => value !== false,
  notifyUserQuestions: (value) => value !== false,
  notifyGoalBlocked: (value) => value === true,
  notifySubagents: (value) => value === true,
  cardButtons: (value) => value !== false,
  minDurationMs: (value) => (Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0),
  format: (value) => (value === 'text' ? 'text' : 'card'),
  includeDetails: (value) => value !== false,
  maxChars: (value) => (Number.isFinite(Number(value)) ? Math.max(0, Math.min(20000, Number(value))) : DEFAULTS.maxChars),
  titlePrefix: (value) => (typeof value === 'string' && value.trim() !== '' ? value.trim() : DEFAULTS.titlePrefix),
  timeoutMs: (value) => (Number.isFinite(Number(value)) ? Math.max(1000, Number(value)) : DEFAULTS.timeoutMs),
}

/**
 * 折叠设置页提交的数据：未提交字段保留当前值，渠道逐个归一化。
 * @param current - 当前生效配置。
 * @param patch - 表单提交的原始对象（可含 `channels`）。
 */
export function mergeSubmitted(current, patch) {
  const next = { ...current, channels: { ...current.channels }, inbound: { ...current.inbound }, interactive: { ...current.interactive }, ui: { ...current.ui } }
  if (patch !== null && typeof patch === 'object') {
    for (const [key, normalize] of Object.entries(EDITABLE_FIELDS)) {
      if (patch[key] !== undefined) next[key] = normalize(patch[key])
    }
    if (patch.inbound !== null && typeof patch.inbound === 'object') {
      next.inbound = resolveInbound({ ...current.inbound, ...patch.inbound })
    }
    if (patch.interactive !== null && typeof patch.interactive === 'object') {
      next.interactive = resolveInteractive({ ...current.interactive, ...patch.interactive })
    }
    if (patch.ui !== null && typeof patch.ui === 'object') {
      next.ui = resolveUi({ ...current.ui, ...patch.ui })
    }
    if (patch.content !== null && typeof patch.content === 'object') {
      next.content = resolveContent({ ...current.content, ...patch.content })
    }
    if (patch.channels !== null && typeof patch.channels === 'object') {
      for (const def of CHANNEL_DEFS) {
        const incoming = patch.channels[def.id]
        if (incoming === undefined || incoming === null) continue
        next.channels[def.id] = resolveChannel(def.id, { ...current.channels[def.id], ...incoming })
      }
    }
  }
  return resolveConfig(next)
}

/** 是否配置了至少一个可用渠道。 */
export function configuredChannels(config) {
  return CHANNEL_IDS.filter((id) => {
    const channel = config.channels[id]
    if (channel?.enabled !== true) return false
    // 飞书可以用「应用机器人」身份发送：要求 appId/appSecret + 目标会话
    if (id === 'feishu' && channel.useAppBot === true) {
      return channel.appId !== '' && channel.appSecret !== '' && Array.isArray(channel.receiveChatIds) && channel.receiveChatIds.length > 0
    }
    if (id === 'email') return channel.host !== '' && channel.user !== '' && channel.to.length > 0
    if (id === 'telegram') return channel.botToken !== '' && channel.chatIds.length > 0
    return Array.isArray(channel?.webhooks) && channel.webhooks.length > 0
  })
}

/**
 * 写给设置页的配置视图（密钥类字段只暴露是否已设置）。
 * @param config - 归一化后的配置。
 */
export function publicConfig(config) {
  const channels = {}
  for (const def of CHANNEL_DEFS) {
    const channel = config.channels[def.id]
    const view = { enabled: channel.enabled }
    for (const field of def.fields) {
      if (field.type === 'password') view[`${field.key}Set`] = typeof channel[field.key] === 'string' && channel[field.key] !== ''
      else view[field.key] = channel[field.key]
    }
    view.configured = configuredChannels({ channels: { [def.id]: channel } }).length > 0
    channels[def.id] = view
  }
  return {
    channels,
    inbound: config.inbound,
    interactive: config.interactive,
    events: config.events,
    notifyApprovals: config.notifyApprovals,
    notifyUserQuestions: config.notifyUserQuestions,
    notifyGoalBlocked: config.notifyGoalBlocked,
    notifySubagents: config.notifySubagents,
    // 卡片底部按钮的总开关：不带给页面的话，关掉之后重开页面又会显示成「开」
    cardButtons: config.cardButtons !== false,
    minDurationMs: config.minDurationMs,
    format: config.format,
    includeDetails: config.includeDetails,
    content: config.content,
    maxChars: config.maxChars,
    titlePrefix: config.titlePrefix,
    timeoutMs: config.timeoutMs,
    logFile: config.logFile,
    uiPrefix: config.uiPrefix,
    ui: config.ui,
  }
}