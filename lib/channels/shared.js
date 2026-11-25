/**
 * 渠道共用工具：中性摘要、颜色映射、带校验的 JSON POST。
 * @module dsh-feishu-notify/channels/shared
 */

/** 中性色 → 各平台色值（Discord/Slack 用整数或十六进制）。 */
export const COLOR_HEX = { green: 0x2eb67d, red: 0xe01e5a, orange: 0xe8a33d, blue: 0x3d84e8, grey: 0x9aa0a6 }

/** 取平台色值。 */
export function colorValue(color) {
  return COLOR_HEX[color] ?? COLOR_HEX.grey
}

/**
 * 把 `describe()` / `describeAction()` 的产物压成各渠道都能渲染的中性片段。
 * @param info - 通知信息。`includeDetails: false` 时只留项目/任务/结果/回答，
 *   省掉耗时、工具次数、时间、session 与目录（「内容省略」档位）。
 * @returns `{ action, title, head, body, footer, plain }`
 */
export function summarize(info) {
  const action = typeof info?.detail === 'string' && info.detail !== ''
  const details = info?.includeDetails !== false
  const title = `${info.emoji ?? '🔔'} ${info.label ?? ''}${info.project ? ` · ${info.project}` : ''}`.trim()
  const head = []
  if (action) {
    head.push(`需要你处理：${info.detail}`)
    if (info.extra) head.push(`线索：${info.extra}`)
    if (info.hint) head.push(info.hint)
    if (info.time && details) head.push(`${info.project ? `项目 ${info.project} · ` : ''}${info.time}`)
  } else {
    if (info.project) head.push(`项目：${info.project}`)
    if (info.prompt) head.push(`任务：${info.prompt}`)
    head.push(`结果：${info.label ?? ''}`)
    const meta = []
    if (details && info.durationText) meta.push(`耗时 ${info.durationText}`)
    if (details && info.tools > 0) meta.push(`工具 ${info.tools} 次`)
    if (details && info.time) meta.push(info.time)
    if (meta.length > 0) head.push(meta.join(' · '))
  }
  const body = action ? '' : (typeof info.answer === 'string' ? info.answer : '')
  const footer = details && info.session ? `session ${info.session}${info.cwd ? ` · ${info.cwd}` : ''}` : ''
  const plain = [title, ...head, ...(body ? ['', `最终回答：${body}`] : [])].join('\n')
  const summary = {
    action,
    title,
    head,
    body,
    footer,
    plain,
    color: info.color ?? 'grey',
    // 供各渠道自行排版：耗时/工具/时间单独给出来，渠道可以挪到页脚
    durationText: details ? (info.durationText ?? '') : '',
    tools: details ? (info.tools ?? 0) : 0,
    time: details ? (info.time ?? '') : '',
  }
  // 卡片按钮（重试 / 继续 / 新开会话）必须一起带下去：
  // 这里是重新组装的对象，漏了就等于「notify() 挂了按钮、发出去却没有」
  if (Array.isArray(info?.actions) && info.actions.length > 0) summary.actions = info.actions
  return summary
}

/**
 * POST 一个 JSON 请求体，并校验平台业务码。
 * @param url - 目标地址。
 * @param options - payload / headers / timeoutMs / fetchImpl / check。
 * @returns `{ ok: true, status, body }`；失败抛错（`error.code` 带上平台错误码）。
 */
export async function postJson(url, { payload, headers, timeoutMs, fetchImpl, check }) {
  const doFetch = fetchImpl ?? globalThis.fetch
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), Number.isFinite(timeoutMs) ? timeoutMs : 8000)
  try {
    const response = await doFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(headers ?? {}) },
      body: JSON.stringify(payload),
      signal: controller.signal,
    })
    const text = await response.text()
    let parsed
    try {
      parsed = text === '' ? undefined : JSON.parse(text)
    } catch {
      parsed = undefined
    }
    const verdict = check === undefined ? { ok: response.ok } : check(parsed, response.status, text)
    if (!response.ok || verdict.ok !== true) {
      const code = verdict.code ?? parsed?.code ?? parsed?.errcode
      const error = new Error(`${code === undefined ? `HTTP ${response.status}` : `code=${code}`} ${(parsed?.msg ?? parsed?.errmsg ?? text ?? '').toString().slice(0, 160)}`.trim())
      error.code = code
      error.status = response.status
      throw error
    }
    return { ok: true, status: response.status, body: text.slice(0, 200) }
  } finally {
    clearTimeout(timer)
  }
}

/** 通用失败信息。 */
export function failure(error) {
  return String(error?.message ?? error)
}