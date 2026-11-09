#!/usr/bin/env node
/**
 * 一键诊断：飞书这边配错了到底缺什么。
 *
 * 用法：
 *   node scripts/doctor.mjs            # 只读检查（不发消息）
 *   node scripts/doctor.mjs --send     # 额外真发一条测试消息
 *   node scripts/doctor.mjs --json     # 机器可读
 *
 * @module dsh-feishu-notify/scripts/doctor
 */
import { applyEnv, loadEnvSources } from '../lib/env.js'
import { resolveConfig } from '../lib/config.js'
import { runDoctor, readProfileChatIds, findProfilePatch } from '../lib/doctor.js'
import { resolveHome } from '../lib/env.js'

const ICONS = { ok: '✅', warn: '⚠️ ', fail: '❌' }

async function main() {
  const args = process.argv.slice(2)
  if (args.includes('--help') || args.includes('-h')) {
    process.stdout.write('用法: node scripts/doctor.mjs [--send] [--json]\n')
    return 0
  }
  const env = loadEnvSources({ cwd: process.cwd() })
  const config = applyEnv(resolveConfig({}), env.values).config
  // 配置页选的会话写在 profile patch 里，这里一起读，避免误报「没配置会话」
  const patchFile = findProfilePatch(resolveHome())
  const { receiveChatIds: profileChatIds } = readProfileChatIds(patchFile)

  if (args.includes('--json')) {
    const result = await runDoctor({ config, sendTest: args.includes('--send'), profileChatIds })
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
    return result.ok ? 0 : 1
  }

  process.stdout.write('DSH 飞书插件体检\n')
  const files = Array.isArray(env.files) ? env.files : []
  process.stdout.write(`配置来源：${files.length > 0 ? files.join(' → ') : '(只用环境变量)'}\n\n`)

  const result = await runDoctor({ config, sendTest: args.includes('--send'), profileChatIds })
  for (const check of result.checks) {
    process.stdout.write(`${ICONS[check.level] ?? '·'} ${check.title}\n`)
    if (check.detail !== '') process.stdout.write(`    ${check.detail}\n`)
  }

  const fails = result.checks.filter((item) => item.level === 'fail').length
  const warns = result.checks.filter((item) => item.level === 'warn').length
  process.stdout.write(`\n结论：${result.ok ? '可以用' : '还不能用'}（${fails} 个问题，${warns} 个提醒）\n`)
  if (!result.ok) process.stdout.write('按上面 ❌ 的提示补，补完再跑一次。\n')
  return result.ok ? 0 : 1
}

main().then((code) => process.exit(code)).catch((error) => {
  process.stderr.write(`诊断崩溃：${error?.message ?? error}\n`)
  process.exit(1)
})