/**
 * 消息渲染与投递：纯函数，便于单测。
 * @module dsh-feishu-notify/notify
 */
import crypto from 'node:crypto'

/** 原因 → 表情 / 中文标签 / 卡片颜色。 */
export const REASONS = {
  completed: { emoji: '✅', label: '任务完成', color: 'green' },
  error: { emoji: '❌', label: '任务出错', color: 'red' },
  blocked: { emoji: '⛔', label: '任务受阻', color: 'orange' },
  aborted: { emoji: '⏹', label: '已中止', color: 'grey' },
  'max-tokens': { emoji: '⚠️', label: '超出长度上限', color: 'orange' },
  interrupted: { emoji: '⏸', label: '被中断', color: 'grey' },
  forked: { emoji: '🌿', label: '已分叉', color: 'grey' },
}

/** 从消息内容中抽出纯文本。 */
export function messageText(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const part of content) {
    if (typeof part === 'string') parts.push(part)
    else if (part !== null && typeof part === 'object' && typeof part.text === 'string') parts.push(part.text)
  }
  return parts.join('\n')
}

/** 截断并压成单行。 */
export function clip(text, max) {
  if (typeof text !== 'string') return ''
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max)}…` : flat
}

/** 毫秒 → 人读时长。 */
export function durationText(ms) {
  if (!Number.isFinite(ms) || ms < 0) return ''
  if (ms < 1000) return `${Math.round(ms)}ms`
  const seconds = ms / 1000
  if (seconds < 60) return `${seconds.toFixed(1)}s`
  const minutes = Math.floor(seconds / 60)
  const rest = Math.round(seconds % 60)
  if (minutes < 60) return `${minutes}m${String(rest).padStart(2, '0')}s`
  const hours = Math.floor(minutes / 60)
  return `${hours}h${String(minutes % 60).padStart(2, '0')}m`
}

/** 本地时间 `YYYY-MM-DD HH:mm:ss`。 */
export function stamp(date) {
  const pad = (value) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

/** 项目名：工作目录的最后一段。 */
export function projectName(cwd) {
  if (typeof cwd !== 'string' || cwd.trim() === '') return ''
  const parts = cwd.replace(/[\\/]+$/, '').split(/[\\/]/)
  return parts[parts.length - 1] || cwd
}

/**
 * 组装一条通知的展示信息。
 * @param options - reasonKind、state、endTime、startedAt、maxChars、titlePrefix。
 */
export function describe({ reasonKind, state, endTime, startedAt, maxChars, titlePrefix }) {
  const reason = REASONS[reasonKind] ?? { emoji: '🔔', label: reasonKind, color: 'blue' }
  const started = typeof startedAt === 'number' ? startedAt : state.sessionStart
  const duration = typeof started === 'number' && Number.isFinite(endTime) ? endTime - started : Number.NaN
  return {
    reasonKind,
    emoji: reason.emoji,
    label: reason.label,
    color: reason.color,
    project: projectName(state.cwd),
    cwd: state.cwd,
    prompt: clip(state.lastUser, 100),
    answer: clip(state.lastAssistant, Number.isFinite(maxChars) ? maxChars : 400),
    tools: state.tools,
    duration,
    durationText: durationText(duration),
    time: stamp(new Date(Number.isFinite(endTime) ? endTime : Date.now())),
    session: state.sessionId,
    titlePrefix: titlePrefix ?? 'DSH',
  }
}

/** 交互卡片消息。 */
export function buildCardMessage(info) {
  const title = `${info.emoji} ${info.label} · ${info.project || info.titlePrefix || 'DSH'}`
  const lines = []
  if (info.project) lines.push(`**项目**：${info.project}`)
  if (info.prompt) lines.push(`**任务**：${info.prompt}`)
  lines.push(`**结果**：${info.label}`)
  const meta = []
  if (info.durationText) meta.push(`耗时 ${info.durationText}`)
  if (info.tools > 0) meta.push(`工具 ${info.tools} 次`)
  if (info.time) meta.push(info.time)
  if (meta.length > 0) lines.push(meta.join(' · '))
  const elements = [{ tag: 'div', text: { tag: 'lark_md', content: lines.join('\n') } }]
  if (info.answer) {
    elements.push({ tag: 'hr' })
    elements.push({ tag: 'div', text: { tag: 'lark_md', content: `**最终回答**\n${info.answer}` } })
  }
  elements.push({
    tag: 'note',
    elements: [{ tag: 'plain_text', content: `session ${info.session}${info.cwd ? ` · ${info.cwd}` : ''}` }],
  })
  return {
    msg_type: 'interactive',
    card: {
      config: { wide_screen_mode: true },
      header: { template: info.color, title: { tag: 'plain_text', content: title } },
      elements,
    },
  }
}

/** 纯文本消息。 */
export function buildTextMessage(info) {
  const lines = [`${info.emoji} ${info.label}${info.project ? ` · ${info.project}` : ''}`]
  if (info.prompt) lines.push(`任务：${info.prompt}`)
  const meta = []
  if (info.durationText) meta.push(`耗时 ${info.durationText}`)
  if (info.tools > 0) meta.push(`工具 ${info.tools} 次`)
  if (info.time) meta.push(info.time)
  if (meta.length > 0) lines.push(meta.join(' · '))
  if (info.answer) lines.push('', `最终回答：${info.answer}`)
  return { msg_type: 'text', content: { text: lines.join('\n') } }
}

/**
 * 按配置渲染消息体。
 * @param config - 归一化配置（只用 format）。
 * @param info - `describe()` 的产物。
 */
export function buildMessage(config, info) {
  return config.format === 'text' ? buildTextMessage(info) : buildCardMessage(info)
}

/**
 * 飞书加签：HMAC-SHA256(key = `${timestamp}\n${secret}`, msg = '')，Base64。
 * @param secret - 机器人签名密钥。
 * @param timestamp - 秒级时间戳字符串。
 */
export function feishuSign(secret, timestamp) {
  return crypto.createHmac('sha256', `${timestamp}\n${secret}`).update('').digest('base64')
}

/**
 * 向飞书 webhook 投递一条消息。
 * @param url - 机器人地址。
 * @param options - message / secret / timeoutMs / fetchImpl。
 * @returns `{ ok, status, body }`，失败时抛错（带飞书返回码）。
 */
export async function postToFeishu(url, { message, secret, timeoutMs, fetchImpl }) {
  const payload = { ...message }
  if (typeof secret === 'string' && secret !== '') {
    const timestamp = String(Math.floor(Date.now() / 1000))
    payload.timestamp = timestamp
    payload.sign = feishuSign(secret, timestamp)
  }
  const doFetch = fetchImpl ?? globalThis.fetch
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), Number.isFinite(timeoutMs) ? timeoutMs : 8000)
  try {
    const response = await doFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    })
    const body = await response.text()
    let parsed
    try {
      parsed = JSON.parse(body)
    } catch {
      parsed = undefined
    }
    const code = parsed?.code ?? parsed?.StatusCode
    if (!response.ok || (code !== undefined && code !== 0)) {
      const detail = code !== undefined ? `code=${code} ${parsed?.msg ?? ''}`.trim() : `HTTP ${response.status}`
      const error = new Error(`feishu rejected: ${detail} ${clip(body, 160)}`.trim())
      error.code = code
      error.status = response.status
      throw error
    }
    return { ok: true, status: response.status, body: clip(body, 200) }
  } finally {
    clearTimeout(timer)
  }
}

//#region 需要用户处理的提醒

/** 三类“轮到你了”的提醒样式。 */
export const ACTIONS = {
  approval: { emoji: '🔐', label: '等待你确认', color: 'orange', hint: 'DSH 里有工具调用在等你授权' },
  question: { emoji: '❓', label: '等待你回答', color: 'blue', hint: 'Agent 向你提问，回答后才会继续' },
  goalBlocked: { emoji: '⛔', label: '目标受阻', color: 'red', hint: '目标已停止推进，需要你介入' },
}

/** 可能是“向你提问”的工具名。 */
export const QUESTION_TOOLS = new Set(['ask_user_question', 'ask-user-question', 'askUserQuestion', 'ask_user'])

/**
 * 从工具调用参数里抽出问题文本。
 * @param args - `tool/call` 的 arguments（JSON 字符串）。
 * @returns 适合放进卡片的一行问题，抽不出来时返回空串。
 */
export function extractQuestion(args) {
  if (typeof args !== 'string' || args.trim() === '') return ''
  let parsed
  try {
    parsed = JSON.parse(args)
  } catch {
    return ''
  }
  if (parsed === null || typeof parsed !== 'object') return ''
  const list = Array.isArray(parsed.questions) ? parsed.questions : undefined
  const first = list?.[0]
  const candidates = [first?.question, first?.header, parsed.question, parsed.prompt, parsed.text]
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim() !== '') return clip(candidate, 160)
  }
  if (list !== undefined && list.length > 1) return `${list.length} 个问题待回答`
  return ''
}

/**
 * 组装一条“需要你处理”的提醒。
 * @param options - kind（approval/question/goalBlocked）、state、detail、extra、endTime、titlePrefix。
 */
export function describeAction({ kind, state, detail, extra, endTime, titlePrefix }) {
  const action = ACTIONS[kind] ?? { emoji: '🔔', label: '需要你处理', color: 'orange', hint: '' }
  return {
    kind,
    emoji: action.emoji,
    label: action.label,
    color: action.color,
    hint: action.hint,
    detail: clip(detail ?? '', 200),
    extra: typeof extra === 'string' ? clip(extra, 160) : '',
    project: projectName(state?.cwd),
    cwd: state?.cwd ?? '',
    time: stamp(new Date(Number.isFinite(endTime) ? endTime : Date.now())),
    session: state?.sessionId ?? '',
    titlePrefix: titlePrefix ?? 'DSH',
  }
}

/** “需要你处理”的卡片消息。 */
export function buildActionCard(info) {
  const title = `${info.emoji} ${info.label} · ${info.project || info.titlePrefix || 'DSH'}`
  const lines = []
  if (info.detail) lines.push(`**需要你处理**：${info.detail}`)
  if (info.extra) lines.push(`**线索**：${info.extra}`)
  if (info.hint) lines.push(info.hint)
  if (info.time) lines.push(`${info.project ? `项目 ${info.project} · ` : ''}${info.time}`)
  return {
    msg_type: 'interactive',
    card: {
      config: { wide_screen_mode: true },
      header: { template: info.color, title: { tag: 'plain_text', content: title } },
      elements: [
        { tag: 'div', text: { tag: 'lark_md', content: lines.join('\n') } },
        { tag: 'note', elements: [{ tag: 'plain_text', content: `session ${info.session}${info.cwd ? ` · ${info.cwd}` : ''}` }] },
      ],
    },
  }
}

/** “需要你处理”的纯文本消息。 */
export function buildActionText(info) {
  const lines = [`${info.emoji} ${info.label}${info.project ? ` · ${info.project}` : ''}`]
  if (info.detail) lines.push(`需要你处理：${info.detail}`)
  if (info.extra) lines.push(`线索：${info.extra}`)
  if (info.hint) lines.push(info.hint)
  if (info.time) lines.push(info.time)
  return { msg_type: 'text', content: { text: lines.join('\n') } }
}

/** 按 format 渲染“需要你处理”的消息。 */
export function buildActionMessage(config, info) {
  return config.format === 'text' ? buildActionText(info) : buildActionCard(info)
}

//#endregion