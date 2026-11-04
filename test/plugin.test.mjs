/**
 * 插件（通知侧）集成测试：真实 HTTP mock webhook + 假 ctx。
 */
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { apply } from '../lib/index.js'
import { fakeCtx, webhookServer, waitFor, playTurn, closeAllServers } from './helpers.mjs'

after(closeAllServers)

test('完成一轮 → 推一张卡片', async () => {
  const server = await webhookServer()
  const root = { id: 'session-root' }
  const { ctx, emit } = fakeCtx({ roots: [root] })
  apply(ctx, { webhook: [server.url], format: 'card' })
  playTurn(emit, root)
  await waitFor(() => server.received.length === 1, 'webhook call')
  const payload = server.received[0]
  assert.equal(payload.msg_type, 'interactive')
  const body = payload.card.elements[0].text.content
  assert.match(body, /\*\*项目\*\*：日常/)
  assert.match(body, /\*\*任务\*\*：把周报整理成 docx/)
  assert.match(body, /⏱ 耗时 42\.0s ｜ 工具 3 次/)
  assert.match(payload.card.header.title.content, /✅ 任务完成/)
  await server.close()
})

test('加签：带 secret 时 payload 含 timestamp/sign', async () => {
  const server = await webhookServer()
  const root = { id: 'session-sign' }
  const { ctx, emit } = fakeCtx({ roots: [root] })
  apply(ctx, { webhook: [server.url], secret: 'abc', format: 'text' })
  playTurn(emit, root)
  await waitFor(() => server.received.length === 1, 'webhook call')
  const payload = server.received[0]
  assert.ok(payload.timestamp)
  assert.ok(payload.sign)
  assert.equal(payload.msg_type, 'text')
  await server.close()
})

test('未勾选的原因不发送', async () => {
  const server = await webhookServer()
  const root = { id: 'session-abort' }
  const { ctx, emit } = fakeCtx({ roots: [root] })
  apply(ctx, { webhook: [server.url] })
  emit(root, { type: 'turn/start', time: 1000, data: { turn: 1 } })
  emit(root, { type: 'turn/end', time: 2000, data: { turn: 1, reason: { kind: 'aborted', reason: { kind: 'user' } } } })
  await new Promise((resolve) => setTimeout(resolve, 150))
  assert.equal(server.received.length, 0)
  await server.close()
})

test('勾选后中断也会通知', async () => {
  const server = await webhookServer()
  const root = { id: 'session-abort2' }
  const { ctx, emit } = fakeCtx({ roots: [root] })
  apply(ctx, { webhook: [server.url], events: ['aborted'] })
  emit(root, { type: 'turn/start', time: 1000, data: { turn: 1 } })
  emit(root, { type: 'turn/end', time: 3000, data: { turn: 1, reason: { kind: 'aborted', reason: { kind: 'user' } } } })
  await waitFor(() => server.received.length === 1, 'aborted notification')
  assert.match(server.received[0].card.header.title.content, /⏹ 已中止/)
  await server.close()
})

test('子 agent 默认静默，开启后通知', async () => {
  const server = await webhookServer()
  const root = { id: 'parent' }
  const child = { id: 'child' }
  const first = fakeCtx({ roots: [root] })
  apply(first.ctx, { webhook: [server.url] })
  playTurn(first.emit, child)
  await new Promise((resolve) => setTimeout(resolve, 150))
  assert.equal(server.received.length, 0)

  const second = fakeCtx({ roots: [root] })
  apply(second.ctx, { webhook: [server.url], notifySubagents: true })
  playTurn(second.emit, child)
  await waitFor(() => server.received.length === 1, 'child notification')
  await server.close()
})

test('最短耗时过滤', async () => {
  const server = await webhookServer()
  const root = { id: 'session-short' }
  const { ctx, emit } = fakeCtx({ roots: [root] })
  apply(ctx, { webhook: [server.url], minDurationMs: 10000 })
  playTurn(emit, root, { startAt: 1000, endAt: 3000 })
  await new Promise((resolve) => setTimeout(resolve, 150))
  assert.equal(server.received.length, 0)
  await server.close()
})

test('出错轮次带上失败原因', async () => {
  const server = await webhookServer()
  const root = { id: 'session-error' }
  const { ctx, emit } = fakeCtx({ roots: [root] })
  apply(ctx, { webhook: [server.url], format: 'text' })
  emit(root, { type: 'turn/start', time: 1000, data: { turn: 1 } })
  emit(root, { type: 'turn/end', time: 4000, data: { turn: 1, reason: { kind: 'error', error: { message: 'upstream 503' } } } })
  await waitFor(() => server.received.length === 1, 'error notification')
  assert.match(server.received[0].content.text, /❌ 任务出错/)
  assert.match(server.received[0].content.text, /upstream 503/)
  await server.close()
})

test('无 webhook 时安静空转', async () => {
  const root = { id: 'session-idle' }
  const { ctx, emit } = fakeCtx({ roots: [root] })
  apply(ctx, {})
  playTurn(emit, root)
  await new Promise((resolve) => setTimeout(resolve, 100))
})

test('多个 webhook 同时发送', async () => {
  const first = await webhookServer()
  const second = await webhookServer()
  const root = { id: 'session-multi' }
  const { ctx, emit } = fakeCtx({ roots: [root] })
  apply(ctx, { webhook: [first.url, second.url] })
  playTurn(emit, root)
  await waitFor(() => first.received.length === 1 && second.received.length === 1, 'both webhooks')
  await first.close()
  await second.close()
})

test('没有 webServer 也不影响通知', async () => {
  const server = await webhookServer()
  const root = { id: 'session-noweb' }
  const { ctx, emit } = fakeCtx({ roots: [root] })
  apply(ctx, { webhook: [server.url] })
  playTurn(emit, root)
  await waitFor(() => server.received.length === 1, 'notification without web server')
  await server.close()
})

test('会话头里的 cwd 会作为项目名兜底', async () => {
  const server = await webhookServer()
  const root = { id: 'session-header', header: { cwd: 'D:\\work\\demo' } }
  const { ctx, emit } = fakeCtx({ roots: [root] })
  apply(ctx, { webhook: [server.url] })
  emit(root, { type: 'turn/start', time: 1000, data: { turn: 1 } })
  emit(root, { type: 'turn/end', time: 5000, data: { turn: 1, reason: { kind: 'completed' } } })
  await waitFor(() => server.received.length === 1, 'notification with header cwd')
  assert.match(server.received[0].card.elements[0].text.content, /\*\*项目\*\*：demo/)
  await server.close()
})

test('审批请求 → 推一条“等待你确认”', async () => {
  const server = await webhookServer()
  const root = { id: 'session-approval' }
  const { ctx, emit } = fakeCtx({ roots: [root] })
  apply(ctx, { webhook: [server.url], format: 'card', actionGraceMs: 0 })
  try {
    emit(root, { type: 'turn/start', time: 1000, data: { turn: 1 } })
    emit(root, { type: 'approval/asked', time: 1500, data: { id: 'ap-1', toolName: 'pwsh', reason: '需要 danger-full-access 才能写 C:\\Windows' } })
    await waitFor(() => server.received.length === 1, 'approval notification')
    const payload = server.received[0]
    assert.match(payload.card.header.title.content, /🔐 等待你确认/)
    const body = payload.card.elements[0].text.content
    assert.match(body, /需要你处理.*danger-full-access/)
    assert.match(body, /pwsh/)
  } finally {
    await server.close()
  }
})

test('关掉审批提醒就不发', async () => {
  const server = await webhookServer()
  const root = { id: 'session-approval-off' }
  const { ctx, emit } = fakeCtx({ roots: [root] })
  apply(ctx, { webhook: [server.url], notifyApprovals: false })
  try {
    emit(root, { type: 'approval/asked', time: 1500, data: { id: 'ap-2', toolName: 'pwsh' } })
    await new Promise((resolve) => setTimeout(resolve, 150))
    assert.equal(server.received.length, 0)
  } finally {
    await server.close()
  }
})

test('同一个审批只提醒一次', async () => {
  const server = await webhookServer()
  const root = { id: 'session-approval-dedupe' }
  const { ctx, emit } = fakeCtx({ roots: [root] })
  apply(ctx, { webhook: [server.url], actionGraceMs: 0 })
  try {
    emit(root, { type: 'approval/asked', time: 1500, data: { id: 'ap-3', toolName: 'pwsh' } })
    emit(root, { type: 'approval/asked', time: 1600, data: { id: 'ap-3', toolName: 'pwsh' } })
    await waitFor(() => server.received.length === 1, 'first approval')
    await new Promise((resolve) => setTimeout(resolve, 150))
    assert.equal(server.received.length, 1)
  } finally {
    await server.close()
  }
})

test('Agent 提问（ask_user_question）→ 推送问题正文', async () => {
  const server = await webhookServer()
  const root = { id: 'session-question' }
  const { ctx, emit } = fakeCtx({ roots: [root] })
  apply(ctx, { webhook: [server.url], format: 'text', actionGraceMs: 0 })
  try {
    emit(root, { type: 'turn/start', time: 1000, data: { turn: 1 } })
    emit(root, {
      type: 'tool/call',
      time: 1200,
      data: { turn: 1, step: 1, callId: 'c1', name: 'ask_user_question', arguments: JSON.stringify({ questions: [{ question: '要覆盖同名文件吗？' }] }) },
    })
    await waitFor(() => server.received.length === 1, 'question notification')
    const text = server.received[0].content.text
    assert.match(text, /❓ 等待你回答/)
    assert.match(text, /要覆盖同名文件吗/)
  } finally {
    await server.close()
  }
})

test('提问在宽限期内就有结果 → 不推假警报', async () => {
  const server = await webhookServer()
  const root = { id: 'session-question-fast' }
  const { ctx, emit } = fakeCtx({ roots: [root] })
  apply(ctx, { webhook: [server.url], actionGraceMs: 60 })
  try {
    emit(root, {
      type: 'tool/call',
      time: 1200,
      data: { turn: 1, step: 1, callId: 'call-1', name: 'ask_user_question', arguments: JSON.stringify({ question: '要覆盖吗？' }) },
    })
    // 用户在 GUI 里 20ms 内就答完了
    await new Promise((resolve) => setTimeout(resolve, 20))
    emit(root, { type: 'tool/result', time: 1220, data: { turn: 1, step: 1, message: { source: { callId: 'call-1' } } } })
    await new Promise((resolve) => setTimeout(resolve, 200))
    assert.equal(server.received.length, 0, '已经答完的提问不该再提醒')
  } finally {
    await server.close()
  }
})

test('普通工具调用不会当成提问', async () => {
  const server = await webhookServer()
  const root = { id: 'session-tool' }
  const { ctx, emit } = fakeCtx({ roots: [root] })
  apply(ctx, { webhook: [server.url] })
  try {
    emit(root, { type: 'tool/call', time: 1200, data: { turn: 1, step: 1, callId: 'c1', name: 'pwsh', arguments: '{}' } })
    await new Promise((resolve) => setTimeout(resolve, 150))
    assert.equal(server.received.length, 0)
  } finally {
    await server.close()
  }
})

test('目标受阻：默认不发，开启后发', async () => {
  const server = await webhookServer()
  const root = { id: 'session-goal' }
  const blockedEvent = {
    type: 'goal/change',
    time: 2000,
    data: { kind: 'goal/change', version: 1, operation: 'block', goal: { id: 'goal-1', phase: 'blocked', objective: '修完所有测试', blockedReason: { code: 'round-limit', message: '已达到轮次上限' } }, roundsStarted: 12, updatedAt: 2000 },
  }
  const off = fakeCtx({ roots: [root] })
  apply(off.ctx, { webhook: [server.url] })
  try {
    off.emit(root, blockedEvent)
    await new Promise((resolve) => setTimeout(resolve, 150))
    assert.equal(server.received.length, 0, '默认关闭')

    const on = fakeCtx({ roots: [root] })
    apply(on.ctx, { webhook: [server.url], notifyGoalBlocked: true, format: 'text' })
    on.emit(root, blockedEvent)
    await waitFor(() => server.received.length === 1, 'goal blocked notification')
    assert.match(server.received[0].content.text, /⛔ 目标受阻/)
    assert.match(server.received[0].content.text, /轮次上限/)
  } finally {
    await server.close()
  }
})

test('审批在宽限期内就有结果 → 不推假警报', async () => {
  const server = await webhookServer()
  const root = { id: 'session-approval-fast' }
  const { ctx, emit } = fakeCtx({ roots: [root] })
  apply(ctx, { webhook: [server.url], actionGraceMs: 60 })
  try {
    emit(root, { type: 'approval/asked', time: 1000, data: { id: 'ap-fast', toolName: 'pwsh', reason: '写 C:\\Windows' } })
    // 20ms 后就被处理掉了（GUI 里秒点、或策略自动决定）
    await new Promise((resolve) => setTimeout(resolve, 20))
    emit(root, { type: 'approval/decided', time: 1020, data: { id: 'ap-fast', outcome: 'rejected' } })
    await new Promise((resolve) => setTimeout(resolve, 200))
    assert.equal(server.received.length, 0, '已经处理完的审批不该再提醒')
  } finally {
    await server.close()
  }
})

test('审批一直没结果 → 宽限期过后照常推送', async () => {
  const server = await webhookServer()
  const root = { id: 'session-approval-slow' }
  const { ctx, emit } = fakeCtx({ roots: [root] })
  apply(ctx, { webhook: [server.url], actionGraceMs: 60 })
  try {
    emit(root, { type: 'approval/asked', time: 1000, data: { id: 'ap-slow', toolName: 'pwsh', reason: '需要授权' } })
    await waitFor(() => server.received.length === 1, 'delayed approval notification')
    assert.match(server.received[0].card.header.title.content, /🔐 等待你确认/)
  } finally {
    await server.close()
  }
})

test('审批已经推过之后才 decided → 不会重复推送', async () => {
  const server = await webhookServer()
  const root = { id: 'session-approval-late' }
  const { ctx, emit } = fakeCtx({ roots: [root] })
  apply(ctx, { webhook: [server.url], actionGraceMs: 30 })
  try {
    emit(root, { type: 'approval/asked', time: 1000, data: { id: 'ap-late', toolName: 'pwsh' } })
    await waitFor(() => server.received.length === 1, 'approval notification')
    emit(root, { type: 'approval/decided', time: 2000, data: { id: 'ap-late', outcome: 'approved' } })
    await new Promise((resolve) => setTimeout(resolve, 120))
    assert.equal(server.received.length, 1)
  } finally {
    await server.close()
  }
})

test('需要处理的提醒不受子 agent 过滤影响', async () => {
  const server = await webhookServer()
  const parent = { id: 'parent' }
  const child = { id: 'child' }
  const { ctx, emit } = fakeCtx({ roots: [parent] })
  apply(ctx, { webhook: [server.url], notifySubagents: false, actionGraceMs: 0 })
  try {
    emit(child, { type: 'approval/asked', time: 1500, data: { id: 'ap-child', toolName: 'pwsh', reason: '子 agent 需要授权' } })
    await waitFor(() => server.received.length === 1, 'child approval notification')
  } finally {
    await server.close()
  }
})

test('未来形状：reason.type 代替 reason.kind 也能通知', async () => {
  const server = await webhookServer()
  const root = { id: 'session-future' }
  const { ctx, emit } = fakeCtx({ roots: [root] })
  apply(ctx, { webhook: [server.url], events: ['completed', 'error', 'blocked'], format: 'text' })
  emit(root, { type: 'turn/start', time: 1000, data: { turn: 1 } })
  emit(root, { type: 'turn/end', time: 4000, data: { turn: 1, reason: { type: 'completed' } } })
  await waitFor(() => server.received.length === 1, 'reason.type notification')
  assert.match(server.received[0].content.text, /任务完成/)
  await server.close()
})

test('unknown 事件原因不会崩，也不误发', async () => {
  const server = await webhookServer()
  const root = { id: 'session-unknown' }
  const { ctx, emit } = fakeCtx({ roots: [root] })
  apply(ctx, { webhook: [server.url], format: 'text' })
  try {
    emit(root, { type: 'turn/start', time: 1000, data: { turn: 1 } })
    // 既没有 kind 也没有 type 的畸形事件：按 'unknown' 处理，默认不在白名单里，因此不发
    emit(root, { type: 'turn/end', time: 3000, data: { turn: 1, reason: {} } })
    await new Promise((resolve) => setTimeout(resolve, 150))
    assert.equal(server.received.length, 0)
  } finally {
    await server.close()
  }
})

test('缺少 header 与 cwd 时仍然发得出去', async () => {
  const server = await webhookServer()
  const root = { id: 'session-bare' }
  const { ctx, emit } = fakeCtx({ roots: [root] })
  apply(ctx, { webhook: [server.url], format: 'text' })
  emit(root, { type: 'turn/start', time: 1000, data: { turn: 1 } })
  emit(root, { type: 'turn/end', time: 2000, data: { turn: 1, reason: { kind: 'completed' } } })
  await waitFor(() => server.received.length === 1, 'bare session notification')
  await server.close()
})