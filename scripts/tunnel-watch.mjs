/**
 * 隧道守护：反复拉起 ssh -R，断了自动重连，并把当前公网地址写进文件。
 *
 *   node scripts/tunnel-watch.mjs                      # 默认 serveo，转发 8787
 *   node scripts/tunnel-watch.mjs --port 8787 --host serveo.net
 *
 * 地址会随重连变化（serveo 免费版匿名用约 10 分钟过期），每次变化都会打印并写进
 * `tools/.tunnel-url.txt`。想要固定地址请见 docs/inbound.md「稳定地址」一节。
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
const valueOf = (flag, fallback) => {
  const index = args.indexOf(flag)
  return index >= 0 && args[index + 1] !== undefined ? args[index + 1] : fallback
}
const port = valueOf('--port', '8787')
const host = valueOf('--host', 'serveo.net')
const stateFile = path.join(here, '..', 'tools', '.tunnel-url.txt')

let current = ''
let attempt = 0

function record(url) {
  if (url === current) return
  current = url
  fs.mkdirSync(path.dirname(stateFile), { recursive: true })
  fs.writeFileSync(stateFile, `${url}\n`, 'utf8')
  const stamp = new Date().toISOString()
  console.log(`[${stamp}] 新地址：${url}`)
  console.log(`[${stamp}] 回调地址：${url}/plugins/feishu-notify/callback`)
}

function start() {
  attempt += 1
  console.log(`[tunnel] 第 ${attempt} 次连接 ${host} → 127.0.0.1:${port}`)
  const child = spawn('ssh', [
    '-o', 'StrictHostKeyChecking=no',
    '-o', 'UserKnownHostsFile=NUL',
    '-o', 'ServerAliveInterval=20',
    '-o', 'ServerAliveCountMax=3',
    '-o', 'ExitOnForwardFailure=yes',
    '-R', `80:127.0.0.1:${port}`,
    host,
  ], { stdio: ['ignore', 'pipe', 'pipe'] })

  let buffer = ''
  const onData = (chunk) => {
    buffer += chunk.toString('utf8')
    const matches = buffer.match(/https:\/\/[a-z0-9.-]+\.(?:serveousercontent\.com|loca\.lt|lhr\.life)/gi)
    if (matches !== null && matches.length > 0) record(matches[matches.length - 1])
    if (buffer.length > 8192) buffer = buffer.slice(-2048)
  }
  child.stdout.on('data', onData)
  child.stderr.on('data', (chunk) => {
    const text = chunk.toString('utf8').trim()
    if (text !== '') console.log(`[tunnel:stderr] ${text.slice(0, 300)}`)
  })

  child.on('exit', (code, signal) => {
    const why = signal !== null ? `signal ${signal}` : `exit ${code}`
    console.log(`[tunnel] 断开（${why}），5 秒后重连`)
    current = ''
    setTimeout(start, 5000)
  })
  child.on('error', (error) => {
    console.log(`[tunnel] 启动失败: ${error.message}，10 秒后重试`)
    setTimeout(start, 10000)
  })
}

process.on('SIGINT', () => {
  console.log('[tunnel] 收到中断，退出')
  process.exit(0)
})

start()