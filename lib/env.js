/**
 * 从 `.env` 读取敏感配置（webhook、密钥、token），避免它们落在 profile 的
 * `cordis.patch.yml` 里。
 *
 * 约定与 DSH 本身一致：用 `$DSH_HOME/.env`；另外支持一个插件专用文件
 * `$DSH_HOME/dsh-feishu-notify.env`，以及用 `DSH_NOTIFY_ENV_FILE` 显式指定。
 *
 * 优先级（前者覆盖后者）：
 *   process.env > DSH_NOTIFY_ENV_FILE > $DSH_HOME/dsh-feishu-notify.env > $DSH_HOME/.env > <cwd>/.env
 *
 * 注意：本模块**不修改** `process.env`，只在插件内部使用读到的值。
 *
 * @module dsh-feishu-notify/env
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** 所有变量都以这个前缀开头，方便 `grep`。 */
export const ENV_PREFIX = 'DSH_NOTIFY_'

/**
 * 变量 → 配置位置的绑定表（也是文档与报错文案的真源）。
 * `kind` 决定怎么解析：list 逗号分隔，bool 只认 true/1/yes/on。
 */
export const ENV_BINDINGS = [
  { name: 'DSH_NOTIFY_FEISHU_ENABLED', channel: 'feishu', field: 'enabled', kind: 'bool' },
  { name: 'DSH_NOTIFY_FEISHU_WEBHOOKS', channel: 'feishu', field: 'webhooks', kind: 'list' },
  { name: 'DSH_NOTIFY_FEISHU_SECRET', channel: 'feishu', field: 'secret', kind: 'string' },
  // 接收回调（@机器人下发指令）要用的自建应用凭据
  { name: 'DSH_NOTIFY_FEISHU_APP_ID', channel: 'feishu', field: 'appId', kind: 'string' },
  { name: 'DSH_NOTIFY_FEISHU_APP_SECRET', channel: 'feishu', field: 'appSecret', kind: 'string' },
  { name: 'DSH_NOTIFY_FEISHU_ENCRYPT_KEY', channel: 'feishu', field: 'encryptKey', kind: 'string' },
  { name: 'DSH_NOTIFY_FEISHU_VERIFY_TOKEN', channel: 'feishu', field: 'verifyToken', kind: 'string' },
  // 用应用机器人统一发送（true 时走 im/v1/messages，不再用自定义 webhook）
  { name: 'DSH_NOTIFY_FEISHU_USE_APP_BOT', channel: 'feishu', field: 'useAppBot', kind: 'bool' },
  { name: 'DSH_NOTIFY_FEISHU_RECEIVE_CHATS', channel: 'feishu', field: 'receiveChatIds', kind: 'list' },

  { name: 'DSH_NOTIFY_WECOM_ENABLED', channel: 'wecom', field: 'enabled', kind: 'bool' },
  { name: 'DSH_NOTIFY_WECOM_WEBHOOKS', channel: 'wecom', field: 'webhooks', kind: 'list' },

  { name: 'DSH_NOTIFY_DINGTALK_ENABLED', channel: 'dingtalk', field: 'enabled', kind: 'bool' },
  { name: 'DSH_NOTIFY_DINGTALK_WEBHOOKS', channel: 'dingtalk', field: 'webhooks', kind: 'list' },
  { name: 'DSH_NOTIFY_DINGTALK_SECRET', channel: 'dingtalk', field: 'secret', kind: 'string' },

  { name: 'DSH_NOTIFY_SLACK_ENABLED', channel: 'slack', field: 'enabled', kind: 'bool' },
  { name: 'DSH_NOTIFY_SLACK_WEBHOOKS', channel: 'slack', field: 'webhooks', kind: 'list' },

  { name: 'DSH_NOTIFY_DISCORD_ENABLED', channel: 'discord', field: 'enabled', kind: 'bool' },
  { name: 'DSH_NOTIFY_DISCORD_WEBHOOKS', channel: 'discord', field: 'webhooks', kind: 'list' },

  { name: 'DSH_NOTIFY_TELEGRAM_ENABLED', channel: 'telegram', field: 'enabled', kind: 'bool' },
  { name: 'DSH_NOTIFY_TELEGRAM_BOT_TOKEN', channel: 'telegram', field: 'botToken', kind: 'string' },
  { name: 'DSH_NOTIFY_TELEGRAM_CHAT_IDS', channel: 'telegram', field: 'chatIds', kind: 'list' },

  { name: 'DSH_NOTIFY_EMAIL_ENABLED', channel: 'email', field: 'enabled', kind: 'bool' },
  { name: 'DSH_NOTIFY_EMAIL_HOST', channel: 'email', field: 'host', kind: 'string' },
  { name: 'DSH_NOTIFY_EMAIL_PORT', channel: 'email', field: 'port', kind: 'number' },
  { name: 'DSH_NOTIFY_EMAIL_SECURE', channel: 'email', field: 'secure', kind: 'bool' },
  { name: 'DSH_NOTIFY_EMAIL_USER', channel: 'email', field: 'user', kind: 'string' },
  { name: 'DSH_NOTIFY_EMAIL_PASS', channel: 'email', field: 'pass', kind: 'string' },
  { name: 'DSH_NOTIFY_EMAIL_TO', channel: 'email', field: 'to', kind: 'list' },

  { name: 'DSH_NOTIFY_WEBHOOK_ENABLED', channel: 'webhook', field: 'enabled', kind: 'bool' },
  { name: 'DSH_NOTIFY_WEBHOOK_WEBHOOKS', channel: 'webhook', field: 'webhooks', kind: 'list' },
  { name: 'DSH_NOTIFY_WEBHOOK_SECRET', channel: 'webhook', field: 'secret', kind: 'string' },

  { name: 'DSH_NOTIFY_EVENTS', global: 'events', kind: 'list' },
  { name: 'DSH_NOTIFY_FORMAT', global: 'format', kind: 'string' },
  { name: 'DSH_NOTIFY_TITLE_PREFIX', global: 'titlePrefix', kind: 'string' },
  { name: 'DSH_NOTIFY_MIN_DURATION_MS', global: 'minDurationMs', kind: 'number' },
  { name: 'DSH_NOTIFY_ACTION_GRACE_MS', global: 'actionGraceMs', kind: 'number' },
  // 0 = 不截断（默认）
  { name: 'DSH_NOTIFY_MAX_CHARS', global: 'maxChars', kind: 'number' },
  // false = 精简正文（省掉耗时/工具次数/目录/session）
  { name: 'DSH_NOTIFY_INCLUDE_DETAILS', global: 'includeDetails', kind: 'bool' },

  // 接收回调（@机器人下发指令）
  { name: 'DSH_NOTIFY_INBOUND_ENABLED', inbound: 'enabled', kind: 'bool' },
  // webhook（默认，飞书推公网地址）或 ws（长连接，无需公网）
  { name: 'DSH_NOTIFY_INBOUND_MODE', inbound: 'mode', kind: 'string' },
  { name: 'DSH_NOTIFY_INBOUND_DRY_RUN', inbound: 'dryRun', kind: 'bool' },
  // false = 直发模式：白名单里的会话说什么都当指令
  { name: 'DSH_NOTIFY_INBOUND_REQUIRE_PREFIX', inbound: 'requirePrefix', kind: 'bool' },
  { name: 'DSH_NOTIFY_INBOUND_ALLOWED_CHATS', inbound: 'allowedChatIds', kind: 'list' },
  { name: 'DSH_NOTIFY_INBOUND_ALLOWED_USERS', inbound: 'allowedUserIds', kind: 'list' },
  { name: 'DSH_NOTIFY_INBOUND_PREFIX', inbound: 'commandPrefix', kind: 'string' },
  { name: 'DSH_NOTIFY_INBOUND_MAX_PER_MINUTE', inbound: 'maxPerMinute', kind: 'number' },
  { name: 'DSH_NOTIFY_INBOUND_SESSION_ID', inbound: 'sessionId', kind: 'string' },
  // 群里必须 @ 机器人才响应；私聊不受影响
  { name: 'DSH_NOTIFY_INBOUND_REQUIRE_MENTION', inbound: 'requireMentionInGroups', kind: 'bool' },
  // 普通消息发给「上次显式指定的会话」；false 则退回「最近的根会话」
  { name: 'DSH_NOTIFY_INBOUND_STICKY', inbound: 'stickyTarget', kind: 'bool' },

  // 「在飞书里直接批准」：把工具审批发成带按钮的卡片
  { name: 'DSH_NOTIFY_INTERACTIVE_ENABLED', interactive: 'enabled', kind: 'bool' },
  { name: 'DSH_NOTIFY_INTERACTIVE_TIMEOUT_MS', interactive: 'timeoutMs', kind: 'number' },
  { name: 'DSH_NOTIFY_INTERACTIVE_ALLOW_USERS', interactive: 'allowFromUsers', kind: 'list' },
  // 卡片回调来源：ws（长连接，默认）或 webhook（复用回调地址）
  { name: 'DSH_NOTIFY_INTERACTIVE_CARD_TRANSPORT', interactive: 'cardTransport', kind: 'string' },

  // 配置页只显示这些渠道（逗号分隔）；空 = 全部显示
  { name: 'DSH_NOTIFY_UI_FOCUS_CHANNELS', ui: 'focusChannels', kind: 'list' },
]

/** 变量名集合，方便快速判断。 */
const BINDING_BY_NAME = new Map(ENV_BINDINGS.map((binding) => [binding.name, binding]))

/**
 * 解析一份 `.env` 文本。
 * 支持：`KEY=value`、`export KEY=value`、引号、`#` 注释、行尾 `\r`。
 * @param text - 文件内容。
 * @returns `{ [key]: value }`
 */
export function parseEnvFile(text) {
  const values = {}
  if (typeof text !== 'string') return values
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line === '' || line.startsWith('#')) continue
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/)
    if (match === null) continue
    const [, key, rest] = match
    let value = rest
    if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
      value = value.slice(1, -1).replace(/\\n/g, '\n').replace(/\\"/g, '"')
    } else if (value.startsWith("'") && value.endsWith("'") && value.length >= 2) {
      value = value.slice(1, -1)
    } else {
      const hash = value.indexOf(' #')
      if (hash >= 0) value = value.slice(0, hash)
      value = value.trim()
    }
    values[key] = value
  }
  return values
}

/** 解析 DSH home 目录。 */
export function resolveHome(env = process.env) {
  if (typeof env.DSH_HOME === 'string' && env.DSH_HOME !== '') return env.DSH_HOME
  const base = typeof env.USERPROFILE === 'string' && env.USERPROFILE !== '' ? env.USERPROFILE : os.homedir()
  return path.join(base, '.dsh')
}

/**
 * 收集实际生效的变量值。
 * @param options - env（默认 process.env）、cwd、home。
 * @returns `{ values, sources, files }`；`sources` 记录每个变量来自哪个文件。
 */
export function loadEnvSources({ env = process.env, cwd = process.cwd(), home = resolveHome(env) } = {}) {
  const files = []
  const explicit = typeof env.DSH_NOTIFY_ENV_FILE === 'string' && env.DSH_NOTIFY_ENV_FILE !== '' ? env.DSH_NOTIFY_ENV_FILE : undefined
  if (explicit !== undefined) files.push({ path: explicit, label: 'DSH_NOTIFY_ENV_FILE' })
  files.push({ path: path.join(home, 'dsh-feishu-notify.env'), label: 'plugin-env' })
  files.push({ path: path.join(home, '.env'), label: 'dsh-home-env' })
  files.push({ path: path.join(cwd, '.env'), label: 'cwd-env' })

  const values = {}
  const sources = {}
  // 文件从低到高优先级，后写入的覆盖前面的
  for (const file of [...files].reverse()) {
    let text
    try {
      text = fs.readFileSync(file.path, 'utf8')
    } catch {
      continue
    }
    const parsed = parseEnvFile(text)
    for (const [key, value] of Object.entries(parsed)) {
      if (!key.startsWith(ENV_PREFIX)) continue
      values[key] = value
      sources[key] = file.path
    }
  }
  // process.env 优先级最高
  for (const key of Object.keys(env)) {
    if (!key.startsWith(ENV_PREFIX)) continue
    if (typeof env[key] !== 'string') continue
    values[key] = env[key]
    sources[key] = 'process.env'
  }
  return { values, sources, files: files.map((file) => file.path) }
}

/**
 * 把字符串解析成绑定表要求的类型。
 * @param kind - bool / list / number / string。
 * @param value - 原始字符串。
 */
export function coerce(kind, value) {
  switch (kind) {
    case 'bool': return /^(1|true|yes|on)$/i.test(String(value).trim())
    case 'list': return String(value).split(/[,\s]+/).map((item) => item.trim()).filter((item) => item !== '')
    case 'number': return Number(value)
    default: return String(value).trim()
  }
}

/**
 * 把 env 值叠加到配置上。
 * @param config - `resolveConfig()` 的结果（会被克隆，不修改入参）。
 * @param envValues - `DSH_NOTIFY_*` 变量表。
 * @returns `{ config, overrides }`；overrides 记录「哪个字段被哪个变量接管」。
 */
export function applyEnv(config, envValues = {}) {
  const next = {
    ...config,
    channels: { ...config.channels },
    overrides: {},
    sources: {},
  }
  for (const binding of ENV_BINDINGS) {
    const raw = envValues[binding.name]
    if (raw === undefined) continue
    const value = coerce(binding.kind, raw)
    if (binding.kind === 'number' && !Number.isFinite(value)) continue
    if (binding.channel !== undefined) {
      const channel = next.channels[binding.channel]
      if (channel === undefined) continue
      next.channels[binding.channel] = { ...channel, [binding.field]: value }
      next.overrides[`channels.${binding.channel}.${binding.field}`] = binding.name
      next.sources[`channels.${binding.channel}.${binding.field}`] = true
      continue
    }
    if (binding.inbound !== undefined) {
      if (next.inbound === undefined) continue
      next.inbound = { ...next.inbound, [binding.inbound]: value }
      next.overrides[`inbound.${binding.inbound}`] = binding.name
      next.sources[`inbound.${binding.inbound}`] = true
      continue
    }
    if (binding.interactive !== undefined) {
      if (next.interactive === undefined) continue
      next.interactive = { ...next.interactive, [binding.interactive]: value }
      next.overrides[`interactive.${binding.interactive}`] = binding.name
      next.sources[`interactive.${binding.interactive}`] = true
      continue
    }
    if (binding.ui !== undefined) {
      if (next.ui === undefined) continue
      next.ui = { ...next.ui, [binding.ui]: value }
      next.overrides[`ui.${binding.ui}`] = binding.name
      next.sources[`ui.${binding.ui}`] = true
      continue
    }
    next[binding.global] = value
    next.overrides[binding.global] = binding.name
    next.sources[binding.global] = true
  }

  // 在 .env 里写了地址就等于启用：否则「配了 webhook 却不发」很难排查。
  // 想显式关闭就在同一份文件里写 <渠道>_ENABLED=false。
  const ADDRESS_FIELDS = new Set(['webhooks', 'botToken', 'host'])
  for (const [channelId, channel] of Object.entries(next.channels)) {
    const explicitEnable = `DSH_NOTIFY_${channelId.toUpperCase()}_ENABLED`
    if (next.overrides[explicitEnable.toLowerCase()] !== undefined) continue
    if (envValues[explicitEnable] !== undefined) continue
    const autoKey = `channels.${channelId}.enabled`
    const provided = Object.entries(channel).some(([field, fieldValue]) => ADDRESS_FIELDS.has(field) && (Array.isArray(fieldValue) ? fieldValue.length > 0 : typeof fieldValue === 'string' && fieldValue !== ''))
    if (!provided) continue
    const touched = Object.keys(next.overrides).some((key) => key.startsWith(`channels.${channelId}.`))
    if (!touched || channel.enabled === true) continue
    // 只提升 enabled，不登记为「被 env 接管」——这样设置页仍然可以改它并写回 YAML。
    next.channels[channelId] = { ...channel, enabled: true }
    next.autoEnabled = [...(next.autoEnabled ?? []), channelId]
  }
  return { config: next, overrides: next.overrides, sources: next.sources }
}

/** 判断某个变量是否是本插件认识的。 */
export function isKnownEnvVar(name) {
  return BINDING_BY_NAME.has(name)
}

/** 模板里的分组标题。 */
const GROUP_LABELS = {
  feishu: '飞书 / Lark',
  wecom: '企业微信',
  dingtalk: '钉钉',
  slack: 'Slack',
  discord: 'Discord',
  telegram: 'Telegram',
  email: '邮件 (SMTP)',
  webhook: '通用 Webhook',
  global: '通用行为',
  inbound: '接收回调（@机器人下发指令）',
  interactive: '在飞书里直接批准（交互卡片）',
  ui: '配置页显示哪些渠道',
}

/**
 * 生成 `.env` 模板文本（由绑定表自动生成，保证与代码一致）。
 * @returns 以换行结尾的文本。
 */
export function renderEnvTemplate() {
  const lines = [
    '# dsh-feishu-notify 的配置（只有 DSH_NOTIFY_ 前缀的变量会被读取）',
    '# 建议放在 ~/.dsh/dsh-feishu-notify.env 或 ~/.dsh/.env；重启 DSH 生效。',
    '# 环境变量优先于 cordis.patch.yml；被它接管的字段在设置页会锁定，且不会被写回 YAML。',
    '# 也可以写 DSH_NOTIFY_ENV_FILE=<路径> 指定一个专用文件。',
  ]
  let group
  for (const binding of ENV_BINDINGS) {
    const next = binding.channel ?? (binding.inbound !== undefined ? 'inbound' : binding.interactive !== undefined ? 'interactive' : binding.ui !== undefined ? 'ui' : 'global')
    if (next !== group) {
      lines.push('', `# ── ${GROUP_LABELS[next] ?? next} ──`)
      group = next
    }
    lines.push(`# ${binding.name}=`)
  }
  return `${lines.join('\n')}\n`
}