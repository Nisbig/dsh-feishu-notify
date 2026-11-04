/**
 * 把当前 profile patch 里的敏感配置（webhook / 密钥）搬进 `.env`，并把 YAML 里的值清空。
 *
 *   node scripts/migrate-to-env.mjs                 # 只看会做什么
 *   node scripts/migrate-to-env.mjs --write         # 真的写文件
 *   node scripts/migrate-to-env.mjs --patch <path> --env <path> --write
 *
 * 默认：
 *   patch = ~/.dsh/profiles/desktop/cordis.patch.yml
 *   env   = ~/.dsh/dsh-feishu-notify.env
 *
 * 只处理「飞书」渠道（feishu）；其它渠道请在设置页或 .env.example 里手动配置。
 * 迁移后重启 DSH 生效。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const args = process.argv.slice(2)
const write = args.includes('--write')
const valueOf = (flag, fallback) => {
  const index = args.indexOf(flag)
  return index >= 0 && args[index + 1] !== undefined ? args[index + 1] : fallback
}

const home = process.env.DSH_HOME ?? path.join(process.env.USERPROFILE ?? os.homedir(), '.dsh')
const patchPath = valueOf('--patch', path.join(home, 'profiles', 'desktop', 'cordis.patch.yml'))
const envPath = valueOf('--env', path.join(home, 'dsh-feishu-notify.env'))

if (!fs.existsSync(patchPath)) {
  console.error(`找不到 patch：${patchPath}`)
  process.exit(2)
}

const text = fs.readFileSync(patchPath, 'utf8')

// 定位 feishu 子块：从 `feishu:` 到下一个缩进不大于它的行
const lines = text.split(/\r?\n/)
const start = lines.findIndex((line) => /^\s*feishu:\s*$/.test(line))
if (start < 0) {
  console.error('patch 里没有找到 `feishu:` 配置块，请手动迁移（见 .env.example）')
  process.exit(2)
}
const feishuIndent = lines[start].match(/^\s*/)[0].length
let end = start + 1
while (end < lines.length) {
  const line = lines[end]
  if (line.trim() !== '' && line.match(/^\s*/)[0].length <= feishuIndent) break
  end += 1
}
const block = lines.slice(start, end).join('\n')

const webhook = block.match(/webhooks:\s*\n\s*-\s*(\S+)/)?.[1] ?? ''
const secret = block.match(/secret:\s*'([^']*)'/)?.[1] ?? ''
const enabled = /enabled:\s*true/.test(block)

if (webhook === '' && secret === '') {
  console.log('patch 里没有可迁移的 webhook/secret，什么都没做。')
  process.exit(0)
}

const envLines = [
  '# 由 scripts/migrate-to-env.mjs 从 cordis.patch.yml 迁移',
  `DSH_NOTIFY_FEISHU_ENABLED=${enabled ? 'true' : 'false'}`,
  `DSH_NOTIFY_FEISHU_WEBHOOKS=${webhook}`,
  `DSH_NOTIFY_FEISHU_SECRET=${secret}`,
].join('\n')

const indent = ' '.repeat(feishuIndent)
const newBlock = [
  `${indent}feishu:`,
  `${indent}  enabled: ${enabled ? 'true' : 'false'}`,
  `${indent}  webhooks: []`,
  `${indent}  secret: ''`,
].join('\n')
const nextText = [...lines.slice(0, start), newBlock, ...lines.slice(end)].join('\n')

console.log(`patch : ${patchPath}`)
console.log(`env   : ${envPath}`)
const masked = envLines
  .replace(/(WEBHOOKS=)(\S{24})\S+/, '$1$2…')
  .replace(/(SECRET=)(\S{4})\S+/, '$1$2…')
console.log(`\n将写入 .env：\n${masked}\n`)
console.log(`将把 patch 里的 feishu 块改为：\n${newBlock}\n`)

if (!write) {
  console.log('这是预演。加 --write 才会真的写文件。')
  process.exit(0)
}

// 1) 合并写入 .env（覆盖同名键，保留其它行）
let existing = ''
try {
  existing = fs.readFileSync(envPath, 'utf8')
} catch {
  existing = ''
}
const wanted = new Map([['DSH_NOTIFY_FEISHU_ENABLED', enabled ? 'true' : 'false'], ['DSH_NOTIFY_FEISHU_WEBHOOKS', webhook], ['DSH_NOTIFY_FEISHU_SECRET', secret]])
const kept = existing
  .split(/\r?\n/)
  .filter((line) => {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/)
    return match === null || !wanted.has(match[1])
  })
  .filter((line, index, all) => !(line.trim() === '' && all[index - 1] !== undefined && all[index - 1].trim() === ''))
const nextEnv = `${kept.join('\n').replace(/\s*$/, '')}\n\n# 由 scripts/migrate-to-env.mjs 从 cordis.patch.yml 迁移\n${[...wanted].map(([key, value]) => `${key}=${value}`).join('\n')}\n`
fs.mkdirSync(path.dirname(envPath), { recursive: true })
fs.writeFileSync(envPath, nextEnv, { encoding: 'utf8', mode: 0o600 })
fs.writeFileSync(patchPath, nextText, 'utf8')

console.log('完成。接下来：')
console.log('  1. 重启 DeepSeek Harness（配置与模块都只在启动时读取）')
console.log('  2. 打开配置页确认「环境变量（.env）」里显示已生效的变量名')
console.log(`  3. 想再验证投递：node scripts/e2e-live.mjs`)
console.log(`  4. 注意 ${envPath} 是明文，别提交到任何仓库`)