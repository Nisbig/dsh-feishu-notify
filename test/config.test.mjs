/**
 * 配置模块单测。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { DEFAULTS, EVENT_KINDS, resolveConfig, mergeSubmitted, publicConfig, normalizeWebhooks } from '../lib/config.js'

/** 读 package.json 的版本。 */
function packageVersion() {
  return JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
}

test('版本号与 package.json 一致', async () => {
  const { VERSION } = await import('../lib/index.js')
  assert.equal(VERSION, packageVersion())
})

test('默认值可被空输入解析出来', () => {
  const config = resolveConfig(undefined)
  assert.deepEqual(config.webhook, [])
  assert.deepEqual(config.events, DEFAULTS.events)
  assert.equal(config.format, 'card')
  assert.equal(config.uiPrefix, '/plugins/feishu-notify')
  assert.equal(config.notifyApprovals, true)
  assert.equal(config.notifyUserQuestions, true)
  assert.equal(config.notifyGoalBlocked, false)
})

test('需要处理的提醒开关只认布尔语义', () => {
  assert.equal(resolveConfig({ notifyApprovals: false }).notifyApprovals, false)
  assert.equal(resolveConfig({ notifyApprovals: 'no' }).notifyApprovals, true)
  assert.equal(resolveConfig({ notifyUserQuestions: false }).notifyUserQuestions, false)
  assert.equal(resolveConfig({ notifyGoalBlocked: true }).notifyGoalBlocked, true)
  assert.equal(resolveConfig({ notifyGoalBlocked: 'yes' }).notifyGoalBlocked, false)
})

test('webhook 归一化：字符串、数组、非法值', () => {
  assert.deepEqual(normalizeWebhooks('https://a.example/hook'), ['https://a.example/hook'])
  assert.deepEqual(normalizeWebhooks([' https://a.example/hook ', '', 'ftp://bad']), ['https://a.example/hook'])
  assert.deepEqual(normalizeWebhooks(undefined), [])
  const config = resolveConfig({ webhook: 'https://a.example/hook' })
  assert.deepEqual(config.webhook, ['https://a.example/hook'])
})

test('事件过滤会丢掉未知原因并保底默认值', () => {
  assert.deepEqual(resolveConfig({ events: ['completed', 'nonsense'] }).events, ['completed'])
  assert.deepEqual(resolveConfig({ events: [] }).events, DEFAULTS.events)
  assert.deepEqual(resolveConfig({ events: EVENT_KINDS }).events, EVENT_KINDS)
})

test('数值字段有上下限', () => {
  assert.equal(resolveConfig({ maxChars: 5 }).maxChars, 40)
  assert.equal(resolveConfig({ maxChars: 99999 }).maxChars, 4000)
  assert.equal(resolveConfig({ minDurationMs: -5 }).minDurationMs, 0)
  assert.equal(resolveConfig({ timeoutMs: 10 }).timeoutMs, 1000)
})

test('uiPrefix 必须以斜杠开头并去掉尾部斜杠', () => {
  assert.equal(resolveConfig({ uiPrefix: '/plugins/x/' }).uiPrefix, '/plugins/x')
  assert.equal(resolveConfig({ uiPrefix: 'plugins/x' }).uiPrefix, DEFAULTS.uiPrefix)
})

test('未知字段不会泄漏进配置', () => {
  const config = resolveConfig({ webhook: [], evil: 'x' })
  assert.equal(Object.hasOwn(config, 'evil'), false)
})

test('mergeSubmitted 保留未提交字段', () => {
  const current = resolveConfig({ webhook: ['https://a.example/hook'], maxChars: 500, events: ['completed'] })
  const next = mergeSubmitted(current, { format: 'text' })
  assert.equal(next.format, 'text')
  assert.equal(next.maxChars, 500)
  assert.deepEqual(next.events, ['completed'])
  assert.deepEqual(next.webhook, ['https://a.example/hook'])
})

test('mergeSubmitted 归一化提交值', () => {
  const current = resolveConfig({})
  const next = mergeSubmitted(current, { webhook: ['https://b.example/hook', 'bad'], maxChars: 10, events: ['error', 'unknown'] })
  assert.deepEqual(next.webhook, ['https://b.example/hook'])
  assert.equal(next.maxChars, 40)
  assert.deepEqual(next.events, ['error'])
})

test('publicConfig 不泄漏密钥', () => {
  const view = publicConfig(resolveConfig({ secret: 'top-secret', webhook: ['https://a.example/hook'] }))
  assert.equal(view.secretSet, true)
  assert.equal(Object.hasOwn(view, 'secret'), false)
  assert.equal(JSON.stringify(view).includes('top-secret'), false)
  assert.equal(publicConfig(resolveConfig({})).secretSet, false)
})