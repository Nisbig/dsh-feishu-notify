/**
 * 长连接的注册行为：消息事件、卡片动作、以及回调异常时的兜底。
 * 用一个假 SDK，避免依赖真正安装的飞书包（新克隆默认没有）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { startWsInbound } from '../lib/inbound-ws.js'

/** 写一个最小可用的假 SDK，返回入口文件路径。 */
function fakeSdk() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-lark-sdk-'))
  const entry = path.join(dir, 'index.js')
  fs.writeFileSync(entry, `
class EventDispatcher {
  constructor(options) { this.options = options; this.handlers = {}; }
  register(map) { Object.assign(this.handlers, map); }
}
class WSClient {
  constructor(options) { this.options = options; WSClient.last = this; }
  start({ eventDispatcher }) { this.dispatcher = eventDispatcher; }
  close() { this.closed = true; }
}
module.exports = { EventDispatcher, WSClient, LoggerLevel: { info: 'info' } };
`, 'utf8')
  return entry
}

/** 造一个记录日志的 startWsInbound。 */
function start(options = {}) {
  const logs = []
  const handle = startWsInbound({
    appId: 'cli_ws_test',
    appSecret: 'secret',
    sdkEntry: options.sdkEntry ?? fakeSdk(),
    onMessage: options.onMessage ?? (async () => ({ ok: true })),
    ...(options.onCardAction === undefined ? {} : { onCardAction: options.onCardAction }),
    log: (line) => logs.push(String(line)),
  })
  return { handle, logs }
}

test('注册消息事件，没有卡片处理时不注册卡片事件', () => {
  const { handle, logs } = start()
  const handlers = handle.dispatcher.handlers
  assert.equal(typeof handlers['im.message.receive_v1'], 'function')
  assert.equal(handlers['card.action.trigger'], undefined)
  assert.ok(logs.some((line) => line.includes('已发起连接')))
})

test('给了 onCardAction 就注册 card.action.trigger，并把返回值原样交给飞书', async () => {
  const seen = []
  const { handle } = start({
    onCardAction: async (event) => {
      seen.push(event)
      return { toast: { type: 'success', content: '已允许' }, card: { type: 'raw', data: { header: { template: 'green' } } } }
    },
  })
  const handler = handle.dispatcher.handlers['card.action.trigger']
  assert.equal(typeof handler, 'function')

  const response = await handler({ operator: { open_id: 'ou_me' }, action: { value: { kind: 'approval', id: 'x', outcome: 'allowed-once' } } })
  assert.equal(response.toast.content, '已允许')
  assert.equal(response.card.data.header.template, 'green')
  assert.equal(seen.length, 1)
  assert.equal(seen[0].action.value.id, 'x')
})

test('卡片处理抛错时返回可读提示，不把异常抛给 SDK', async () => {
  const { handle, logs } = start({ onCardAction: async () => { throw new Error('boom') } })
  const response = await handle.dispatcher.handlers['card.action.trigger']({ action: { value: {} } })
  assert.equal(response.toast.type, 'error')
  assert.ok(logs.some((line) => line.includes('卡片动作处理失败')))
})

test('消息处理抛错时也只记日志', async () => {
  const { handle, logs } = start({ onMessage: async () => { throw new Error('bad message') } })
  const response = await handle.dispatcher.handlers['im.message.receive_v1']({ message: {} })
  assert.deepEqual(response, {})
  assert.ok(logs.some((line) => line.includes('处理失败')))
})

test('缺凭据直接报错', () => {
  assert.throws(() => startWsInbound({ appId: '', appSecret: '', sdkEntry: fakeSdk() }), /App ID/)
})

test('stop() 会关闭客户端', () => {
  const { handle } = start()
  handle.stop()
  assert.equal(handle.client.closed, true)
})