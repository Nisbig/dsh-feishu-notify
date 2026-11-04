/**
 * 下载 cloudflared（Windows amd64 单文件 exe）到 tools/cloudflared.exe。
 *
 * github.com 在国内网络常不可达，所以按顺序试镜像：
 *   ghproxy.net → gh-proxy.com → 直连 github
 *
 *   node scripts/install-cloudflared.mjs            # 下载（已存在则跳过）
 *   node scripts/install-cloudflared.mjs --force    # 强制重下
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const target = path.join(here, '..', 'tools', 'cloudflared.exe')
const force = process.argv.includes('--force')
const ASSET = 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe'
const SOURCES = [
  `https://ghproxy.net/${ASSET}`,
  `https://gh-proxy.com/${ASSET}`,
  ASSET,
]

if (fs.existsSync(target) && !force) {
  const size = fs.statSync(target).size
  console.log(`已存在：${target}（${(size / 1024 / 1024).toFixed(1)} MB）；加 --force 可重下`)
  process.exit(0)
}

fs.mkdirSync(path.dirname(target), { recursive: true })

let lastError = ''
for (const url of SOURCES) {
  console.log(`尝试 ${url.slice(0, 80)}…`)
  try {
    const started = Date.now()
    const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(900_000) })
    if (!response.ok) {
      lastError = `HTTP ${response.status}`
      console.log(`  失败：${lastError}`)
      continue
    }
    const total = Number(response.headers.get('content-length') ?? 0)
    const chunks = []
    let received = 0
    let lastReport = 0
    for await (const chunk of response.body) {
      chunks.push(chunk)
      received += chunk.length
      if (received - lastReport > 10 * 1024 * 1024) {
        lastReport = received
        console.log(`  … ${(received / 1024 / 1024).toFixed(1)} / ${total ? (total / 1024 / 1024).toFixed(1) : '?'} MB`)
      }
    }
    const buffer = Buffer.concat(chunks)
    if (buffer.length < 10 * 1024 * 1024) {
      lastError = `文件太小（${buffer.length} 字节），可能被镜像返回了错误页`
      console.log(`  失败：${lastError}`)
      continue
    }
    fs.writeFileSync(target, buffer)
    const seconds = ((Date.now() - started) / 1000).toFixed(1)
    console.log(`✅ 完成：${target}（${(buffer.length / 1024 / 1024).toFixed(1)} MB，${seconds}s）`)
    process.exit(0)
  } catch (error) {
    lastError = error?.cause?.code ?? error.message
    console.log(`  失败：${lastError}`)
  }
}

console.error(`所有下载源都失败（最后一次：${lastError}）`)
process.exit(1)