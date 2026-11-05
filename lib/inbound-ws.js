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

/** 插件根目录（`@larksuiteoapi/node-sdk` 装在这里也能被找到）。 */
const PLUGIN_ROOT = path.join(here, '..')

/**
 * 可能的 SDK 入口，按优先级排列。
 * 依次是：显式指定 → `tools/sdk` → 插件根目录的 `node_modules`。
 * @param explicit - 显式入口（可空）。
 * @returns 去重后的路径数组。
 */
export function sdkCandidates(explicit) {
  const list = []
  if (typeof explicit === 'string' && explicit !== '') list.push(explicit)
  list.push(DEFAULT_SDK_ENTRY)
  list.push(path.join(PLUGIN_ROOT, 'node_modules', '@larksuiteoapi', 'node-sdk', 'lib', 'index.js'))
  return [...new Set(list)]
}

/**
 * 找出第一个真实存在的入口。
 * @param candidates - 候选路径。
 * @returns 存在的路径，或 undefined。
 */
export function resolveSdkPath(candidates) {
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate !== '' && fs.existsSync(candidate)) return candidate
  }
  return undefined
}

/**
 * 载入 SDK（CommonJS 包，用 createRequire 加载）。
 *
 * 长连接才需要它；只发通知 / 公网回调模式完全不用装。
 * @param entry - 显式 SDK 入口路径。
 * @returns SDK 命名空间。
 */
export function loadSdk(entry) {
  const found = resolveSdkPath(sdkCandidates(entry))
  if (found !== undefined) {
    const require = createRequire(import.meta.url)
    return require(found)
  }
  // 最后一招：按包名解析（pnpm 软链接、上级 node_modules、hoisting 都可能命中）
  try {
    const requireFromRoot = createRequire(path.join(PLUGIN_ROOT, 'package.json'))
    return requireFromRoot('@larksuiteoapi/node-sdk')
  } catch {
    // 下面统一报错
  }
  throw new Error(
    '找不到飞书 SDK（@larksuiteoapi/node-sdk）。只有「长连接」接收需要它，只发通知不需要。'
    + `已尝试：${sdkCandidates(entry).join(' | ')}。安装方式二选一：`
    + ` (1) cd "${PLUGIN_ROOT}" && npm i @larksuiteoapi/node-sdk ；`
    + ` (2) pnpm --dir "${path.join(PLUGIN_ROOT, 'tools', 'sdk')}" add @larksuiteoapi/node-sdk --registry https://registry.npmmirror.com`,
  )
}

/**
 * 启动长连接。
 * @param options - appId / appSecret / encryptKey / verificationToken / onMessage / onCardAction / log / sdkEntry。
 *   `onCardAction(event)` 处理交互卡片按钮点击，返回值会作为卡片回调的响应体
 *   （`{ toast, card }`），飞书据此弹提示并就地改写卡片。
 * @returns `{ stop, client, dispatcher }`
 */
export function startWsInbound({ appId, appSecret, encryptKey, verificationToken, onMessage, onCardAction, log = () => {}, sdkEntry }) {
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
    // 交互卡片按钮点击（审批卡片走这里）
    ...(typeof onCardAction === 'function'
      ? {
          'card.action.trigger': async (data) => {
            const event = data?.event ?? data
            try {
              const response = await onCardAction(event)
              log(`[ws] 卡片动作 -> ${JSON.stringify(response?.toast ?? {})}`)
              return response ?? {}
            } catch (error) {
              log(`[ws] 卡片动作处理失败 ${error?.message ?? error}`)
              return { toast: { type: 'error', content: '处理失败，请到电脑上操作' } }
            }
          },
        }
      : {}),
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