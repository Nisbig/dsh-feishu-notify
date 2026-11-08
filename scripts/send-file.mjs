#!/usr/bin/env node
/**
 * 把本地文件发到飞书（给会话用：生成 docx / 截图后直接推给用户）。
 *
 * 用法：
 *   node scripts/send-file.mjs <文件路径> [--text "说明文字"] [--to <chat_id>] [--dry]
 *
 * 配置来源与插件一致：`DSH_NOTIFY_*` 环境变量 → `~/.dsh/dsh-feishu-notify.env`
 * → `~/.dsh/.env` → `<cwd>/.env`。默认发到 `receiveChatIds`。
 *
 * @module dsh-feishu-notify/scripts/send-file
 */
import path from 'node:path'
import { applyEnv, loadEnvSources, resolveHome } from '../lib/env.js'
import { resolveConfig } from '../lib/config.js'
import { loadChatStore } from '../lib/chats.js'
import { sendFileToFeishu } from '../lib/upload.js'

/** 最近聊过的那个会话（页面里选的目标会话不一定在 .env 里，用它兜底最省事）。 */
function lastChatId() {
  try {
    const chats = loadChatStore(path.join(resolveHome(), 'dsh-feishu-notify.chats.json'))
    const sorted = [...chats].sort((a, b) => (b.lastSeen ?? 0) - (a.lastSeen ?? 0))
    return sorted[0]?.chatId ?? ''
  } catch {
    return ''
  }
}

/** 解析命令行参数。 */
function parseArgs(argv) {
  const args = { file: '', text: '', to: [], dry: false }
  const rest = []
  for (let index = 0; index < argv.length; index += 1) {
    const item = argv[index]
    if (item === '--text' || item === '-t') {
      args.text = argv[index + 1] ?? ''
      index += 1
    } else if (item === '--to') {
      const value = argv[index + 1] ?? ''
      index += 1
      if (value !== '') args.to.push(value)
    } else if (item === '--to-last') {
      args.toLast = true
    } else if (item === '--dry' || item === '-n') {
      args.dry = true
    } else if (item === '--help' || item === '-h') {
      args.help = true
    } else {
      rest.push(item)
    }
  }
  args.file = rest[0] ?? ''
  return args
}

const HELP = `用法：node scripts/send-file.mjs <文件路径> [--text "说明"] [--to <chat_id>] [--dry]

  --text, -t   随文件一起发的一句说明
  --to         指定会话（可重复）
  --to-last    发给最近聊过的那个会话（page 里选的会话不在 .env 时最方便）
  --dry, -n    只检查配置与文件，不真的发送

目标会话的优先级：--to > --to-last > .env 里的 DSH_NOTIFY_FEISHU_RECEIVE_CHATS
`

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help || args.file === '') {
    process.stdout.write(HELP)
    process.exit(args.help ? 0 : 1)
  }

  const env = loadEnvSources({ cwd: process.cwd() })
  const config = applyEnv(resolveConfig({}), env.values).config
  const channel = config.channels.feishu
  if (channel.appId === '' || channel.appSecret === '') {
    process.stderr.write('缺少 App ID / App Secret：检查 DSH_NOTIFY_FEISHU_APP_ID / _APP_SECRET 或 ~/.dsh/dsh-feishu-notify.env\n')
    process.exit(2)
  }
  let chatIds = args.to.length > 0 ? args.to : channel.receiveChatIds
  if (chatIds.length === 0 && args.toLast === true) {
    const last = lastChatId()
    if (last !== '') chatIds = [last]
  }
  if (chatIds.length === 0) {
    process.stderr.write('没有目标会话：加 --to <chat_id> 或 --to-last，或设置 DSH_NOTIFY_FEISHU_RECEIVE_CHATS\n')
    process.exit(2)
  }

  const target = path.resolve(args.file)
  if (args.dry) {
    process.stdout.write(`dry-run：${target} → ${chatIds.join(', ')}\n`)
    process.exit(0)
  }

  try {
    const result = await sendFileToFeishu({
      appId: channel.appId,
      appSecret: channel.appSecret,
      filePath: target,
      chatIds,
      text: args.text,
      timeoutMs: 60_000,
    })
    const size = Math.max(1, Math.round(result.bytes / 1024))
    process.stdout.write(`已发送（${result.kind === 'image' ? '图片' : '文件'}，${size} KB）：${result.fileName}\n`)
    for (const item of result.results) {
      process.stdout.write(`  ${item.ok ? '✅' : '❌'} ${item.target}${item.error ? ` — ${item.error}` : ''}\n`)
    }
    process.exit(result.ok ? 0 : 1)
  } catch (error) {
    process.stderr.write(`发送失败：${error?.message ?? error}\n`)
    process.exit(1)
  }
}

main()