/**
 * 飞书回调模块单测：验签、解密、事件解析、白名单、限流。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import {
  MESSAGE_EVENT,
  computeSignature,
  sameSignature,
  decryptPayload,
  parseCallbackPayload,
  extractMessage,
  extractCommand,
  authorize,
  createRateLimiter,
} from '../lib/inbound.js'
import { resolveConfig, resolveInbound } from '../lib/config.js'

/** 按飞书的算法加密（key = sha256(encryptKey)，IV 前置）。 */
function feishuEncrypt(payload, encryptKey) {
  const key = crypto.createHash('sha256').update(encryptKey, 'utf8').digest()
  const iv = crypto.randomBytes(16)
  const cipher = crypto.createCipheriv('aes-256-cbc', key, iv)
  const data = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()])
  return Buffer.concat([iv, data]).toString('base64')
}

test('签名：sha256(timestamp + nonce + key + body)', () => {
  const args = { timestamp: '1700000000', nonce: 'abc', encryptKey: 'k', body: '{"a":1}' }
  const expected = crypto.createHash('sha256').update('1700000000abck{"a":1}', 'utf8').digest('hex')
  assert.equal(computeSignature(args), expected)
  assert.equal(sameSignature(expected, expected), true)
  assert.equal(sameSignature(expected, 'deadbeef'), false)
  assert.equal(sameSignature('short', expected), false)
  assert.equal(sameSignature(undefined, expected), false)
})

test('解密：能还原加密的事件体', () => {
  const key = 'test-encrypt-key'
  const plain = { challenge: 'abc123', token: 't' }
  assert.deepEqual(decryptPayload(feishuEncrypt(plain, key), key), plain)
})

test('解密：缺 key / 缺字段 / 密文太短都报错', () => {
  assert.throws(() => decryptPayload('', 'k'), /encrypt/)
  assert.throws(() => decryptPayload('AAAA', ''), /Encrypt Key/)
  assert.throws(() => decryptPayload(Buffer.alloc(8).toString('base64'), 'k'), /长度/)
})

test('parseCallbackPayload：challenge（明文与加密）', () => {
  const plain = parseCallbackPayload({ challenge: 'x', token: 'tok' }, '')
  assert.equal(plain.kind, 'challenge')
  assert.equal(plain.challenge, 'x')
  assert.equal(plain.token, 'tok')
  const key = 'k'
  const encrypted = { encrypt: feishuEncrypt({ challenge: 'y', token: 't' }, key) }
  const decrypted = parseCallbackPayload(encrypted, key)
  assert.equal(decrypted.challenge, 'y')
  assert.equal(decrypted.token, 't')
})

test('签名候选：带 key 与不带 key 两种都能命中', async () => {
  const { signatureCandidates, signatureValid } = await import('../lib/inbound.js')
  const args = { timestamp: '1700000000', nonce: 'n', encryptKey: 'ek', body: '{"a":1}' }
  const candidates = signatureCandidates(args)
  assert.equal(candidates.length, 2)
  assert.equal(signatureValid(candidates[0], candidates), true)
  assert.equal(signatureValid(candidates[1], candidates), true)
  assert.equal(signatureValid('nope', candidates), false)
})

test('parseCallbackPayload：v2 事件与缺类型', () => {
  const body = { schema: '2.0', header: { event_type: MESSAGE_EVENT, token: 'tok' }, event: { message: {} } }
  const parsed = parseCallbackPayload(body, '')
  assert.equal(parsed.kind, 'event')
  assert.equal(parsed.eventType, MESSAGE_EVENT)
  assert.equal(parsed.token, 'tok')
  assert.throws(() => parseCallbackPayload({ foo: 1 }, ''), /事件类型/)
  assert.throws(() => parseCallbackPayload(null, ''), /对象/)
})

test('extractMessage：去 @ 占位符、取 chat/user/text', () => {
  const event = {
    sender: { sender_id: { open_id: 'ou_me' } },
    message: {
      chat_id: 'oc_chat',
      message_id: 'om_1',
      content: JSON.stringify({ text: '@_user_1 #dsh 跑一下测试' }),
      mentions: [{ key: '@_user_1', name: 'DSH' }],
    },
  }
  const message = extractMessage(event)
  assert.equal(message.chatId, 'oc_chat')
  assert.equal(message.userId, 'ou_me')
  assert.equal(message.text, '#dsh 跑一下测试')
})

test('extractMessage：非 JSON 内容不崩', () => {
  const message = extractMessage({ message: { content: 'not json', chat_id: 'c' } })
  assert.equal(message.text, '')
  assert.equal(message.chatId, 'c')
})

test('extractCommand：前缀匹配与裁剪', () => {
  assert.equal(extractCommand('#dsh 跑测试', '#dsh'), '跑测试')
  assert.equal(extractCommand('  #dsh   多个空格  ', '#dsh'), '多个空格')
  assert.equal(extractCommand('闲聊 #dsh 跑测试', '#dsh'), '')
  assert.equal(extractCommand('', '#dsh'), '')
  assert.equal(extractCommand('#dsh', '#dsh'), '')
})

test('extractCommand：直发模式不需要前缀', () => {
  const options = { requirePrefix: false }
  assert.equal(extractCommand(' 跑测试 ', '#dsh', options), '跑测试')
  assert.equal(extractCommand('#dsh 跑测试', '#dsh', options), '#dsh 跑测试', '直发时前缀只是普通文本')
  assert.equal(extractCommand('   ', '#dsh', options), '')
  assert.equal(extractCommand('', '#dsh', options), '')
})

test('authorize：默认全拒，白名单生效', () => {
  const off = resolveInbound({})
  assert.equal(authorize({ inbound: off, chatId: 'c', userId: 'u' }).ok, false)
  assert.match(authorize({ inbound: off, chatId: 'c', userId: 'u' }).reason, /未启用/)

  const noList = resolveInbound({ enabled: true })
  assert.match(authorize({ inbound: noList, chatId: 'c', userId: 'u' }).reason, /白名单为空/)

  const chatOnly = resolveInbound({ enabled: true, allowedChatIds: ['oc_ok'] })
  assert.equal(authorize({ inbound: chatOnly, chatId: 'oc_ok', userId: 'any' }).ok, true)
  assert.equal(authorize({ inbound: chatOnly, chatId: 'oc_bad', userId: 'any' }).ok, false)

  const both = resolveInbound({ enabled: true, allowedChatIds: ['oc_ok'], allowedUserIds: ['ou_me'] })
  assert.equal(authorize({ inbound: both, chatId: 'oc_ok', userId: 'ou_me' }).ok, true)
  assert.equal(authorize({ inbound: both, chatId: 'oc_ok', userId: 'ou_other' }).ok, false)
})

test('限流：每分钟上限与重试时间', () => {
  const limiter = createRateLimiter(3)
  const now = 1_700_000_000_000
  assert.equal(limiter.take('c', now).ok, true)
  assert.equal(limiter.take('c', now + 1000).ok, true)
  assert.equal(limiter.take('c', now + 2000).ok, true)
  const blocked = limiter.take('c', now + 3000)
  assert.equal(blocked.ok, false)
  assert.ok(blocked.retryAfterMs > 0 && blocked.retryAfterMs <= 60_000)
  // 窗口滑过第一条后放行
  assert.equal(limiter.take('c', now + 61_000).ok, true)
  // 不同群互不影响
  assert.equal(limiter.take('other', now + 3000).ok, true)
})

test('配置归一化：inbound 默认值', () => {
  const config = resolveConfig({})
  assert.equal(config.inbound.enabled, false)
  assert.equal(config.inbound.dryRun, true, '默认 dryRun，避免误执行')
  assert.deepEqual(config.inbound.allowedChatIds, [])
  assert.equal(config.inbound.commandPrefix, '#dsh')
  assert.equal(config.inbound.maxPerMinute, 6)

  const custom = resolveConfig({ inbound: { enabled: true, dryRun: false, allowedChatIds: 'oc_a, oc_b', maxPerMinute: 999 } })
  assert.equal(custom.inbound.enabled, true)
  assert.equal(custom.inbound.dryRun, false)
  assert.deepEqual(custom.inbound.allowedChatIds, ['oc_a', 'oc_b'])
  // 上限被抬到 600（原先是 120）
  assert.equal(custom.inbound.maxPerMinute, 600)
})

test('限流：0 表示不限制，负数同样视为不限制，空值回落默认', () => {
  const unlimited = createRateLimiter(0)
  assert.equal(unlimited.unlimited, true)
  for (let index = 0; index < 50; index += 1) assert.equal(unlimited.take('c', 1000 + index).ok, true)

  const negative = createRateLimiter(-5)
  assert.equal(negative.unlimited, true)
  assert.equal(negative.take('c', 1).ok, true)

  // 未传/非数字：保持老的「不限制」行为（不会因为 undefined 而误判）
  assert.equal(createRateLimiter(undefined).unlimited, true)
  assert.equal(createRateLimiter(2).unlimited, false)

  // 配置层：0/负数 → 0，其余夹在 1..600，空值/null 回到默认 6
  assert.equal(resolveInbound({ maxPerMinute: 0 }).maxPerMinute, 0)
  assert.equal(resolveInbound({ maxPerMinute: -3 }).maxPerMinute, 0)
  assert.equal(resolveInbound({ maxPerMinute: 0.9 }).maxPerMinute, 1, '0 与 1 之间向上取到 1')
  assert.equal(resolveInbound({ maxPerMinute: 1 }).maxPerMinute, 1)
  assert.equal(resolveInbound({ maxPerMinute: 500 }).maxPerMinute, 500)
  assert.equal(resolveInbound({ maxPerMinute: 10_000 }).maxPerMinute, 600)
  assert.equal(resolveInbound({ maxPerMinute: null }).maxPerMinute, 6)
  assert.equal(resolveInbound({}).maxPerMinute, 6)
})