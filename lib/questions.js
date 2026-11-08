/**
 * 「在飞书里回答问题」——把 `ask_user_question` 的选项搬到手机上。
 *
 * 宿主给的扩展点和审批完全同构：
 * `'user-questions/request'(this: Scoped<Agent>, request, next): Promise<AskUserQuestionAnswer>`
 * 返回 `{ answers: [{ id, selected: string[], custom? }] }` 即接管；调 `next()` 交还 GUI。
 *
 * 交互设计（按能力分档）：
 * - 单选 + 选项 ≤ 5 个 → 一个选项一个按钮，点哪个就是哪个；
 * - 多选（`multiSelect`）→ 只能文字回复，`1 3` / `1,3` 表示同时选第 1、3 个；
 * - 选项 > 5 个 → 卡片列编号清单，文字回复编号；
 * - 任何情况下回一段不是编号的文字 → 当作 `custom`（自定义输入）。
 *
 * 本模块只有纯逻辑，不碰网络与 DSH 服务。
 *
 * @module dsh-feishu-notify/questions
 */
import { mayDecide } from './interactions.js'

/** 卡片里最多放几个选项按钮（再多就退化成编号清单）。 */
export const MAX_BUTTON_OPTIONS = 5

/** 把一段文字拆成候选 token：「1 3」「1,3」「1，3」都认。 */
function splitTokens(text) {
  return String(text)
    .split(/[\s,，、;；]+/)
    .map((item) => item.trim())
    .filter((item) => item !== '')
}

/**
 * 把用户的回复解析成选中项。
 *
 * @param text - 用户发来的文字。
 * @param question - `{ options: [{ label }], multiSelect }`。
 * @returns `{ selected: string[], custom?, matched: boolean }`；`matched=false` 表示整段当自定义输入。
 */
export function parseQuestionReply(text, question) {
  const options = Array.isArray(question?.options) ? question.options : []
  const value = typeof text === 'string' ? text.trim() : ''
  if (value === '') return { selected: [], matched: false }

  // 标签精确匹配（用户直接打了选项文字）
  const exact = options.find((option) => option.label === value)
  if (exact !== undefined) return { selected: [exact.label], matched: true }

  const tokens = splitTokens(value)
  const picked = []
  let allNumbers = tokens.length > 0
  for (const token of tokens) {
    // 先看是不是 1 起的序号
    if (/^\d+$/.test(token)) {
      const index = Number(token) - 1
      const option = options[index]
      if (option === undefined) {
        allNumbers = false
        break
      }
      if (!picked.includes(option.label)) picked.push(option.label)
      continue
    }
    // 再看是不是某个选项的标签（允许一句话里点名多个）
    const byLabel = options.find((option) => option.label === token)
    if (byLabel === undefined) {
      allNumbers = false
      break
    }
    if (!picked.includes(byLabel.label)) picked.push(byLabel.label)
  }

  if (allNumbers && picked.length > 0) {
    // 单选题目给了多个 → 只取第一个（`trimmed` 让调用方能记一笔）
    const selected = question?.multiSelect === true ? picked : [picked[0]]
    return picked.length > selected.length
      ? { selected, matched: true, trimmed: true }
      : { selected, matched: true }
  }

  // 认不出编号 → 当作自定义回答
  return { selected: [], custom: value, matched: true }
}

/**
 * 待答问题登记处。`register()` 返回 promise，结果为 `{ answers }` 或 undefined（超时/放弃）。
 * @param options - timeoutMs / maxPending / now。
 */
export function createQuestionHub({ timeoutMs = 60_000, maxPending = 5, now = () => Date.now() } = {}) {
  /** id → record */
  const pending = new Map()

  function settle(id, answers) {
    const record = pending.get(String(id))
    if (record === undefined) return undefined
    pending.delete(String(id))
    if (record.timer !== undefined) clearTimeout(record.timer)
    record.resolve(answers)
    return record
  }

  return {
    get size() {
      return pending.size
    },
    /**
     * 登记一个待答问题。
     * @param entry - `{ id, question, header, detail, options, multiSelect, chatId, sessionId }`。
     * @returns `{ id, promise, timeoutMs }`；已满或重复时 undefined。
     */
    register(entry) {
      const id = String(entry?.id ?? '')
      if (id === '' || pending.size >= maxPending || pending.has(id)) return undefined
      // 单条可以覆盖超时（自检/调试时想多等一会儿）
      const ttl = Number.isFinite(Number(entry?.timeoutMs)) && Number(entry.timeoutMs) > 0
        ? Math.max(1000, Number(entry.timeoutMs))
        : timeoutMs
      let resolve
      const promise = new Promise((done) => { resolve = done })
      const record = {
        id,
        createdAt: now(),
        question: entry.question ?? '',
        header: entry.header ?? '',
        detail: entry.detail ?? '',
        options: Array.isArray(entry.options) ? entry.options : [],
        multiSelect: entry.multiSelect === true,
        chatId: entry.chatId ?? '',
        sessionId: entry.sessionId ?? '',
        resolve,
        timer: undefined,
      }
      record.timer = setTimeout(() => settle(id, undefined), ttl)
      if (typeof record.timer.unref === 'function') record.timer.unref()
      pending.set(id, record)
      return { id, promise, timeoutMs: ttl }
    },
    /**
     * 按按钮点击落定（单选题的按钮）。
     * @returns `{ ok, answers?, reason? }`
     */
    resolveById(id, selected, { byUserId, allowedUserIds } = {}) {
      if (!mayDecide(byUserId, allowedUserIds)) return { ok: false, reason: 'not-allowed' }
      const record = pending.get(String(id))
      if (record === undefined) return { ok: false, reason: 'unknown' }
      const list = (Array.isArray(selected) ? selected : [selected]).filter((item) => typeof item === 'string')
      if (list.length === 0) return { ok: false, reason: 'empty' }
      settle(id, { answers: [{ id: record.id, selected: list }] })
      return { ok: true, answers: [{ id: record.id, selected: list }], question: record.question }
    },
    /**
     * 按文字回复落定。
     * @returns `{ ok, answers?, reason? }` 或 undefined（不是给待答问题的）
     */
    resolveByText(text, { byUserId, allowedUserIds } = {}) {
      if (pending.size === 0) return undefined
      if (!mayDecide(byUserId, allowedUserIds)) return { ok: false, reason: 'not-allowed' }
      // 只有一个待答问题时，任何非空文本都算回答（认不出编号就是 custom）
      const records = [...pending.values()].sort((a, b) => a.createdAt - b.createdAt)
      const record = records[records.length - 1]
      const parsed = parseQuestionReply(text, record)
      if (!parsed.matched) return undefined
      const answer = parsed.custom !== undefined
        ? { id: record.id, selected: [], custom: parsed.custom }
        : { id: record.id, selected: parsed.selected }
      settle(record.id, { answers: [answer] })
      return { ok: true, answers: [answer], parsed, question: record.question }
    },
    /** 列出待答（配置页展示用）。 */
    list() {
      return [...pending.values()].sort((a, b) => a.createdAt - b.createdAt).map((record) => ({
        id: record.id, question: record.question, header: record.header, options: record.options.length, multiSelect: record.multiSelect, createdAt: record.createdAt,
      }))
    },
    /** 放弃等待（发送失败 / 中止）。 */
    abandon(id) {
      if (!pending.has(String(id))) return false
      settle(id, undefined)
      return true
    },
    /** 全部取消（插件卸载）。 */
    cancelAll() {
      for (const id of [...pending.keys()]) settle(id, undefined)
    },
  }
}

/**
 * 拼「等待你回答」卡片。
 * @param options - pending、timeoutMs、titlePrefix。
 */
export function questionCard({ pending, timeoutMs = 60_000, titlePrefix = 'DSH' }) {
  const seconds = Math.round(Math.max(1000, timeoutMs) / 1000)
  const options = Array.isArray(pending?.options) ? pending.options : []
  const useButtons = pending?.multiSelect !== true && options.length > 0 && options.length <= MAX_BUTTON_OPTIONS

  const head = []
  if (pending?.header) head.push(`**${pending.header}**`)
  head.push(pending?.question ?? '')
  if (pending?.detail) head.push(`\n${pending.detail}`)

  const elements = [{ tag: 'div', text: { tag: 'lark_md', content: head.filter(Boolean).join('\n') } }]

  if (options.length > 0 && !useButtons) {
    // 选项太多或多选：列编号清单，用文字回
    const lines = options.map((option, index) => {
      const desc = option.description ? ` —— ${option.description}` : ''
      return `**${index + 1}.** ${option.label}${desc}`
    })
    elements.push({ tag: 'div', text: { tag: 'lark_md', content: lines.join('\n') } })
  }

  if (useButtons) {
    elements.push({
      tag: 'action',
      actions: options.map((option, index) => ({
        tag: 'button',
        text: { tag: 'plain_text', content: option.label.slice(0, 20) },
        type: index === 0 ? 'primary' : 'default',
        value: { kind: 'question', id: String(pending.id), selected: [option.label] },
      })),
    })
  } else if (options.length > 0) {
    // 多选（或选项太多）：用飞书原生多选 + 提交按钮，选完点一下就行，不用记编号。
    // 文字回编号的方式仍然保留（下面 hint 里说明了），双保险。
    elements.push({
      tag: 'form',
      name: `q_${pending.id}`,
      elements: [
        {
          tag: 'multi_select_static',
          // 字段名带上问题 id：飞书提交时会把字段名原样回传，靠它认出是哪个问题
          name: `choice:${pending.id}`,
          placeholder: { tag: 'plain_text', content: pending?.multiSelect === true ? '选几个（可多选）' : '选一个' },
          options: options.map((option) => ({
            text: { tag: 'plain_text', content: `${option.label}${option.description ? ` —— ${option.description}` : ''}`.slice(0, 60) },
            value: option.label,
          })),
        },
        {
          tag: 'button',
          // 按钮名同样带 id（提交时 action.name 会原样带回）
          name: `submit:${pending.id}`,
          text: { tag: 'plain_text', content: '提交' },
          type: 'primary',
          form_action_type: 'submit',
          value: { kind: 'question-submit', id: String(pending.id) },
        },
      ],
    })
  }

  const hint = useButtons
    ? `点按钮直接回答；也可以回复编号（1-${options.length}）或一段自定义文字。${seconds} 秒内有效。`
    : pending?.multiSelect === true
      ? `在上面**多选**后点「提交」；也可以回复编号，例如「1 3」。${seconds} 秒内有效。`
      : `在上面**选一个**后点「提交」；也可以回复编号（1-${options.length}）或直接打文字。${seconds} 秒内有效。`
  elements.push({ tag: 'note', elements: [{ tag: 'plain_text', content: hint }] })

  return {
    msg_type: 'interactive',
    card: {
      config: { wide_screen_mode: true, update_multi: true },
      header: { template: 'blue', title: { tag: 'plain_text', content: `${titlePrefix} · ❓ 等待你回答` } },
      elements,
    },
  }
}

/**
 * 答完之后把卡片改成只读的结果卡。
 * @param options - pending、answer、byUserId。
 */
export function questionResultCard({ pending, answer, byUserId = '' }) {
  const chosen = Array.isArray(answer?.selected) && answer.selected.length > 0
    ? answer.selected.join('、')
    : (answer?.custom ? `“${answer.custom}”` : '（未选择）')
  const lines = []
  if (pending?.header) lines.push(`**${pending.header}**`)
  if (pending?.question) lines.push(pending.question)
  lines.push(`**你的回答**：${chosen}${byUserId ? `（by ${byUserId}）` : ''}`)
  return {
    config: { wide_screen_mode: true, update_multi: true },
    header: { template: 'green', title: { tag: 'plain_text', content: 'DSH · ✅ 已回答' } },
    elements: [{ tag: 'div', text: { tag: 'lark_md', content: lines.join('\n') } }],
  }
}