/**
 * 卡片选择器：把「历史对话」「新建到哪个分组」做成可以点的卡片。
 *
 * 为什么单独发一条消息、而不是在回调里 `card: { type:'raw' }` 替换原卡片：
 * 替换会把那条通知的正文（最终回答等）整张冲掉。选择卡一律用 `sendRaw()` 另发一条，
 * 原通知原样留着。
 *
 * @module dsh-feishu-notify/pickers
 */

/** 一张选择卡最多列几个会话。 */
export const SESSION_PICK_LIMIT = 9

/** 每行最多几个按钮（飞书一行放 3 个最稳）。 */
const PER_ROW = 3

/**
 * 按字数截断，避免按钮文字把卡片挤爆。
 * @param text - 原始文字。
 * @param max - 最多几个字。
 */
function clip(text, max) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim()
  return value.length > max ? `${value.slice(0, max - 1)}…` : value
}

/**
 * 把按钮按每行 3 个切成若干 action 行。
 * @param buttons - 按钮数组。
 */
function rowsOf(buttons) {
  const rows = []
  for (let index = 0; index < buttons.length; index += PER_ROW) {
    rows.push({ tag: 'action', actions: buttons.slice(index, index + PER_ROW) })
  }
  return rows
}

/**
 * 「历史对话」选择卡。
 * @param options - sessions（`rosterSessions()` 的结果）/ titlePrefix / currentSessionId。
 * @returns 飞书交互卡片的 data（交给 `sendRaw({ msg_type:'interactive', card })`）。
 */
export function sessionPickerCard({ sessions, titlePrefix = 'DSH', currentSessionId = '' } = {}) {
  const list = (Array.isArray(sessions) ? sessions : []).slice(0, SESSION_PICK_LIMIT)
  if (list.length === 0) {
    return {
      config: { wide_screen_mode: true },
      header: { template: 'grey', title: { tag: 'plain_text', content: `${titlePrefix} · 🗂 历史对话` } },
      elements: [{ tag: 'div', text: { tag: 'lark_md', content: '现在还没有别的会话。直接在飞书发指令会自动落到最近的会话。' } }],
    }
  }
  const buttons = list.map((item, index) => {
    // 没有标题的会话（比如空会话）别甩一串 id 给用户看
    const raw = String(item.label ?? '').trim()
    const label = raw !== '' ? clip(raw, 16) : `未命名 · ${String(item.id ?? '').slice(-4)}`
    return {
      tag: 'button',
      text: { tag: 'plain_text', content: `${index + 1}. ${label}` },
      // 当前会话标成蓝色高亮，一眼看出「现在发消息是给它」
      type: normalizeSessionIdSafe(item.id) === normalizeSessionIdSafe(currentSessionId) ? 'primary' : 'default',
      value: { kind: 'session', action: 'pick', sessionId: item.id },
    }
  })
  return {
    config: { wide_screen_mode: true, update_multi: true },
    header: { template: 'blue', title: { tag: 'plain_text', content: `${titlePrefix} · 🗂 历史对话` } },
    elements: [
      { tag: 'div', text: { tag: 'lark_md', content: '**选一个会话**：点完就切过去，之后你在飞书发的普通消息都发给它（跟 `@标题 内容` 一个效果）。' } },
      ...rowsOf(buttons),
      { tag: 'note', elements: [{ tag: 'plain_text', content: '蓝色 = 现在正在用的那个。想换回来再点一次这条卡片就行。' }] },
    ],
  }
}

/** 只用于比较 id 的宽松归一化（`session-x` 与 `x` 视为同一个）。 */
function normalizeSessionIdSafe(id) {
  const value = String(id ?? '')
  return value.startsWith('session-') ? value.slice('session-'.length) : value
}

/**
 * 「新开会话」表单卡：标题自己填、分组下拉选、也能顺手新建一个分组。
 *
 * 三个字段都带 `:<sessionId>` 后缀——飞书提交表单时会把**字段名原样回传**，
 * 靠它认出这次提交属于哪张卡（卡片可以一路转发，不能只靠内存里的顺序）。
 * @param options - workspaces / titlePrefix / sessionId（发起这次新建的会话）。
 */
export function newSessionFormCard({ workspaces, titlePrefix = 'DSH', sessionId = '', cardId = '' } = {}) {
  const list = (Array.isArray(workspaces) ? workspaces : [])
    .filter((item) => typeof item?.title === 'string' || typeof item?.path === 'string')
  const suffix = String(sessionId ?? '')
  const cardTag = String(cardId ?? '')
  const groupOptions = [
    { text: { tag: 'plain_text', content: '不分组（跟着当前项目）' }, value: '__none__' },
    ...list.slice(0, 18).map((item) => ({
      text: { tag: 'plain_text', content: clip(item.title || item.path, 30) },
      value: item.id !== undefined && item.id !== '' ? item.id : (item.title || item.path),
    })),
    { text: { tag: 'plain_text', content: '＋ 新建分组（在下面填目录）' }, value: '__new__' },
  ]
  return {
    config: { wide_screen_mode: true, update_multi: true },
    header: { template: 'green', title: { tag: 'plain_text', content: `${titlePrefix} · 🆕 新开会话` } },
    elements: [
      {
        tag: 'form',
        name: `new:${suffix}`,
        elements: [
          {
            tag: 'input',
            name: `title:${suffix}`,
            placeholder: { tag: 'plain_text', content: '会话标题（留空 = 用第一句话）' },
            max_length: 40,
          },
          {
            tag: 'select_static',
            name: `group:${suffix}`,
            placeholder: { tag: 'plain_text', content: '放到哪个分组' },
            options: groupOptions,
          },
          {
            tag: 'input',
            name: `dir:${suffix}`,
            placeholder: { tag: 'plain_text', content: '新分组名（填名字即可，如 周报；也可填绝对路径）' },
            max_length: 240,
          },
          {
            tag: 'button',
            // 名字里带上卡片 id：提交时能认出「哪一张卡」，从而拦住重复提交
            name: `submit:${suffix}:${cardTag}`,
            text: { tag: 'plain_text', content: '创建会话' },
            type: 'primary',
            form_action_type: 'submit',
            value: { kind: 'session-new-submit', sessionId: suffix, cardId: cardTag },
          },
        ],
      },
      { tag: 'note', elements: [{ tag: 'plain_text', content: '也可以用文本命令：`新建 我的标题 内容`、`新建@分组名 标题 内容`。' }] },
    ],
  }
}

/**
 * 表单提交成功后的结果卡（替换掉那张表单，避免重复提交建出好几个会话）。
 * @param options - title / group / titlePrefix。
 */
export function createdCard({ title = '', group = '', titlePrefix = 'DSH' } = {}) {
  const lines = [`**已创建**：${title || '(未命名)'}`]
  if (group !== '') lines.push(`**分组**：${group}`)
  return {
    config: { wide_screen_mode: true, update_multi: true },
    header: { template: 'green', title: { tag: 'plain_text', content: `${titlePrefix} · ✅ 会话已创建` } },
    elements: [
      { tag: 'div', text: { tag: 'lark_md', content: lines.join('\n') } },
      { tag: 'note', elements: [{ tag: 'plain_text', content: '它现在是当前目标，直接发第一句话就能用。想再建一个，点通知卡片上的「新开会话」。' }] },
    ],
  }
}

/**
 * 「新建到哪个分组」选择卡（老的按钮版，保留给只想要一键选择的场景）。
 * 分组就是 DSH 的工作区。
 * @param options - workspaces（`workspaceInfo().workspaces` 的结果）/ titlePrefix /
 *   sessionId（点按钮时带着它回去——没有运行中的会话时，靠它去索引里借模型和目录）。
 */
export function workspacePickerCard({ workspaces, titlePrefix = 'DSH', sessionId = '' } = {}) {
  const list = (Array.isArray(workspaces) ? workspaces : []).filter((item) => typeof item?.title === 'string' || typeof item?.path === 'string')
  const base = { kind: 'session', action: 'new-here', sessionId }
  const buttons = [
    {
      tag: 'button',
      text: { tag: 'plain_text', content: '不分组（跟着当前项目）' },
      type: 'primary',
      value: { ...base, group: '' },
    },
    ...list.slice(0, SESSION_PICK_LIMIT - 1).map((item) => ({
      tag: 'button',
      text: { tag: 'plain_text', content: clip(item.title || item.path, 16) },
      type: 'default',
      value: { ...base, group: item.title || item.path },
    })),
  ]
  return {
    config: { wide_screen_mode: true, update_multi: true },
    header: { template: 'green', title: { tag: 'plain_text', content: `${titlePrefix} · 🆕 新会话放哪个分组` } },
    elements: [
      { tag: 'div', text: { tag: 'lark_md', content: '**选分组**：新会话会用这个分组的目录当工作目录。建完它就成为当前目标，你接着发的第一句话会直接进去，并变成它的标题。' } },
      ...rowsOf(buttons),
      { tag: 'note', elements: [{ tag: 'plain_text', content: '想自己指定标题：直接发 `新建 我的标题 内容`；指定分组：发 `新建@分组名 标题 内容`。' }] },
    ],
  }
}