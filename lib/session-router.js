/**
 * 多任务路由：在飞书里把一句话发给**指定的那个会话**。
 *
 * 用法（在飞书里发）：
 *   `列表`               → 回一份编号清单（只列正在跑的会话）
 *   `2 帮我看下日志`      → 交给清单里的第 2 个
 *   `#2 帮我看下日志`     → 同上（带井号更清楚）
 *
 * 编号只在最近的清单快照里有效（默认 10 分钟），过期就重新发「列表」——
 * 因为会话会开开关关，编号必须绑定到发清单那一刻的顺序。
 *
 * 本模块只做解析与格式化，不碰 DSH 服务，方便单测。
 *
 * @module dsh-feishu-notify/session-router
 */

/** 请求清单的命令（中英文都认）。 */
const LIST_COMMANDS = new Set(['列表', '会话', '会话列表', 'ls', 'list', '/list', '/sessions', 'sessions'])

/** 要帮助的命令。 */
const HELP_COMMANDS = new Set(['帮助', 'help', '/help', '?', '？', '用法', '说明'])

/** `@最近` 这类别名：指向最近一次收到指令的会话。 */
const RECENT_ALIASES = new Set(['最近', '最近一个', '上一个', '上次', '刚才', 'last', 'recent'])

/** 控制命令：中断当前轮。 */
const STOP_COMMANDS = new Set(['停止', '停', '中断', '打住', 'stop', 'cancel', 'abort'])

/** 控制命令：看状态。 */
const STATUS_COMMANDS = new Set(['状态', '进度', '在干嘛', 'status', 'state'])

/** 控制命令：解除粘性目标。 */
const RELEASE_COMMANDS = new Set(['放开', '取消默认', '不粘了', 'release'])

/** 新建会话的命令前缀词。 */
const CREATE_WORDS = ['新建', '新会话', '开一个', '开个', 'new', 'create']

/**
 * 解析「新建」命令：`新建[@分组] [标题] [指令]`。
 *
 * - `新建` → 开一个没标题的会话
 * - `新建 前端日报` → 标题设为「前端日报」
 * - `新建 前端日报 帮我看下构建` → 建完直接投第一条指令
 * - `新建@灵畿 前端日报 跑测试` → 建在「灵畿」那个工作区的目录下（自动归到该组）
 *
 * @param text - 指令正文。
 * @returns `{ group, title, text }` 或 undefined（不是新建命令）。
 *   注意 `group` 为空串表示没指定分组。
 */
export function parseCreate(text) {
  if (typeof text !== 'string') return undefined
  const value = text.trim()
  if (value === '') return undefined
  const lower = value.toLowerCase()

  // 先认「新建@分组」：@ 与分组名之间允许空格，也认全角＠
  const grouped = value.match(/^(?:新建|新会话|new|create)\s*[@＠]\s*([^\s]+)\s*([\s\S]*)$/i)
  if (grouped !== null) {
    return { group: grouped[1], ...splitTitleAndText(grouped[2].trim()) }
  }

  const word = CREATE_WORDS.find((item) => lower === item || lower.startsWith(`${item} `) || lower.startsWith(`${item}　`))
  if (word === undefined) return undefined
  const rest = value.slice(word.length).trim()
  if (rest === '') return { group: '', title: '', text: '' }
  return { group: '', ...splitTitleAndText(rest) }
}

/**
 * 把「标题 指令」拆开：第一个空格前是标题，其余是内容。
 * @param rest - 去掉命令词与分组后的剩余文本。
 * @returns `{ title, text }`。
 */
function splitTitleAndText(rest) {
  const match = rest.match(/^(\S+)\s+([\s\S]+)$/)
  if (match === null) return { title: rest, text: '' }
  return { title: match[1], text: match[2].trim() }
}

/**
 * 判断一句话看起来像不像「新建」（用来给出用法提示，而不是把它当普通指令乱投）。
 * @param text - 指令正文。
 * @returns true 表示以新建命令词开头。
 */
export function looksLikeCreate(text) {
  if (typeof text !== 'string') return false
  const value = text.trim().toLowerCase()
  return /^(新建|新会话|new|create)(\s|$|[@＠])/.test(value)
}

/**
 * 把「新建会话」的结果说成人话。
 * @param options - title / id / sent（是否已经投递了第一条指令）。
 * @returns 纯文本。
 */
export function formatCreated({ title, id, sent } = {}) {
  const name = typeof title === 'string' && title !== '' ? `「${title}」` : '新会话'
  const shortId = typeof id === 'string' && id !== '' ? `（#${id.slice(-4)}）` : ''
  const tail = sent === true ? '，第一条指令已投进去' : '，等你发第一条指令'
  return `🆕 已创建${name}${shortId}${tail}\n之后可以直接「@${title !== undefined && title !== '' ? title : '它的标题'} 内容」，或发「列表」挑编号。`
}

/**
 * 解析控制命令（可单独发，也可以跟在 `@标题` 后面）。
 * @param text - 指令正文。
 * @returns `{ kind: 'stop' }` / `{ kind: 'status' }` / undefined。
 */
export function parseControl(text) {
  if (typeof text !== 'string') return undefined
  const value = text.trim().toLowerCase()
  if (value === '') return undefined
  if (STOP_COMMANDS.has(value)) return { kind: 'stop' }
  if (STATUS_COMMANDS.has(value)) return { kind: 'status' }
  if (RELEASE_COMMANDS.has(value)) return { kind: 'release' }
  return undefined
}

/**
 * 把会话状态渲染成飞书里能看的文本。
 * @param sessions - `[{ id, label, status, live }]`。
 * @param options - currentId（当前默认目标）/ lastRoutedId / lastRoutedAt。
 * @returns 纯文本。
 */
export function formatStatus(sessions, { currentId, lastRoutedId, lastRoutedAt } = {}) {
  const list = Array.isArray(sessions) ? sessions : []
  if (list.length === 0) return '现在没有可用的会话。'
  const running = list.filter((item) => item.live === true)
  const lines = [`会话状态（${running.length} 个在运行 / 共 ${list.length} 个可选）`]
  list.slice(0, 8).forEach((item, index) => {
    const label = item.label !== undefined && item.label !== '' ? item.label : item.id.slice(-6)
    const state = item.live === true ? (item.status !== undefined && item.status !== '' ? item.status : '运行中') : '未运行'
    const marks = []
    if (item.id === currentId) marks.push('默认')
    if (item.id === lastRoutedId) marks.push('最近收到指令')
    lines.push(`${index + 1}. ${label} — ${state}${marks.length > 0 ? `（${marks.join('、')}）` : ''}`)
  })
  if (typeof lastRoutedAt === 'number' && lastRoutedAt > 0) {
    const minutes = Math.max(0, Math.round((Date.now() - lastRoutedAt) / 60000))
    lines.push('', `最近一次投递：${minutes < 1 ? '刚刚' : `${minutes} 分钟前`}`)
  }
  return lines.join('\n')
}

/** 编号前缀：`2 xxx` 或 `#2 xxx`。 */
const ROUTE_PATTERN = /^(?:#|＃)?(\d{1,2})[\s、.。:：]+([\s\S]+)$/

/**
 * 解析一条飞书消息的意图。
 * @param text - 已去掉指令前缀的正文。
 * @returns `{ kind: 'list' }` / `{ kind: 'route', index, text }` / undefined。
 */
export function parseRoute(text) {
  if (typeof text !== 'string') return undefined
  const value = text.trim()
  if (value === '') return undefined
  if (LIST_COMMANDS.has(value.toLowerCase())) return { kind: 'list' }
  if (HELP_COMMANDS.has(value.toLowerCase())) return { kind: 'help' }
  const match = value.match(ROUTE_PATTERN)
  if (match === null) return undefined
  const index = Number(match[1])
  const rest = match[2].trim()
  if (!Number.isFinite(index) || index < 1 || rest === '') return undefined
  return { kind: 'route', index, text: rest }
}

/**
 * 解析 `@标题 内容`（标题里可能有空格，所以按已知标题做**最长前缀匹配**）。
 *
 * @param text - 已去掉指令前缀的正文。
 * @param labels - 已知会话标题列表。
 * @returns `{ label, text, matched }`：
 *   `matched: true` 表示标题命中已知会话；false 表示 @ 后面那串不认识（会回候选）。
 */
export function parseAtCommand(text, labels) {
  if (typeof text !== 'string') return undefined
  const value = text.trim()
  if (!value.startsWith('@') && !value.startsWith('＠')) return undefined
  const body = value.slice(1)
  if (body.trim() === '') return undefined

  const known = (Array.isArray(labels) ? labels : []).filter((item) => typeof item === 'string' && item !== '')
  // 长标题优先，避免「日报」抢了「前端日报」的前缀
  for (const label of [...known].sort((a, b) => b.length - a.length)) {
    if (!body.startsWith(label)) continue
    const rest = body.slice(label.length)
    if (rest !== '' && !/^\s/.test(rest)) continue
    return { label, text: rest.trim(), matched: true }
  }

  const fallback = body.match(/^(\S+)\s*([\s\S]*)$/)
  if (fallback === null) return undefined
  const word = fallback[1]
  const rest = (fallback[2] ?? '').trim()
  // 「最近 / 上一个」这类别名：不想记标题时的退路
  if (RECENT_ALIASES.has(word.toLowerCase())) {
    return { label: word, text: rest, matched: true, alias: 'recent' }
  }
  return { label: word, text: rest, matched: false }
}

/**
 * 按标题找会话：精确 → 开头 → 包含；返回全部命中，调用方决定是投递还是让用户挑。
 * @param sessions - `[{ id, label }]`。
 * @param label - 用户写的标题。
 * @returns 命中的会话数组（可能为空）。
 */
export function matchByLabel(sessions, label) {
  const list = Array.isArray(sessions) ? sessions : []
  const wanted = String(label ?? '').trim().toLowerCase()
  if (wanted === '') return []
  const withLabel = list.filter((item) => typeof item?.label === 'string' && item.label.trim() !== '')
  const exact = withLabel.filter((item) => item.label.trim().toLowerCase() === wanted)
  if (exact.length > 0) return exact
  // 没有精确命中时，前缀和包含都算候选——多出来的让用户自己挑，不替他们猜
  const prefix = withLabel.filter((item) => item.label.trim().toLowerCase().startsWith(wanted))
  const contains = withLabel.filter((item) => {
    const text = item.label.trim().toLowerCase()
    return !text.startsWith(wanted) && text.includes(wanted)
  })
  return [...prefix, ...contains]
}

/**
 * 把会话列表渲染成飞书里能看的清单。
 * @param sessions - `[{ id, label, status }]`。
 * @returns 纯文本（可直接当消息正文）。
 */
export function formatSessionList(sessions) {
  const list = Array.isArray(sessions) ? sessions : []
  if (list.length === 0) return '现在没有正在运行的会话。'
  const lines = ['可指定的会话（回复「编号 + 内容」即可指定）：']
  list.forEach((session, index) => {
    const label = session.label !== undefined && session.label !== '' ? session.label : session.id.slice(-6)
    const state = session.live === false
      ? '（未运行，会尝试唤醒）'
      : session.status !== undefined && session.status !== ''
        ? `（${session.status}）`
        : ''
    const hint = session.hint !== undefined && session.hint !== '' ? ` · ${session.hint}` : ''
    lines.push(`${index + 1}. ${label}${state}${hint}`)
  })
  lines.push('', '例：`2 帮我看下构建日志`')
  return lines.join('\n')
}

/**
 * 解析改名命令：`改名 新标题` / `重命名 新标题` / `rename 新标题`。
 *
 * 为什么需要：会话标题是 DSH 的起名模型按第一句话生成的，像「嗯嗯」「好的」这种
 * 超短内容经常被起成英文（实测出现过 "Greeting" / "Casual acknowledgement"）。
 * 要求「改名」后面必须有空白，避免把「改名的事情怎么办」这种普通句子当成命令。
 * @param text - 指令正文。
 * @returns `{ title }` 或 undefined。
 */
export function parseRename(text) {
  if (typeof text !== 'string') return undefined
  const match = text.trim().match(/^(?:改名|重命名|rename)\s+(.{1,40})$/i)
  if (match === null) return undefined
  const title = match[1].trim()
  return title === '' ? undefined : { title }
}

/**
 * 解析「归到哪个分组」命令：`分组 日常` / `归组 日常`。
 *
 * 用途：DSH 的分组是显式成员关系，插件建的历史会话可能落在「未分组」，
 * 用这条命令把当前会话挂到指定工作区。同样要求命令后带空格。
 * @param text - 指令正文。
 * @returns `{ group }` 或 undefined。
 */
export function parseGroupCommand(text) {
  if (typeof text !== 'string') return undefined
  const match = text.trim().match(/^(?:分组|归组)\s+(.{1,30})$/i)
  if (match === null) return undefined
  const group = match[1].trim()
  return group === '' ? undefined : { group }
}

/**
 * 解析归档命令：`归档` / `归档会话` / `归档 标题或编号`。
 * @param text - 指令正文。
 * @returns `{ target }`（target 为空 = 当前会话）或 undefined。
 */
export function parseArchive(text) {
  if (typeof text !== 'string') return undefined
  const match = text.trim().match(/^(?:归档|归档会话|会话归档)(?:\s+(.{1,40}))?$/i)
  if (match === null) return undefined
  return { target: (match[1] ?? '').trim() }
}

/**
 * 解析恢复命令：`恢复 91f7` / `恢复 飞书`。
 * 归档后的会话不在常规清单里，所以要靠 id 后几位或标题找。
 * @param text - 指令正文。
 * @returns `{ target }` 或 undefined。
 */
export function parseUnarchive(text) {
  if (typeof text !== 'string') return undefined
  const match = text.trim().match(/^(?:恢复|取消归档|还原)(?:\s+(.{1,40}))?$/i)
  if (match === null) return undefined
  return { target: (match[1] ?? '').trim() }
}

/**
 * 飞书里的「帮助」回执：一份能照着做的用法说明。
 * @param options - maxPerMinute（限流，用于提示）/ prefix（指令前缀，可选）。
 * @returns 纯文本。
 */
export function formatHelp({ maxPerMinute, prefix } = {}) {
  const lines = [
    'DSH 飞书插件 · 能用的全部指令',
    '',
    '【发指令】',
    '· 直接发一句话 → 交给「当前目标会话」',
    '· `@标题 内容` → 按会话标题直接交给它（不用先要编号）',
    '· `@最近 内容` → 交给上次投递过的会话（也认 @上一个 / @上次 / @刚才）',
    '· `列表` → 拿一份会话编号清单（编号 10 分钟内有效）',
    '· `2 内容` → 只交给清单里第 2 个会话',
    '· `放开` → 解除「粘住上次那个会话」，回到最近的会话',
    '',
    '【新建会话】',
    '· 点通知卡片上的「新开会话」→ 表单里填标题、选分组（还能顺手新建分组）',
    '· `新建 标题` → 建一个空会话',
    '· `新建 标题 内容` → 建完直接把第一条指令投进去',
    '· `新建@分组名 标题 内容` → 建在指定分组的目录里',
    '',
    '【会话管理】',
    '· `状态` → 看各会话在跑还是空闲',
    '· `停止` → 中断当前这一轮（也能 `@标题 停止`）',
    '· `改名 新标题` → 改当前会话的标题（自动起名是英文时用这个）',
    '· `分组 日常` → 把当前会话挂到指定分组（侧栏不再显示未分组）',
    '· `归档` → 把当前会话收进归档（可恢复）；也能 `归档 91f7` 指定一个',
    '· `恢复 91f7` → 把归档里的会话捞回来（按 id 后 4 位或标题）',
    '',
    '【处理器】',
    '· 需要你批准时：点卡片上的「允许一次 / 拒绝」，或直接回「允许」「拒绝」',
    '· Agent 提问时：点按钮，或回选项编号（多选回 `1 3`），也可以直接写一段自定义回答',
    '',
    '【卡片按钮】',
    '· 每条通知底部：`重试` `继续` `历史对话` `新开会话` `归档`',
    '· 「历史对话」会发一张选择卡，点哪个就切到哪个会话',
    '· 同一个按钮点第二次会被忽略（每条通知只认一次）',
    '',
    '【其他】',
    '· `帮助` → 就是这一份说明',
  ]
  if (typeof prefix === 'string' && prefix !== '') lines.push('', `· 当前还要带前缀：${prefix} 列表`)
  if (typeof maxPerMinute === 'number' && maxPerMinute > 0) lines.push(`· 限流：每分钟最多 ${maxPerMinute} 条`)
  return lines.join('\n')
}

/**
 * 按编号在清单里取会话。
 * @param sessions - 当时的清单。
 * @param index - 1 起的编号。
 * @returns 会话对象或 undefined。
 */
export function resolveRoute(sessions, index) {
  const list = Array.isArray(sessions) ? sessions : []
  if (!Number.isFinite(index) || index < 1) return undefined
  return list[index - 1]
}

/**
 * 清单快照：记住「发清单那一刻」的顺序，10 分钟内有效。
 * @param options - ttlMs / now。
 */
export function createSessionRoster({ ttlMs = 10 * 60_000, now = () => Date.now() } = {}) {
  let snapshot
  return {
    /** 记下刚发出去的清单。 */
    remember(sessions) {
      snapshot = { sessions: Array.isArray(sessions) ? sessions.slice() : [], at: now() }
      return snapshot.sessions.length
    },
    /** 取回仍然有效的清单（过期返回 undefined）。 */
    current() {
      if (snapshot === undefined) return undefined
      if (now() - snapshot.at > ttlMs) return undefined
      return snapshot.sessions
    },
    /** 按编号取会话。 */
    pick(index) {
      const sessions = this.current()
      if (sessions === undefined) return undefined
      return resolveRoute(sessions, index)
    },
    /** 清空（卸载时）。 */
    clear() {
      snapshot = undefined
    },
  }
}