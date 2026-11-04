/**
 * 配置：默认值、归一化、可编辑字段白名单。
 * @module dsh-feishu-notify/config
 */

/** 默认配置。设置页保存时只会写入这里列出的字段。 */
export const DEFAULTS = {
  webhook: [],
  secret: '',
  events: ['completed', 'error', 'blocked'],
  /** 需要用户处理的提醒：审批请求 / 工具提问 / 目标受阻。 */
  notifyApprovals: true,
  notifyUserQuestions: true,
  notifyGoalBlocked: false,
  notifySubagents: false,
  minDurationMs: 0,
  format: 'card',
  maxChars: 400,
  titlePrefix: 'DSH',
  timeoutMs: 8000,
  uiPrefix: '/plugins/feishu-notify',
  logFile: '',
}

/** `turn/end` 支持的全部原因，供设置页渲染复选项。 */
export const EVENT_KINDS = ['completed', 'error', 'blocked', 'aborted', 'max-tokens', 'interrupted', 'forked']

/** 归一化一组 webhook 地址。 */
export function normalizeWebhooks(value) {
  const list = Array.isArray(value) ? value : typeof value === 'string' ? [value] : []
  return list
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter((item) => item !== '' && /^https?:\/\//.test(item))
}

/** 合并默认值并做字段级归一化。 */
export function resolveConfig(raw) {
  const config = { ...DEFAULTS }
  if (raw !== null && typeof raw === 'object') {
    for (const key of Object.keys(DEFAULTS)) {
      if (raw[key] !== undefined && raw[key] !== null) config[key] = raw[key]
    }
  }
  config.webhook = normalizeWebhooks(config.webhook)
  config.secret = typeof config.secret === 'string' ? config.secret.trim() : ''
  config.events = (Array.isArray(config.events) ? config.events : DEFAULTS.events)
    .filter((kind) => EVENT_KINDS.includes(kind))
  if (config.events.length === 0) config.events = DEFAULTS.events.slice()
  config.notifySubagents = config.notifySubagents === true
  config.notifyApprovals = config.notifyApprovals !== false
  config.notifyUserQuestions = config.notifyUserQuestions !== false
  config.notifyGoalBlocked = config.notifyGoalBlocked === true
  config.minDurationMs = Number.isFinite(Number(config.minDurationMs)) ? Math.max(0, Number(config.minDurationMs)) : 0
  config.format = config.format === 'text' ? 'text' : 'card'
  config.maxChars = Number.isFinite(Number(config.maxChars)) ? Math.max(40, Math.min(4000, Number(config.maxChars))) : DEFAULTS.maxChars
  config.titlePrefix = typeof config.titlePrefix === 'string' && config.titlePrefix.trim() !== '' ? config.titlePrefix.trim() : DEFAULTS.titlePrefix
  config.timeoutMs = Number.isFinite(Number(config.timeoutMs)) ? Math.max(1000, Number(config.timeoutMs)) : DEFAULTS.timeoutMs
  config.uiPrefix = typeof config.uiPrefix === 'string' && config.uiPrefix.startsWith('/')
    ? config.uiPrefix.replace(/\/+$/, '')
    : DEFAULTS.uiPrefix
  config.logFile = typeof config.logFile === 'string' ? config.logFile : ''
  return config
}

/** 设置页可写的字段（键）→ 归一化函数。 */
export const EDITABLE_FIELDS = {
  webhook: (value) => normalizeWebhooks(value),
  secret: (value) => (typeof value === 'string' ? value.trim() : ''),
  events: (value) => (Array.isArray(value) ? value.filter((kind) => EVENT_KINDS.includes(kind)) : []),
  notifyApprovals: (value) => value !== false,
  notifyUserQuestions: (value) => value !== false,
  notifyGoalBlocked: (value) => value === true,
  notifySubagents: (value) => value === true,
  minDurationMs: (value) => (Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0),
  format: (value) => (value === 'text' ? 'text' : 'card'),
  maxChars: (value) => (Number.isFinite(Number(value)) ? Math.max(40, Math.min(4000, Number(value))) : DEFAULTS.maxChars),
  titlePrefix: (value) => (typeof value === 'string' && value.trim() !== '' ? value.trim() : DEFAULTS.titlePrefix),
  timeoutMs: (value) => (Number.isFinite(Number(value)) ? Math.max(1000, Number(value)) : DEFAULTS.timeoutMs),
}

/**
 * 把设置页提交的数据折叠成一份完整配置（未提交的字段保留当前值）。
 * @param current - 当前生效配置。
 * @param patch - 表单提交的原始对象。
 * @returns 归一化后的完整配置。
 */
export function mergeSubmitted(current, patch) {
  const next = { ...current }
  if (patch !== null && typeof patch === 'object') {
    for (const [key, normalize] of Object.entries(EDITABLE_FIELDS)) {
      if (patch[key] !== undefined) next[key] = normalize(patch[key])
    }
  }
  return resolveConfig(next)
}

/**
 * 写给设置页展示的配置副本（密钥打码，只暴露是否存在）。
 * @param config - 归一化后的配置。
 * @returns 可安全下发给浏览器的视图对象。
 */
export function publicConfig(config) {
  return {
    webhook: config.webhook,
    secretSet: config.secret !== '',
    events: config.events,
    notifyApprovals: config.notifyApprovals,
    notifyUserQuestions: config.notifyUserQuestions,
    notifyGoalBlocked: config.notifyGoalBlocked,
    notifySubagents: config.notifySubagents,
    minDurationMs: config.minDurationMs,
    format: config.format,
    maxChars: config.maxChars,
    titlePrefix: config.titlePrefix,
    timeoutMs: config.timeoutMs,
    logFile: config.logFile,
    uiPrefix: config.uiPrefix,
  }
}