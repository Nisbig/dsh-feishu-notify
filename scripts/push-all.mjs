#!/usr/bin/env node
/**
 * 一条命令把当前分支推到所有远端（默认 origin=Gitee、github=GitHub）。
 *
 *   npm run push:all              # 推到 origin 和 github
 *   npm run push:all -- origin    # 只推指定远端
 *
 * 为什么要有它：GitHub 在国内偶尔 `Failed to connect ... :443`，手动重推很烦；
 * 而且漏推一边会让两个仓库悄悄分叉。这里带退避重试，某个远端没配置就跳过
 * （新克隆里可能没有 github remote），最终以非零退出码表示"确有远端没推成功"。
 */
import { spawnSync } from 'node:child_process'

const ATTEMPTS = 4
const REMOTES = process.argv.slice(2).length ? process.argv.slice(2) : ['origin', 'github']

function git(args) {
  const result = spawnSync('git', args, { encoding: 'utf8' })
  return { code: result.status ?? 1, out: `${result.stdout ?? ''}${result.stderr ?? ''}`.trim() }
}

/** 同步等待，不占用 CPU（Node 主线程允许 Atomics.wait）。 */
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']).out
if (!branch || branch === 'HEAD') {
  console.error('当前不在任何分支上（detached HEAD？），不推送')
  process.exit(1)
}

const configured = git(['remote']).out.split(/\s+/).filter(Boolean)
console.log(`分支 ${branch} → ${REMOTES.join(', ')}`)

let failed = 0
for (const remote of REMOTES) {
  if (!configured.includes(remote)) {
    console.log(`- ${remote}: 未配置，跳过`)
    continue
  }
  let pushed = false
  for (let attempt = 1; attempt <= ATTEMPTS && !pushed; attempt += 1) {
    const { code, out } = git(['push', remote, branch])
    if (code === 0) {
      const line = out.split('\n').find((item) => /->|up-to-date|up to date/i.test(item)) ?? 'ok'
      console.log(`✓ ${remote}: ${line.trim()}`)
      pushed = true
      break
    }
    const lastLine = out.split('\n').filter(Boolean).at(-1) ?? '未知错误'
    if (attempt === ATTEMPTS) {
      console.log(`✗ ${remote}: ${ATTEMPTS} 次都失败 —— ${lastLine}`)
      failed += 1
    } else {
      const waitSeconds = attempt * 5
      console.log(`… ${remote}: 第 ${attempt} 次失败（${lastLine}），${waitSeconds}s 后重试`)
      sleepSync(waitSeconds * 1000)
    }
  }
}

if (failed) {
  console.error(`\n${failed} 个远端没推成功`)
  process.exit(1)
}
console.log('\n全部推完了')