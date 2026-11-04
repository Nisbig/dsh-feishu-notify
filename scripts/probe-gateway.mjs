/**
 * 探测网关/隧道是否按预期工作。
 *
 *   node scripts/probe-gateway.mjs                       # 本机 8787
 *   node scripts/probe-gateway.mjs https://xxx.serveo.net
 */
const base = (process.argv[2] ?? 'http://127.0.0.1:8787').replace(/\/+$/, '')

async function probe(payload) {
  const response = await fetch(`${base}/plugins/feishu-notify/callback`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000),
  })
  const body = await response.text()
  return { status: response.status, body: body.slice(0, 120) }
}

console.log(`base: ${base}`)
console.log('callback(challenge) ', JSON.stringify(await probe({ challenge: 'probe' })))

for (const path of ['/plugins/feishu-notify', '/', '/plugins/feishu-notify/api/state']) {
  try {
    const response = await fetch(base + path, { signal: AbortSignal.timeout(15000) })
    const text = await response.text()
    console.log(`blocked? ${path}`, '->', response.status, text.slice(0, 60))
  } catch (error) {
    console.log(`blocked? ${path}`, '-> ERR', error.message)
  }
}