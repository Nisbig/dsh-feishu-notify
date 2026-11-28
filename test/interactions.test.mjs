/**
 * 「在飞书里批准」的核心逻辑：回复解析、权限判定、待决登记、卡片结构。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  parseApprovalReply, mayDecide, createApprovalHub, approvalCard, approvalResultCard,
  DEFAULT_APPROVAL_TIMEOUT_MS,
} from '../lib/interactions.js'

test('回复解析：中文、英文、单字符速记', () => {
  assert.deepEqual(parseApprovalReply('允许'), { outcome: 'allowed-once' })
  assert.deepEqual(parseApprovalReply(' 同意 '), { outcome: 'allowed-once' })
  assert.deepEqual(parseApprovalReply('y'), { outcome: 'allowed-once' })
  assert.deepEqual(parseApprovalReply('OK'), { outcome: 'allowed-once' })
  assert.deepEqual(parseApprovalReply('1'), { outcome: 'allowed-once' })
  assert.deepEqual(parseApprovalReply('拒绝'), { outcome: 'rejected' })
  assert.deepEqual(parseApprovalReply('No'), { outcome: 'rejected' })
  assert.deepEqual(parseApprovalReply('2'), { outcome: 'rejected' })
  // 指定第几个
  assert.deepEqual(parseApprovalReply('允许 2'), { outcome: 'allowed-once', index: 2 })
  assert.deepEqual(parseApprovalReply('拒绝1'), { outcome: 'rejected', index: 1 })
  // 不是审批回复
  assert.equal(parseApprovalReply('把周报整理成 docx'), undefined)
  assert.equal(parseApprovalReply(''), undefined)
  assert.equal(parseApprovalReply(undefined), undefined)
  assert.equal(parseApprovalReply('#dsh 跑测试'), undefined)
})

test('权限判定：名单为空不限制，有人在名单里才放行', () => {
  assert.equal(mayDecide('ou_a', []), true)
  assert.equal(mayDecide('ou_a', undefined), true)
  assert.equal(mayDecide('ou_a', ['ou_a', 'ou_b']), true)
  assert.equal(mayDecide('ou_c', ['ou_a']), false)
  assert.equal(mayDecide('', ['ou_a']), false)
})

test('待决登记：resolveById 返回值并清空', async () => {
  const hub = createApprovalHub()
  const pending = hub.register({ id: 'a1', toolName: 'pwsh', project: '日常' })
  assert.ok(pending)
  assert.equal(pending.index, 1)
  assert.equal(hub.size, 1)
  assert.deepEqual(hub.list().map((item) => item.id), ['a1'])

  const verdict = hub.resolveById('a1', 'allowed-once', { byUserId: 'ou_me' })
  assert.equal(verdict.ok, true)
  assert.equal(await pending.promise, 'allowed-once')
  assert.equal(hub.size, 0)
  // 再点一次无效（按钮可能被连点）
  assert.equal(hub.resolveById('a1', 'rejected').ok, false)
})

test('待决登记：文字兜底命中最近一个，也能指定第 N 个', async () => {
  const hub = createApprovalHub()
  const first = hub.register({ id: 'x1', toolName: 'pwsh' })
  const second = hub.register({ id: 'x2', toolName: 'read_file' })
  assert.equal(second.index, 2)

  // 不带序号 → 最近一个
  const byText = hub.resolveByText('拒绝', { byUserId: 'ou_me' })
  assert.equal(byText.ok, true)
  assert.equal(await second.promise, 'rejected')
  assert.equal(await Promise.race([first.promise, Promise.resolve('pending')]), 'pending')

  // 带序号 → 指定项
  const explicit = hub.resolveByText('允许 1', { byUserId: 'ou_me' })
  assert.equal(explicit.ok, true)
  assert.equal(await first.promise, 'allowed-once')
})

test('待决登记：无权的人点了不生效、越界序号报错、普通文本不消费', async () => {
  const hub = createApprovalHub()
  const pending = hub.register({ id: 'g1', toolName: 'pwsh' })

  const denied = hub.resolveByText('允许', { byUserId: 'ou_other', allowedUserIds: ['ou_me'] })
  assert.equal(denied.ok, false)
  assert.equal(denied.reason, 'not-allowed')
  assert.equal(hub.size, 1, '被拒绝的点击不该落定')

  assert.equal(hub.resolveByText('随便说说'), undefined)
  assert.equal(hub.size, 1)

  const outOfRange = hub.resolveByText('允许 9', { byUserId: 'ou_me' })
  assert.equal(outOfRange.ok, false)
  assert.equal(outOfRange.reason, 'bad-index')

  assert.equal(hub.resolveById('g1', 'allowed-once', { byUserId: 'ou_other', allowedUserIds: ['ou_me'] }).ok, false)
  assert.equal(hub.resolveById('g1', 'allowed-once', { byUserId: 'ou_me', allowedUserIds: ['ou_me'] }).ok, true)
  assert.equal(await pending.promise, 'allowed-once')
})

test('待决登记：上限与重复 id', () => {
  const hub = createApprovalHub({ maxPending: 2 })
  assert.ok(hub.register({ id: 'p1' }))
  assert.ok(hub.register({ id: 'p2' }))
  assert.equal(hub.register({ id: 'p3' }), undefined, '超过上限应拒绝')
  assert.equal(hub.register({ id: 'p1' }), undefined, '重复 id 应拒绝')
  hub.cancelAll()
  assert.equal(hub.size, 0)
})

test('超时返回 undefined（调用方据此回落 next()，不卡死 agent）', async () => {
  const hub = createApprovalHub({ timeoutMs: 1000 })
  const pending = hub.register({ id: 't1', toolName: 'pwsh' })
  const started = Date.now()
  // hub 的超时定时器是 unref 的（生产中不能拖住宿主进程退出），所以这里必须自己
  // 保住事件循环：否则循环排空、timer 不触发，node:test 会判
  // "Promise resolution is still pending but the event loop has already resolved"，
  // 连带把本文件后面的用例全部标成 cancelledByParent。
  const keepAlive = setTimeout(() => {}, 5000)
  try {
    assert.equal(await pending.promise, undefined)
  } finally {
    clearTimeout(keepAlive)
  }
  assert.ok(Date.now() - started >= 900, '应当真的等到超时')
  assert.equal(hub.size, 0)
})

test('卡片：带两个按钮、写明有效期、update_multi 打开', () => {
  const card = approvalCard({ pending: { id: 'c1', toolName: 'pwsh', project: '日常', reason: '需要写入工作区', cwd: 'D:\\projects\\日常' }, timeoutMs: 60_000 })
  assert.equal(card.msg_type, 'interactive')
  assert.equal(card.card.config.update_multi, true)
  const action = card.card.elements.find((item) => item.tag === 'action')
  assert.equal(action.actions.length, 2)
  assert.deepEqual(action.actions[0].value, { kind: 'approval', id: 'c1', outcome: 'allowed-once' })
  assert.deepEqual(action.actions[1].value, { kind: 'approval', id: 'c1', outcome: 'rejected' })
  const body = card.card.elements[0].text.content
  assert.match(body, /pwsh/)
  assert.match(body, /日常/)
  const note = card.card.elements.at(-1).elements[0].content
  assert.match(note, /60 秒内有效/)
  assert.match(note, /允许/)
})

test('结果卡片：允许/拒绝的文案与配色', () => {
  const allowed = approvalResultCard({ pending: { toolName: 'pwsh', project: '日常' }, outcome: 'allowed-once', byUserId: 'ou_me' })
  assert.equal(allowed.header.template, 'green')
  assert.match(allowed.header.title.content, /已允许/)
  assert.match(allowed.elements[0].text.content, /ou_me/)

  const rejected = approvalResultCard({ pending: { toolName: 'pwsh' }, outcome: 'rejected' })
  assert.equal(rejected.header.template, 'red')
  assert.match(rejected.header.title.content, /已拒绝/)
})

test('默认超时是 60 秒', () => {
  assert.equal(DEFAULT_APPROVAL_TIMEOUT_MS, 60_000)
})