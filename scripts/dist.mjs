#!/usr/bin/env node
/**
 * 一键出发布物：`npm run dist`
 *
 * 产出（都在 `dist/`）：
 *   dsh-feishu-notify-<版本>.tgz           npm 包（给 `dsh plugin add` 用）
 *   dsh-feishu-notify-<版本>-source.zip    源码 zip（给不想用 git 的人）
 *   SHA256SUMS.txt                         两个包的校验和
 *
 * 需要干净的 git 工作区（有未提交改动会提示，但不阻止）。
 *
 * @module dsh-feishu-notify/scripts/dist
 */
import { execFileSync, execSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dist = path.join(root, 'dist')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const version = pkg.version

/** 跑一条命令，输出直接透传。 */
function run(command, args) {
  return execFileSync(command, args, { cwd: root, stdio: 'inherit' })
}

/** 跑 npm：Windows 上 `npm` 是 .cmd，必须走 shell。 */
function runNpm(args) {
  return execSync(`npm ${args.join(' ')}`, { cwd: root, stdio: 'inherit' })
}

/** 算文件的 sha256。 */
function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

console.log(`打包 dsh-feishu-notify ${version}`)

try {
  const dirty = execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }).trim()
  if (dirty !== '') console.warn('⚠️  工作区有未提交改动，产物里会包含它们')
} catch {
  console.warn('⚠️  不是 git 仓库，跳过工作区检查（也就没法出源码 zip）')
}

fs.rmSync(dist, { recursive: true, force: true })
fs.mkdirSync(dist, { recursive: true })

runNpm(['pack', '--pack-destination', dist])

try {
  const zip = path.join(dist, `dsh-feishu-notify-${version}-source.zip`)
  run('git', ['archive', '--format=zip', `-o`, zip, 'HEAD'])
} catch {
  console.warn('⚠️  源码 zip 生成失败（需要 git 历史）')
}

const files = fs.readdirSync(dist).filter((name) => name !== 'SHA256SUMS.txt').sort()
const lines = files.map((name) => `${sha256(path.join(dist, name))}  ${name}`)
fs.writeFileSync(path.join(dist, 'SHA256SUMS.txt'), `${lines.join('\n')}\n`, 'utf8')

console.log('\n产物：')
for (const name of files) {
  const size = fs.statSync(path.join(dist, name)).size
  console.log(`  ${name.padEnd(44)} ${Math.round(size / 1024)} KB`)
}
console.log('  SHA256SUMS.txt')
console.log(`\n下一步：git tag -a v${version} -m "..." && git push --follow-tags`)