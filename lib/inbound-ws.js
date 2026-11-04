/**
 * 飞书「长连接」（WebSocket）接收事件——不需要公网地址、不需要隧道。
 *
 * 用官方 `@larksuiteoapi/node-sdk` 的 `WSClient` + `EventDispatcher`：
 * 插件主动连飞书，飞书把事件推下来，SDK 负责解密与验签。
 *
 * 装包（本机 github 不通，用 npmmirror）：
 *   pnpm --dir tools/sdk add @larksuiteoapi/node-sdk --registry https://registry.npmmirror.com
 *
 * 飞书后台要在「事件与回调 → 事件配置」里选 **使用长连接接收事件**（不是"发送至开发者服务器"）。
 *
 * @module dsh-feishu-notify/inbound-ws
 */
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))

/** 默认的 SDK 入口（相对插件根目录）。 */
export const DEFAULT_SDK_ENTRY = path.join(here, '..', 'tools', 'sdk', 'node_modules', '@larksuiteoapi', 'node-sdk', 'lib', 'index.js')

/**
 * 载入 SDK（CommonJS 包，用 createRequire 加载）。
 * @param entry - SDK 入口路径。
 * @returns SDK 命名空间。
 */
export function loadSdk(entry = DEFAULT_SDK_ENTRY) {
  if (!fs.existsSync(entry)) {
    throw new Error(`找不到飞书 SDK：${entry}（先运行 pnpm --dir tools/sdk add @larksuiteoapi/node-sdk）`)
  }
  const require = createRequire(import.meta.url)
  return require(entry)
}

/**
 * 启动长连接。
 * @param options - appId / appSecret / encryptKey / verificationToken / onEvent / log / sdkEntry。
 * @returns `{ stop, client, dispatcher }`
 */
export function startWsInbound({ appId, appSecret, encryptKey, verificationToken, onMessage, log = () => {}, sdkEntry }) {
  if (!appId || !appSecret) throw new Error('长连接需要 App ID / App Secret')
  const lark = loadSdk(sdkEntry)

  const dispatcher = new lark.EventDispatcher({
    ...(encryptKey ? { encryptKey } : {}),
    ...(verificationToken ? { verificationToken } : {}),
    loggerLevel: lark.LoggerLevel?.info,
  })

  dispatcher.register({
    'im.message.receive_v1': async (data) => {
      // SDK 一般把 event 段直接传进来；兼容带 event 包装的形状
      const event = data?.event ?? data
      try {
        const result = await onMessage(event, 'ws')
        log(`[ws] 处理结果 ${JSON.stringify(result)}`)
      } catch (error) {
        log(`[ws] 处理失败 ${error?.message ?? error}`)
      }
      // 长连接没有 HTTP 响应体要求，返回空对象即可
      return {}
    },
  })

  const client = new lark.WSClient({
    appId,
    appSecret,
    loggerLevel: lark.LoggerLevel?.info,
  })

  client.start({ eventDispatcher: dispatcher })
  log('长连接：已发起连接（事件走 WebSocket，不需要公网地址）')

  return {
    client,
    dispatcher,
    stop: () => {
      try {
        client.close?.()
      } catch {
        // 忽略
      }
    },
  }
}