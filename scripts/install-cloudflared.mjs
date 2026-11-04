/**
 * 下载 cloudflared（Windows amd64 单文件 exe）到 tools/cloudflared.exe。
 * 用 node 自带的 fetch 下载（本机 PowerShell 的 Invoke-WebRequest 走 HTTPS 会失败）。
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
const url = 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe'

if (fs.existsSync(target) && !force) {
  const size = fs.statSync(target).size
  console.log(`已存在：${target}（${(size / 1024 / 1024).toFixed(1)} MB）；加 --force 可重下`)
  process.exit(0)
}

fs.mkdirSync(path.dirname(target), { recursive: true })
console.log(`下载 ${url}`)
const started = Date.now()
const response = await fetch(url, { redirect: 'follow' })
if (!response.ok) {
  console.error(`下载失败：HTTP ${response.status}`)
  process.exit(1)
}
const total = Number(response.headers.get('content-length') ?? 0)
const chunks = []
let received = 0
let lastReport = 0
for await (const chunk of response.body) {
  chunks.push(chunk)
  received += chunk.length
  if (received - lastReport > 8 * 1024 * 1024) {
    lastReport = received
    console.log(`  … ${(received / 1024 / 1024).toFixed(1)} MB${total ? ` / ${(total / 1024 / 1024).toFixed(1)} MB` : ''}`)
  }
}
const buffer = Buffer.concat(chunks)
fs.writeFileSync(target, buffer)
const seconds = ((Date.now() - started) / 1000).toFixed(1)
console.log(`完成：${target}（${(buffer.length / 1024 / 1024).toFixed(1)} MB，${seconds}s）`)