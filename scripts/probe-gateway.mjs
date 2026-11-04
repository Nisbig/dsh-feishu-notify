/**
 * 探测网关/隧道是否按预期工作。
 *
 *   node scripts/probe-gateway.mjs                            # 本机 8787
 *   node scripts/probe-gateway.mjs https://xxx.loca.lt        # 公网
 *
 * 会从 .env 读 Encrypt Key 给请求签名（没配就发裸请求），并确认配置页被网关挡住。
 */
import crypto from 'node:crypto'
import { loadEnvSources } from '../lib/env.js'

const base = (process.argv[2] ?? 'http://127.0.0.1:8787').replace(/\/+$/, '')
const { values } = loadEnvSources()
const encryptKey = values.DSH_NOTIFY_FEISHU_ENCRYPT_KEY ?? ''
const verifyToken = values.DSH_NOTIFY_FEISHU_VERIFY_TOKEN ?? ''

/** 按飞书算法签名。 */
function sign(body) {
  const timestamp = String(Math.floor(Date.now() / 1000))
  const nonce = String(Date.now())
  const signature = crypto.createHash('sha256').update(`${timestamp}${nonce}${encryptKey}${body}`, 'utf8').digest('hex')
  return { 'X-Lark-Request-Timestamp': timestamp, 'X-Lark-Request-Nonce': nonce, 'X-Lark-Signature': signature }
}

async function probe(payload) {
  const body = JSON.stringify(payload)
  const headers = { 'Content-Type': 'application/json' }
  if (encryptKey !== '') Object.assign(headers, sign(body))
  const response = await fetch(`${base}/plugins/feishu-notify/callback`, {
    method: 'POST',
    headers,
    body,
    signal: AbortSignal.timeout(15000),
  })
  return { status: response.status, body: (await response.text()).slice(0, 160) }
}

console.log(`base: ${base}`)
console.log(`encryptKey: ${encryptKey === '' ? '（未配置，裸请求）' : `${encryptKey.slice(0, 6)}…`}`)

const challenge = verifyToken === ''
  ? { challenge: 'probe' }
  : { challenge: 'probe', token: verifyToken }
console.log('callback(challenge) ', JSON.stringify(await probe(challenge)))

for (const path of ['/plugins/feishu-notify', '/', '/plugins/feishu-notify/api/state']) {
  try {
    const response = await fetch(base + path, { signal: AbortSignal.timeout(15000) })
    console.log(`blocked? ${path}`, '->', response.status, (await response.text()).slice(0, 60))
  } catch (error) {
    console.log(`blocked? ${path}`, '-> ERR', error.message)
  }
}