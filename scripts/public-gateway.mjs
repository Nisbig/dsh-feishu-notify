/**
 * 公网网关：只把「飞书回调端点」转发给 DSH，其余一律 404。
 *
 * 为什么需要它：隧道会把整个 origin 暴露出去，而 DSH 的配置页 `/plugins/feishu-notify`
 * 自带页面令牌、能改全部配置。网关把面缩到只剩一个端点，避免为了收一条消息把配置页也挂到公网。
 *
 *   node scripts/public-gateway.mjs                 # 默认 listen 8787 → 127.0.0.1:59949
 *   node scripts/public-gateway.mjs --port 8787 --target 59949
 */
import http from 'node:http'

const args = process.argv.slice(2)
const valueOf = (flag, fallback) => {
  const index = args.indexOf(flag)
  return index >= 0 && args[index + 1] !== undefined ? args[index + 1] : fallback
}
const listenPort = Number(valueOf('--port', 8787))
const targetPort = Number(valueOf('--target', 59949))
/** 唯一允许穿透的路径（与插件里的回调端点一致）。 */
const ALLOWED = new Set(['/plugins/feishu-notify/callback'])

const server = http.createServer((req, res) => {
  const path = (req.url ?? '/').split('?')[0].replace(/\/+$/, '') || '/'
  if (!ALLOWED.has(path)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('not found')
    console.log(`[gateway] 拒绝 ${req.method} ${path}`)
    return
  }
  const proxied = http.request(
    { host: '127.0.0.1', port: targetPort, path: req.url, method: req.method, headers: { ...req.headers, host: `127.0.0.1:${targetPort}` } },
    (upstream) => {
      res.writeHead(upstream.statusCode ?? 502, upstream.headers)
      upstream.pipe(res)
    },
  )
  proxied.on('error', (error) => {
    console.error(`[gateway] 上游错误: ${error.message}`)
    if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('bad gateway')
  })
  req.pipe(proxied)
  console.log(`[gateway] 放行 ${req.method} ${path}`)
})

server.listen(listenPort, '127.0.0.1', () => {
  console.log(`[gateway] listening on http://127.0.0.1:${listenPort} → DSH:${targetPort}`)
  console.log(`[gateway] 仅放行: ${[...ALLOWED].join(', ')}`)
})