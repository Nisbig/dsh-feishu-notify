/**
 * 从代码生成 `docs/config-reference.md`，避免文档与字段/环境变量脱节。
 *
 * 用法：
 *   node scripts/gen-docs.mjs          # 重写文档
 *   npm test                           # 会校验文档是否与代码同步
 *
 * 真源是 `lib/config.js`（CHANNEL_DEFS / DEFAULTS / EVENT_KINDS）与 `lib/env.js`（ENV_BINDINGS），
 * 所以新增渠道字段或环境变量后，跑一次这个脚本即可。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { CHANNEL_DEFS, DEFAULTS, EVENT_KINDS } from '../lib/config.js'
import { ENV_BINDINGS, ENV_PREFIX } from '../lib/env.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.join(here, '..')
export const OUTPUT = path.join(ROOT, 'docs', 'config-reference.md')

/** 字段类型 → 中文。 */
const TYPE_LABEL = {
  text: '字符串',
  password: '密钥',
  number: '数字',
  list: '列表',
  chats: '会话列表',
  boolean: '布尔',
}

/** DEFAULTS 里不在 channels / inbound 下的键（全局行为）。 */
const GLOBAL_KEYS = Object.keys(DEFAULTS).filter((key) => key !== 'channels' && key !== 'inbound' && key !== 'interactive' && key !== 'ui' && key !== 'content')

/** 全局字段的中文说明（生成文档用；新增字段忘了写这里会被测试揪出来）。 */
const GLOBAL_NOTES = {
  events: '哪些 `turn/end` 原因要推送（见下方枚举）',
  notifyApprovals: '工具授权请求时推一条 `🔐 等待你确认`',
  notifyUserQuestions: 'Agent 调 `ask_user_question` 时推 `❓ 等待你回答`',
  notifyGoalBlocked: '目标进入 `blocked` 时推 `⛔ 目标受阻`',
  notifySubagents: '是否也通知子 agent 的轮次',
  cardButtons: '通知卡片底部是否带按钮（重试 / 继续 / 历史对话 / 新开会话）；关掉 = 纯通知卡片',
  minDurationMs: '短于该毫秒数的轮次不推送',
  actionGraceMs: '「需要你处理」的宽限期：这么快就有结果就不再打扰',
  format: '`card` 富文本 / `text` 纯文本',
  includeDetails: '`false` = 精简正文（省掉耗时 / 工具次数 / 时间 / 目录）',
  maxChars: '最终回答长度，`0` = 完整不截断（硬上限 20000）',
  titlePrefix: '标题前缀；平台开了「自定义关键词」时设成那个词',
  timeoutMs: '单次请求超时（毫秒）',
  uiPrefix: '配置页路由前缀',
  logFile: '可选日志文件；页面始终保留最近 200 条',
}

/** inbound 字段的中文说明。 */
const INBOUND_NOTES = {
  enabled: '总闸；关掉时回调端点直接 404',
  mode: '`ws` 长连接（无需公网）/ `webhook` 公网地址回调',
  dryRun: '只校验 + 记日志 + 回执，不真的执行',
  requirePrefix: '`false` = 直发模式：白名单会话说什么都当指令',
  allowedChatIds: '允许下指令的会话；空 = 拒绝一切',
  allowedUserIds: '允许下指令的用户 `open_id`；空 = 不限发送者',
  commandPrefix: '指令前缀，默认 `#dsh`',
  maxPerMinute: '每个会话独立的 60 秒窗口；`0` = 不限制，最大 600',
  sessionId: '指令交给哪个会话；空 = 最近一个根会话',
  requireMentionInGroups: '群里要 @ 机器人才响应（私聊永远不需要）；关掉则群里任何消息都处理',
  stickyTarget: '普通消息发给「上次显式指定的会话」（`@标题` / 编号 / 新建）；关掉则退回「最近的根会话」',
}

/** 「在飞书里直接批准」字段的中文说明。 */
const INTERACTIVE_NOTES = {
  enabled: '总闸；打开后工具审批会发成带按钮的卡片（等于把执行权限交给飞书侧）',
  timeoutMs: '等多久；超时自动交回 GUI，不会卡住 agent（5 秒 ~ 10 分钟）',
  allowFromUsers: '允许点按钮 / 回复的人 `open_id`；空 = 回退到 `inbound.allowedUserIds`',
  cardTransport: '卡片回调来源：`ws` 长连接（默认，无需公网）/ `webhook` 复用回调地址',
  dualQuestions: '提问是否双通道：电脑弹窗照常出现，飞书卡片也发，谁先答谁生效（审批没有对应接口，只能单通道）',
}

/** 配置页显示范围的中文说明。 */
const UI_NOTES = {
  focusChannels: '配置页只显示这些渠道（`[]` = 全部显示）。功能都在，只是不摆出来',
}

/** 「推送内容」各字段的中文说明。 */
const CONTENT_NOTES = {
  project: '标题里的项目名',
  prompt: '你这次的任务描述',
  answer: '最终回答正文（长度受 `maxChars` 限制）',
  tools: '本轮工具调用次数',
  duration: '本轮耗时',
  time: '结束时间',
  session: '页脚里的 session id 与工作目录',
  reasoning: '**思考过程**（reasoning / thinking）。默认关闭：又长又没信息量',
}

/** 把默认值渲染成适合表格的短文本。 */
function formatDefault(value) {
  if (value === undefined) return '—'
  if (Array.isArray(value)) return value.length === 0 ? '`[]`' : `\`[${value.join(', ')}]\``
  if (typeof value === 'string') return value === '' ? "`''`" : `\`${value}\``
  if (typeof value === 'number') return `\`${value}\``
  if (typeof value === 'boolean') return `\`${value}\``
  return `\`${String(value)}\``
}

/** 环境变量映射：`channels.feishu.webhook` → `DSH_NOTIFY_FEISHU_WEBHOOKS`。 */
function envFor(scope) {
  const binding = ENV_BINDINGS.find((item) => {
    if (scope.channel !== undefined) return item.channel === scope.channel && item.field === scope.field
    if (scope.inbound !== undefined) return item.inbound === scope.inbound
    if (scope.interactive !== undefined) return item.interactive === scope.interactive
    if (scope.ui !== undefined) return item.ui === scope.ui
    if (scope.content !== undefined) return item.content === scope.content
    return item.global === scope.global
  })
  return binding === undefined ? '' : `\`${binding.name}\``
}

/**
 * 生成整份文档（导出的原因：测试要拿它和磁盘上的文件比对）。
 * @returns 以换行结尾的 Markdown 文本。
 */
export function renderConfigReference() {
  const lines = []
  lines.push('<!-- 本文件由 scripts/gen-docs.mjs 自动生成，请勿手改。改完代码运行 `npm run docs`。 -->')
  lines.push('')
  lines.push('# 配置项参考')
  lines.push('')
  lines.push('三种落地方式，优先级从高到低：')
  lines.push('')
  lines.push('1. **环境变量**（`process.env`，或 `.env` 文件里的 `DSH_NOTIFY_*`）——会接管同名字段，配置页里显示 `.env` 徽标并锁定，保存时**不会**写回 YAML；')
  lines.push('2. **配置页**（`/plugins/feishu-notify`）——保存进 profile 的 `cordis.patch.yml`，HMR 即时生效；')
  lines.push('3. **手工改** `~/.dsh/profiles/<profile>/cordis.patch.yml` 里 `id: feishu-notify` 的 `config`。')
  lines.push('')
  lines.push(`每个渠道都有独立的 \`enabled\` 开关；开了开关但没填地址的渠道会被跳过（日志 \`已启用但未配置\`），不影响其他渠道。`)
  lines.push('')
  lines.push('## 渠道')
  lines.push('')
  for (const def of CHANNEL_DEFS) {
    lines.push(`### \`${def.id}\` · ${def.label}`)
    lines.push('')
    if (def.docs) lines.push(`平台文档：${def.docs}`)
    if (def.docs) lines.push('')
    lines.push('| 字段 | 类型 | 默认值 | 说明 | 环境变量 |')
    lines.push('|---|---|---|---|---|')
    const defaults = DEFAULTS.channels[def.id]
    lines.push(`| \`enabled\` | 布尔 | ${formatDefault(defaults.enabled)} | 启用该渠道 | ${envFor({ channel: def.id, field: 'enabled' })} |`)
    for (const field of def.fields) {
      const note = field.placeholder ? `${field.label}（例：\`${field.placeholder}\`）` : field.label
      lines.push(`| \`${field.key}\` | ${TYPE_LABEL[field.type] ?? field.type} | ${formatDefault(defaults[field.key])} | ${note} | ${envFor({ channel: def.id, field: field.key })} |`)
    }
    if (def.note) {
      lines.push('')
      lines.push(`> ${def.note}`)
    }
    lines.push('')
  }

  lines.push('## 全局行为')
  lines.push('')
  lines.push('| 字段 | 默认值 | 说明 | 环境变量 |')
  lines.push('|---|---|---|---|')
  for (const key of GLOBAL_KEYS) {
    const note = GLOBAL_NOTES[key] ?? '（缺说明，请补 GLOBAL_NOTES）'
    lines.push(`| \`${key}\` | ${formatDefault(DEFAULTS[key])} | ${note} | ${envFor({ global: key })} |`)
  }
  lines.push('')
  lines.push('### `turn/end` 事件枚举')
  lines.push('')
  lines.push(`\`${EVENT_KINDS.join('` / `')}\``)
  lines.push('')
  lines.push('`completed` / `error` / `blocked` 是默认三个；`aborted` / `interrupted` 通常是你主动中断，一般不用勾。')
  lines.push('')

  lines.push('## 接收指令（`inbound`）')
  lines.push('')
  lines.push('| 字段 | 默认值 | 说明 | 环境变量 |')
  lines.push('|---|---|---|---|')
  for (const [key, value] of Object.entries(DEFAULTS.inbound)) {
    const note = INBOUND_NOTES[key] ?? '（缺说明，请补 INBOUND_NOTES）'
    lines.push(`| \`${key}\` | ${formatDefault(value)} | ${note} | ${envFor({ inbound: key })} |`)
  }
  lines.push('')

  lines.push('## 在飞书里直接批准（`interactive`）')
  lines.push('')
  lines.push('打开后，工具审批不再只是「提醒你」，而是发一张带 **允许一次 / 拒绝** 按钮的交互卡片；')
  lines.push('点按钮（或回复「允许 / 拒绝」）就地生效，不用切回电脑。超时自动交回 GUI。')
  lines.push('')
  lines.push('| 字段 | 默认值 | 说明 | 环境变量 |')
  lines.push('|---|---|---|---|')
  for (const [key, value] of Object.entries(DEFAULTS.interactive)) {
    const note = INTERACTIVE_NOTES[key] ?? '（缺说明，请补 INTERACTIVE_NOTES）'
    lines.push(`| \`${key}\` | ${formatDefault(value)} | ${note} | ${envFor({ interactive: key })} |`)
  }
  lines.push('')
  lines.push('> 安全前提：**只应在本机可信任的会话里打开**，并把 `allowFromUsers`（或 `inbound.allowedUserIds`）设成你自己的 `open_id`。')
  lines.push('> 卡片按钮的回调走长连接，因此即使 `inbound.enabled` 为 false，只要 `interactive.enabled` 为 true 也会连一次长连接。')
  lines.push('')

  lines.push('## 配置页显示范围（`ui`）')
  lines.push('')
  lines.push('只影响**页面呈现**，不影响功能。想让配置页暂时只露出飞书，就把它设成 `[feishu]`。')
  lines.push('')
  lines.push('| 字段 | 默认值 | 说明 | 环境变量 |')
  lines.push('|---|---|---|---|')
  for (const [key, value] of Object.entries(DEFAULTS.ui)) {
    const note = UI_NOTES[key] ?? '（缺说明，请补 UI_NOTES）'
    lines.push(`| \`${key}\` | ${formatDefault(value)} | ${note} | ${envFor({ ui: key })} |`)
  }
  lines.push('')
  lines.push('```yaml')
  lines.push('ui:')
  lines.push('  focusChannels: [feishu]   # 只显示飞书；改成 [] 恢复显示全部八个渠道')
  lines.push('```')
  lines.push('')

  lines.push('## 推送内容结构（`content`）')
  lines.push('')
  lines.push('每一项单独开关；想发得更瘦就把用不上的关掉。`includeDetails` 是粗档位，这里是细调。')
  lines.push('')
  lines.push('| 字段 | 默认 | 说明 |')
  lines.push('|---|---|---|')
  for (const [key, value] of Object.entries(DEFAULTS.content)) {
    const note = CONTENT_NOTES[key] ?? '（缺说明，请补 CONTENT_NOTES）'
    lines.push(`| \`${key}\` | ${formatDefault(value)} | ${note} |`)
  }
  lines.push('')
  lines.push('```yaml')
  lines.push('content:')
  lines.push('  reasoning: false   # 不发思考过程（默认）')
  lines.push('  tools: false       # 嫌啰嗦就关掉')
  lines.push('  session: false')
  lines.push('```')
  lines.push('')

  lines.push('## 环境变量全表')
  lines.push('')
  lines.push(`全部以 \`${ENV_PREFIX}\` 开头。读取顺序（前者覆盖后者）：\`process.env\` → \`DSH_NOTIFY_ENV_FILE\` → \`~/.dsh/dsh-feishu-notify.env\` → \`~/.dsh/.env\` → \`<cwd>/.env\`。`)
  lines.push('')
  lines.push('| 变量 | 作用位置 | 类型 |')
  lines.push('|---|---|---|')
  for (const binding of ENV_BINDINGS) {
    const where = binding.channel !== undefined
      ? `\`channels.${binding.channel}.${binding.field}\``
      : binding.inbound !== undefined
        ? `\`inbound.${binding.inbound}\``
        : binding.interactive !== undefined
          ? `\`interactive.${binding.interactive}\``
          : `\`${binding.global}\``
    lines.push(`| \`${binding.name}\` | ${where} | ${TYPE_LABEL[binding.kind] ?? binding.kind} |`)
  }
  lines.push('')
  lines.push('> 「写了地址就等于启用」：只填 `..._WEBHOOKS` / `..._BOT_TOKEN` / `..._HOST` 时会自动把该渠道的 `enabled` 打开；想显式关闭就写 `<渠道>_ENABLED=false`。')
  lines.push('')

  lines.push('## HTTP 端点')
  lines.push('')
  lines.push('| 方法 | 路径 | 用途 |')
  lines.push('|---|---|---|')
  lines.push('| GET | `/plugins/feishu-notify` | 配置页（仅回环地址可访问） |')
  lines.push('| GET | `/plugins/feishu-notify/api/state` | 当前生效配置（密钥只返回「是否已设置」） |')
  lines.push('| GET | `/plugins/feishu-notify/api/chats` | 会话目录；`?refresh=1` 绕过 60 秒缓存 |')
  lines.push('| GET | `/plugins/feishu-notify/api/log` | 最近 200 条发送日志 |')
  lines.push('| GET | `/plugins/feishu-notify/api/env-template` | 下载 `.env` 模板 |')
  lines.push('| POST | `/plugins/feishu-notify/api/save` | 保存配置（需 `x-feishu-notify-token`） |')
  lines.push('| POST | `/plugins/feishu-notify/api/test` | 给已启用渠道发测试消息 |')
  lines.push('| POST | `/plugins/feishu-notify/api/chat-test` | 只给某一个会话发测试（`{ chatId }`） |')
  lines.push('| POST | `/plugins/feishu-notify/api/approval-test` | 发一张真实审批卡片并等你点击，返回 `allowed-once` / `rejected` / `timeout`（自检） |')
  lines.push('| POST | `/plugins/feishu-notify/api/question-test` | 发一张真实选择题卡片并等你选，返回选中项或 `timeout`（自检） |')
  lines.push('| POST | `/plugins/feishu-notify/callback` | 飞书事件回调（仅 `inbound.enabled` 时启用） |')
  lines.push('')

  return `${lines.join('\n')}`
}

// 直接运行时写盘（被 import 时不写）
if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const text = renderConfigReference()
  fs.mkdirSync(path.dirname(OUTPUT), { recursive: true })
  fs.writeFileSync(OUTPUT, text, 'utf8')
  console.log(`已生成 ${path.relative(ROOT, OUTPUT)}（${text.length} 字符）`)
}