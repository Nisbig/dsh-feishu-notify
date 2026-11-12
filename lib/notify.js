/**
 * 中性通知层：把会话事件压成与渠道无关的展示信息。
 * 具体平台的消息体由 `channels/*` 负责渲染。
 *
 * 这里刻意不放任何平台专属格式（飞书卡片、Slack blocks、Discord embed 等在 channels 里），
 * 新增渠道时只需要加一个 channels 模块，不需要动本文件。
 *
 * @module dsh-feishu-notify/notify
 */

/** 轮次结果 → 表情 / 标签 / 配色。 */
export const REASONS = {
  completed: { emoji: '✅', label: '任务完成', color: 'green' },
  error: { emoji: '❌', label: '任务出错', color: 'red' },
  blocked: { emoji: '⛔', label: '任务受阻', color: 'orange' },
  aborted: { emoji: '⏹', label: '已中止', color: 'grey' },
  'max-tokens': { emoji: '⚠️', label: '超出长度上限', color: 'orange' },
  interrupted: { emoji: '⏸', label: '被中断', color: 'grey' },
  forked: { emoji: '🌿', label: '已分叉', color: 'grey' },
}

/** 需要用户处理的三类提醒。 */
export const ACTIONS = {
  approval: { emoji: '🔐', label: '等待你确认', color: 'orange', hint: 'DSH 里有工具调用在等你授权' },
  question: { emoji: '❓', label: '等待你回答', color: 'blue', hint: 'Agent 向你提问，回答后才会继续' },
  goalBlocked: { emoji: '⛔', label: '目标受阻', color: 'red', hint: '目标已停止推进，需要你介入' },
}

/** 可能是“向你提问”的工具名。 */
export const QUESTION_TOOLS = new Set(['ask_user_question', 'ask-user-question', 'askUserQuestion', 'ask_user'])

/**
 * 从消息内容中抽出纯文本。
 *
 * **默认丢掉思考过程**（`reasoning` / `thinking` 这类 part）：又长又没信息量，
 * 推过去只会把卡片撑爆。需要的话传 `reasoning: true`。
 * @param content - 消息 content（数组或字符串）。
 * @param options - `reasoning`：是否把思考内容也算进来。
 */
export function messageText(content, { reasoning = false } = {}) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const part of content) {
    if (typeof part === 'string') {
      parts.push(part)
      continue
    }
    if (part === null || typeof part !== 'object' || typeof part.text !== 'string') continue
    const type = typeof part.type === 'string' ? part.type.toLowerCase() : ''
    const isReasoning = type === 'reasoning' || type === 'thinking' || type === 'analysis' || type === 'thought'
    if (isReasoning && reasoning !== true) continue
    parts.push(part.text)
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
 * 截断到上限；`max <= 0` 表示不截断（只压行）。
 * @param text - 原文。
 * @param max - 上限字数。
 */
export function clipOptional(text, max) {
  if (typeof text !== 'string') return ''
  if (Number.isFinite(max) && max > 0) return clip(text, max)
  return text.trim()
}

/**
 * 组装一条轮次通知。
 * @param options - reasonKind、state、endTime、startedAt、maxChars、titlePrefix。
 */
export function describe({ reasonKind, state, endTime, startedAt, maxChars, titlePrefix, content }) {
  const reason = REASONS[reasonKind] ?? { emoji: '🔔', label: reasonKind, color: 'blue' }
  const started = typeof startedAt === 'number' ? startedAt : state.sessionStart
  const duration = typeof started === 'number' && Number.isFinite(endTime) ? endTime - started : Number.NaN
  const limit = Number.isFinite(maxChars) ? maxChars : 0
  // 内容结构：每一项可单独关掉（缺省全开，除了 reasoning 在采集阶段就按开关过滤）
  const show = (key) => content === undefined || content[key] !== false
  return {
    reasonKind,
    emoji: reason.emoji,
    label: reason.label,
    color: reason.color,
    project: show('project') ? projectName(state.cwd) : '',
    cwd: show('session') ? state.cwd : '',
    // 任务描述也不截断（长任务描述照样能看全）
    prompt: show('prompt') ? clipOptional(state.lastUser, limit) : '',
    answer: show('answer') ? clipOptional(state.lastAssistant, limit) : '',
    tools: show('tools') ? state.tools : 0,
    duration: show('duration') ? duration : Number.NaN,
    durationText: show('duration') ? durationText(duration) : '',
    time: show('time') ? stamp(new Date(Number.isFinite(endTime) ? endTime : Date.now())) : '',
    session: show('session') ? state.sessionId : '',
    titlePrefix: titlePrefix ?? 'DSH',
  }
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

/**
 * 从工具调用参数里抽出问题文本。
 * @param args - `tool/call` 的 arguments（JSON 字符串）。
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