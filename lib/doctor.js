/**
 * 一键诊断：把「配错了但没反应」变成一张明确的清单。
 *
 * 飞书这边最常见的坑是**权限少勾一个**或**事件没订阅**，表现却都一样：
 * 飞书里发消息没反应，或者卡片发不出去，日志里只有 `99991672`。
 * 本模块按链路顺序逐项探测，每项给出 ok / warn / fail 和一句人话解释。
 *
 * 纯逻辑（可注入 fetch）放在这里，命令行外壳在 `scripts/doctor.mjs`。
 *
 * @module dsh-feishu-notify/doctor
 */
import fs from 'node:fs'
import path from 'node:path'
import { tenantToken, fetchBotInfo, sendRaw } from './channels/feishu.js'
import { listBotChats, getBotChat, describeChatsError } from './chats.js'

/** 飞书错误码 → 人话 + 去哪补。 */
const CODE_HINTS = {
  99991672: '应用缺权限：去开放平台「权限管理」勾上对应项，然后**发布版本**',
  99991663: '应用没开通机器人能力，或权限未发布',
  230002: '机器人不在这个会话里：换私聊或把机器人拉进群',
  230006: '会话不存在或机器人无权访问',
  19024: '群自定义机器人开启了「自定义关键词」，把 titlePrefix 改成那个关键词',
  200671: '卡片按钮回调没生效：开放平台要**单独订阅** card.action.trigger',
}

/**
 * 把一条错误翻译成人话。
 * @param error - 错误对象或字符串。
 * @returns 提示文本。
 */
export function explainError(error) {
  const text = String(error?.message ?? error ?? '')
  for (const [code, hint] of Object.entries(CODE_HINTS)) {
    if (text.includes(code)) return `${hint}（${text.slice(0, 120)}）`
  }
  return text.slice(0, 200)
}

/**
 * 跑一遍诊断。
 * @param options - config（已解析）/ fetchImpl / sendTest（真的发一条）/ sdkPath / logFile。
 * @returns `{ ok, checks }`，check = `{ id, level, title, detail }`。
 */
export async function runDoctor({ config, fetchImpl, sendTest = false, profileChatIds } = {}) {
  const checks = []
  const add = (id, level, title, detail) => checks.push({ id, level, title, detail: detail ?? '' })
  const channel = config?.channels?.feishu ?? {}

  // ① 配置
  if (channel.enabled !== true) {
    add('config.enabled', 'fail', '飞书渠道没启用', '配置页打开「启用」或 channel.enabled: true')
  } else {
    add('config.enabled', 'ok', '飞书渠道已启用')
  }
  if (channel.appId === '' || channel.appSecret === '') {
    add('config.credentials', 'fail', '缺少 App ID / App Secret', '写进 ~/.dsh/dsh-feishu-notify.env：DSH_NOTIFY_FEISHU_APP_ID / _APP_SECRET')
    return { ok: false, checks }
  }
  add('config.credentials', 'ok', 'App ID / App Secret 已提供', channel.appId)

  // ② 能不能换 token
  let tokenOk = false
  try {
    await tenantToken(channel.appId, channel.appSecret, fetchImpl)
    tokenOk = true
    add('api.token', 'ok', '能拿到 tenant_access_token', 'App ID / Secret 有效')
  } catch (error) {
    add('api.token', 'fail', '拿不到 tenant_access_token', explainError(error))
    return { ok: false, checks }
  }

  // ③ 机器人身份
  let botOpenId = ''
  try {
    const bot = await fetchBotInfo({ appId: channel.appId, appSecret: channel.appSecret, fetchImpl })
    botOpenId = bot.openId
    add('api.bot', 'ok', `机器人身份：${bot.name || '(无名)'}`, bot.openId || '没返回 open_id')
  } catch (error) {
    add('api.bot', 'warn', '读不到机器人信息', explainError(error))
  }

  // ④ 会话目录（顺带验证 im:chat:readonly）
  let chatCount = 0
  try {
    const result = await listBotChats({ appId: channel.appId, appSecret: channel.appSecret, fetchImpl })
    chatCount = result.chats.length
    add('api.chats', 'ok', `能读会话目录（${chatCount} 个群）`, result.complete ? '' : '群很多，只读到一部分')
  } catch (error) {
    add('api.chats', 'warn', '读不到会话目录', `${explainError(error)}。只影响「配置页里挑群」，通知仍可发`)
  }

  // ⑤ 目标会话（`.env` 里的 + profile patch 里的，两处都要看）
  const patchChatIds = Array.isArray(profileChatIds) ? profileChatIds : []
  const targets = [...new Set([...(channel.receiveChatIds ?? []), ...patchChatIds])]
  if (targets.length === 0) {
    add('config.targets', 'fail', '没有配置接收会话', '配置页「通知发到哪个会话」里选一个，或填 chat_id')
  } else {
    for (const chatId of targets) {
      try {
        const chat = await getBotChat({ appId: channel.appId, appSecret: channel.appSecret, chatId, fetchImpl })
        add(`chat.${chatId}`, 'ok', `会话可达：${chat.name || chatId}`, chat.kind === 'p2p' ? '单聊' : '群聊')
      } catch (error) {
        add(`chat.${chatId}`, 'fail', `会话不可达：${chatId}`, explainError(error))
      }
    }
  }

  // ⑥ 插件侧的接收配置（不发请求，只看配置）
  const inbound = config?.inbound ?? {}
  if (inbound.enabled !== true) {
    add('inbound.enabled', 'warn', '接收指令没开（只发通知）', '要双向就把「启用接收」打开')
  } else {
    add('inbound.enabled', 'ok', `接收指令已开（${inbound.mode === 'ws' ? '长连接' : '公网回调'}）`, inbound.requirePrefix === false ? '直发模式' : `前缀 ${inbound.commandPrefix}`)
  }

  // ⑦ 长连接 SDK
  const sdkPresent = sdkCandidates().some((file) => fs.existsSync(file))
  if (inbound.mode === 'ws' && inbound.enabled === true) {
    if (sdkPresent) add('sdk.ws', 'ok', '长连接 SDK 已安装')
    else add('sdk.ws', 'fail', '缺飞书 SDK，长连接起不来', 'npm i @larksuiteoapi/node-sdk（装到 tools/sdk 或插件根目录）')
  } else {
    add('sdk.ws', 'ok', '长连接不需要（未启用 ws 接收）')
  }

  // ⑧ 权限探针：只有真的发一条才能确认「能发」
  if (sendTest) {
    if (targets.length === 0) {
      add('api.send', 'fail', '跳过发送测试：没有目标会话')
    } else {
      const results = await sendRaw(channel, { msg_type: 'text', content: { text: 'DSH 体检：这条能到，就说明发送链路通了。' } }, { chatIds: targets, fetchImpl })
      const failed = results.filter((item) => item.ok !== true)
      if (failed.length === 0) add('api.send', 'ok', '发送测试成功', `已发到 ${targets.length} 个会话，去飞书看看`)
      else add('api.send', 'fail', '发送测试失败', failed.map((item) => explainError(item.error)).join('；'))
    }
  } else {
    add('api.send', 'warn', '没做发送测试', '加 --send 会真的发一条消息，用来确认能发出去')
  }

  // ⑨ 日志可写
  const logFile = config?.logFile ?? ''
  if (logFile !== '') {
    try {
      fs.mkdirSync(path.dirname(logFile), { recursive: true })
      fs.appendFileSync(logFile, '')
      add('log.writable', 'ok', '日志文件可写', logFile)
    } catch (error) {
      add('log.writable', 'warn', '日志文件写不进去', String(error?.message ?? error))
    }
  }

  // 提醒：有些东西 API 查不出来
  add('manual.card', 'warn', '按钮回调要人工确认', '开放平台「事件与回调」里必须**单独订阅** card.action.trigger，否则点按钮没反应（200671）')
  if (inbound.enabled === true) {
    add('manual.events', 'warn', '消息事件要人工确认', '必须订阅 im.message.receive_v1；长连接模式还要在「订阅方式」里选长连接')
  }

  const ok = checks.every((item) => item.level !== 'fail')
  return { ok, checks, botOpenId, chatCount, tokenOk }
}

/** 找飞书 SDK 的候选路径（与 inbound-ws.js 保持一致）。 */
export function sdkCandidates() {
  const base = process.cwd()
  return [
    path.join(base, 'tools', 'sdk', 'node_modules', '@larksuiteoapi', 'node-sdk', 'lib', 'index.js'),
    path.join(base, 'node_modules', '@larksuiteoapi', 'node-sdk', 'lib', 'index.js'),
  ]
}

/**
 * 从 DSH 的 profile patch 里读飞书的会话配置。
 *
 * 为什么需要这个：多数人是**在配置页里点选**的，配置写进
 * `~/.dsh/profiles/<name>/cordis.patch.yml`，而 `.env` 里只有密钥。
 * 体检如果只看 `.env`，就会误报「没有配置接收会话」。
 *
 * 不引入 YAML 依赖，只按缩进抓 `receiveChatIds` 这一项：
 * 支持块列表与行内数组两种写法。
 * @param file - patch 文件路径。
 * @returns `{ receiveChatIds, enabled }`；读不到就返回空。
 */
export function readProfileChatIds(file) {
  const empty = { receiveChatIds: [], enabled: undefined }
  if (typeof file !== 'string' || file === '') return empty
  let text
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch {
    return empty
  }
  const lines = text.split(/\r?\n/)
  // profile 里可能有两段 feishu-notify：`insert:` 里负责挂载的（只有 name），
  // 以及顶层的配置覆盖段。所以要把**所有**匹配到的段都扫一遍再合并。
  const starts = []
  lines.forEach((line, index) => {
    if (/^\s*-\s*id:\s*['"]?feishu-notify/.test(line)) starts.push(index)
  })
  if (starts.length === 0) return empty

  const receiveChatIds = []
  let enabled
  for (const start of starts) {
    let end = lines.length
    for (let index = start + 1; index < lines.length; index += 1) {
      if (/^-\s*(id|insert):/.test(lines[index])) { end = index; break }
    }
    const parsed = parseBlock(lines.slice(start, end))
    for (const id of parsed.receiveChatIds) {
      if (!receiveChatIds.includes(id)) receiveChatIds.push(id)
    }
    if (parsed.enabled !== undefined) enabled = parsed.enabled
  }
  return { receiveChatIds, enabled }
}

/** 从一个 feishu-notify 段落里抠出 receiveChatIds / enabled。 */
function parseBlock(block) {
  const receiveChatIds = []
  let enabled
  let collecting = false
  let baseIndent = 0
  for (const line of block) {
    const inline = line.match(/^\s*receiveChatIds:\s*\[(.*)\]\s*$/)
    if (inline !== null) {
      for (const item of inline[1].split(',')) {
        const value = item.trim().replace(/^['"]|['"]$/g, '')
        if (value !== '') receiveChatIds.push(value)
      }
      collecting = false
      continue
    }
    const head = line.match(/^(\s*)receiveChatIds:\s*$/)
    if (head !== null) {
      collecting = true
      baseIndent = head[1].length
      continue
    }
    if (collecting) {
      const item = line.match(/^(\s*)-\s*['"]?([^'"\s]+)['"]?\s*$/)
      if (item !== null && item[1].length > baseIndent) {
        receiveChatIds.push(item[2])
        continue
      }
      if (line.trim() !== '') collecting = false
    }
    const flag = line.match(/^\s*enabled:\s*(true|false)/)
    if (flag !== null) enabled = flag[1] === 'true'
  }
  return { receiveChatIds, enabled }
}

/**
 * 找当前计算机上的 profile patch 文件（取最近修改的那个）。
 * @param home - DSH_HOME。
 * @returns 文件路径或空串。
 */
export function findProfilePatch(home) {
  if (typeof home !== 'string' || home === '') return ''
  const profiles = path.join(home, 'profiles')
  let names
  try {
    names = fs.readdirSync(profiles)
  } catch {
    return ''
  }
  const candidates = names
    .map((name) => path.join(profiles, name, 'cordis.patch.yml'))
    .filter((file) => fs.existsSync(file))
    .map((file) => ({ file, mtime: fs.statSync(file).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime)
  return candidates[0]?.file ?? ''
}