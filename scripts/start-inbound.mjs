/**
 * 一键拉起「网关 + 隧道」并守护它们：任何一方退出都会自动重启。
 *
 *   node scripts/start-inbound.mjs                          # 自动探测 DSH 端口，优先用 cloudflared
 *   node scripts/start-inbound.mjs --dsh-port 58823
 *   node scripts/start-inbound.mjs --tunnel localtunnel --subdomain dsh-notify-7f3a2c
 *
 * 打印的公网地址会写进 tools/.tunnel-url.txt；飞书事件订阅地址就是
 *   https://<域名>/plugins/feishu-notify/callback
 *
 * 隧道可选项：
 *   cloudflared  —— tools/cloudflared.exe（node scripts/install-cloudflared.mjs 下载）；
 *                   免费 quick tunnel，域名形如 https://xxx.trycloudflare.com
 *   localtunnel  —— 纯 JS，可指定子域名，但免费服务经常把客户端踢掉
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.join(here, '..')

const args = process.argv.slice(2)
const valueOf = (flag, fallback) => {
  const index = args.indexOf(flag)
  return index >= 0 && args[index + 1] !== undefined ? args[index + 1] : fallback
}
const listenPort = valueOf('--listen', '8787')
const subdomain = valueOf('--subdomain', 'dsh-notify-7f3a2c')
const requestedDshPort = valueOf('--dsh-port', '')
const cloudflaredPath = path.join(root, 'tools', 'cloudflared.exe')
const preferred = valueOf('--tunnel', fs.existsSync(cloudflaredPath) ? 'cloudflared' : 'localtunnel')
const stateFile = path.join(root, 'tools', '.tunnel-url.txt')

/** 从若干候选端口里挑一个像 DSH 的。 */
async function detectDshPort() {
  if (requestedDshPort !== '') return requestedDshPort
  for (let port = 58800; port <= 59000; port += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/plugins/feishu-notify`, { signal: AbortSignal.timeout(300) })
      if (response.status === 200 || response.status === 403) {
        console.log(`[inbound] 探测到 DSH 端口 ${port}`)
        return String(port)
      }
    } catch {
      // 继续找
    }
  }
  throw new Error('没探测到 DSH 端口，用 --dsh-port 指定')
}

let gateway = null
let tunnel = null

function recordUrl(url) {
  const previous = fs.existsSync(stateFile) ? fs.readFileSync(stateFile, 'utf8').trim() : ''
  if (url === previous) return
  fs.mkdirSync(path.dirname(stateFile), { recursive: true })
  fs.writeFileSync(stateFile, `${url}\n`, 'utf8')
  console.log(`\n[inbound] 公网地址：${url}`)
  console.log(`[inbound] 飞书事件订阅地址：${url}/plugins/feishu-notify/callback\n`)
}

function startGateway(target) {
  console.log(`[inbound] 启动网关 127.0.0.1:${listenPort} → 127.0.0.1:${target}`)
  gateway = spawn(process.execPath, [path.join(here, 'public-gateway.mjs'), '--port', listenPort, '--target', target], { stdio: ['ignore', 'pipe', 'pipe'] })
  gateway.stdout.on('data', (chunk) => process.stdout.write(`[gateway] ${chunk}`))
  gateway.stderr.on('data', (chunk) => process.stdout.write(`[gateway:err] ${chunk}`))
  gateway.on('exit', (code) => {
    console.log(`[inbound] 网关退出（${code}），3 秒后重启`)
    setTimeout(() => startGateway(target), 3000)
  })
}

function watchOutput(child, pattern) {
  let buffer = ''
  const onData = (chunk) => {
    buffer += chunk.toString('utf8')
    const match = buffer.match(pattern)
    if (match !== null) recordUrl(match[0])
    if (buffer.length > 65536) buffer = buffer.slice(-4096)
  }
  child.stdout.on('data', onData)
  child.stderr.on('data', onData)
}

function startTunnel() {
  if (preferred === 'cloudflared') {
    if (!fs.existsSync(cloudflaredPath)) {
      console.error(`[inbound] 没找到 ${cloudflaredPath}，先跑：node scripts/install-cloudflared.mjs`)
      process.exit(1)
    }
    console.log(`[inbound] 启动 cloudflared → 127.0.0.1:${listenPort}`)
    tunnel = spawn(cloudflaredPath, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${listenPort}`], { stdio: ['ignore', 'pipe', 'pipe'] })
    watchOutput(tunnel, /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i)
  } else {
    const client = path.join(root, 'tools', 'lt', 'node_modules', 'localtunnel', 'bin', 'lt.js')
    if (!fs.existsSync(client)) {
      console.error('[inbound] 缺少 localtunnel，先跑：pnpm --dir tools/lt add localtunnel')
      process.exit(1)
    }
    console.log(`[inbound] 启动 localtunnel ${subdomain} → 127.0.0.1:${listenPort}`)
    tunnel = spawn(process.execPath, [client, '--port', listenPort, '--subdomain', subdomain], { stdio: ['ignore', 'pipe', 'pipe'] })
    watchOutput(tunnel, /https:\/\/[a-z0-9.-]+\.loca\.lt/i)
  }
  tunnel.on('exit', (code) => {
    console.log(`[inbound] 隧道退出（${code}），5 秒后重连`)
    setTimeout(startTunnel, 5000)
  })
}

const target = await detectDshPort()
startGateway(target)
startTunnel()

process.on('SIGINT', () => {
  console.log('[inbound] 退出')
  gateway?.kill()
  tunnel?.kill()
  process.exit(0)
})