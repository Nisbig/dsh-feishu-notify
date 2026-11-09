/**
 * 存活探测：定时探、失败记下、状态说人话。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createLiveness, describeLiveness } from '../lib/liveness.js'

test('探测成功：记录时间与延迟，不留错误', async () => {
  let clock = 1_000_000
  const live = createLiveness({
    probe: async () => { clock += 120 },
    now: () => clock,
    intervalMs: 60_000,
  })
  const state = await live.runOnce()
  assert.equal(state.runs, 1)
  assert.equal(state.failures, 0)
  assert.equal(state.error, '')
  assert.equal(state.latencyMs, 120)
  assert.equal(state.lastOkAt, clock)
})

test('探测失败：记错误、失败计数 +1、不抛', async () => {
  let clock = 2_000_000
  const live = createLiveness({
    probe: async () => { throw new Error('fetch failed') },
    now: () => clock,
    intervalMs: 60_000,
  })
  const state = await live.runOnce()
  assert.equal(state.failures, 1)
  assert.match(state.error, /fetch failed/)
  assert.equal(state.lastOkAt, 0, '失败不该更新「最后一次成功」')
})

test('失败后恢复：错误清空', async () => {
  let fail = true
  let clock = 3_000_000
  const live = createLiveness({
    probe: async () => { if (fail) throw new Error('boom') },
    now: () => clock,
    intervalMs: 60_000,
  })
  await live.runOnce()
  assert.equal(live.snapshot().failures, 1)
  fail = false
  await live.runOnce()
  assert.equal(live.snapshot().error, '')
  assert.ok(live.snapshot().lastOkAt > 0)
})

test('start / stop：定时器可停，重复 start 不会叠加', async () => {
  let calls = 0
  const live = createLiveness({ probe: async () => { calls += 1 }, intervalMs: 10_000 })
  live.start()
  live.start()
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(calls, 1, 'start 两次也只探一次')
  live.stop()
  live.stop()
})

test('没有 probe 时安全返回', async () => {
  const live = createLiveness({})
  const state = await live.runOnce()
  assert.equal(state.runs, 0)
})

test('状态说人话：没探过 / 正常 / 失败', () => {
  assert.equal(describeLiveness(undefined).level, 'idle')
  assert.match(describeLiveness({ runs: 0 }).text, /还没探活/)

  const ok = describeLiveness({ runs: 3, failures: 0, error: '', lastProbeAt: 1000, lastOkAt: 1000, latencyMs: 88 }, 1000 + 30_000)
  assert.equal(ok.level, 'ok')
  assert.match(ok.text, /30 秒前/)
  assert.match(ok.text, /88ms/)

  const bad = describeLiveness({ runs: 1, failures: 1, error: 'ETIMEDOUT', lastProbeAt: 0, lastOkAt: 0, latencyMs: 5000 }, 10_000)
  assert.equal(bad.level, 'fail')
  assert.match(bad.text, /ETIMEDOUT/)
})