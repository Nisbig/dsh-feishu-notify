/**
 * 中性通知层单测（不涉及任何平台格式）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { REASONS, ACTIONS, clip, durationText, projectName, describe, describeAction, extractQuestion, messageText } from '../lib/notify.js'
import { summarize, colorValue } from '../lib/channels/shared.js'

/** 固定的样例状态。 */
function state(overrides = {}) {
  return {
    sessionId: 'session-test',
    sessionStart: 1000,
    turnStart: 1000,
    tools: 4,
    lastUser: '把周报整理成 docx',
    lastAssistant: '已生成 output.docx',
    cwd: 'D:\\projects\\日常',
    ...overrides,
  }
}

test('时长渲染', () => {
  assert.equal(durationText(648), '648ms')
  assert.equal(durationText(42000), '42.0s')
  assert.equal(durationText(102000), '1m42s')
  assert.equal(durationText(3723000), '1h02m')
  assert.equal(durationText(Number.NaN), '')
  assert.equal(durationText(-1), '')
})

test('截断压行', () => {
  assert.equal(clip('a\n b   c', 10), 'a b c')
  assert.equal(clip('abcdefghij', 3), 'abc…')
  assert.equal(clip(undefined, 5), '')
})

test('项目名取路径末段', () => {
  assert.equal(projectName('D:\\projects\\日常'), '日常')
  assert.equal(projectName('/home/me/work/'), 'work')
  assert.equal(projectName(''), '')
})

test('消息内容提取', () => {
  assert.equal(messageText('hello'), 'hello')
  assert.equal(messageText([{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }]), 'a\nb')
  assert.equal(messageText(undefined), '')
})

test('describe 计算耗时与字段', () => {
  const info = describe({ reasonKind: 'completed', state: state(), endTime: 43000, startedAt: 1000, maxChars: 400, titlePrefix: 'DSH' })
  assert.equal(info.label, '任务完成')
  assert.equal(info.duration, 42000)
  assert.equal(info.durationText, '42.0s')
  assert.equal(info.project, '日常')
  assert.equal(info.tools, 4)
})

test('未知原因有兜底样式', () => {
  const info = describe({ reasonKind: 'weird', state: state(), endTime: 2000, startedAt: 1000, maxChars: 100 })
  assert.equal(info.emoji, '🔔')
  assert.equal(info.color, 'blue')
})

test('describeAction 三类提醒', () => {
  const approval = describeAction({ kind: 'approval', state: state(), detail: '需要授权', extra: '工具 pwsh', endTime: 5000 })
  assert.equal(approval.label, '等待你确认')
  assert.equal(approval.emoji, '🔐')
  assert.equal(approval.detail, '需要授权')
  assert.equal(approval.extra, '工具 pwsh')
  assert.equal(approval.project, '日常')
  assert.equal(describeAction({ kind: 'question', state: state(), detail: 'x' }).color, 'blue')
  assert.equal(describeAction({ kind: 'goalBlocked', state: state(), detail: 'x' }).color, 'red')
})

test('summarize：轮次通知变中性片段', () => {
  const info = describe({ reasonKind: 'completed', state: state(), endTime: 43000, startedAt: 1000, maxChars: 400 })
  const summary = summarize(info)
  assert.equal(summary.action, false)
  assert.equal(summary.title, '✅ 任务完成 · 日常')
  assert.ok(summary.head.some((line) => line === '项目：日常'))
  assert.ok(summary.head.some((line) => line.startsWith('任务：把周报整理成 docx')))
  assert.ok(summary.head.some((line) => line.startsWith('结果：任务完成')))
  assert.ok(summary.head.some((line) => line.includes('耗时 42.0s · 工具 4 次')))
  assert.equal(summary.body, '已生成 output.docx')
  assert.match(summary.footer, /session session-test/)
  assert.match(summary.plain, /最终回答：已生成 output\.docx/)
})

test('summarize：提醒通知不带“最终回答”', () => {
  const info = describeAction({ kind: 'question', state: state(), detail: '要覆盖吗？', extra: '工具 ask_user_question', endTime: 5000 })
  const summary = summarize(info)
  assert.equal(summary.action, true)
  assert.equal(summary.body, '')
  assert.ok(summary.head.some((line) => line.startsWith('需要你处理：要覆盖吗？')))
  assert.ok(summary.head.some((line) => line.startsWith('线索：工具 ask_user_question')))
  assert.equal(summary.plain.includes('最终回答'), false)
})

test('颜色映射', () => {
  assert.equal(colorValue('green'), 0x2eb67d)
  assert.equal(colorValue('unknown'), 0x9aa0a6)
})

test('从工具参数里抽问题', () => {
  assert.equal(extractQuestion(JSON.stringify({ questions: [{ question: '继续吗？' }] })), '继续吗？')
  assert.equal(extractQuestion(JSON.stringify({ question: '选哪个？' })), '选哪个？')
  assert.equal(extractQuestion(JSON.stringify({ questions: [{ header: '确认' }, { header: '范围' }] })), '确认')
  assert.equal(extractQuestion(JSON.stringify({ questions: [{}, {}] })), '2 个问题待回答')
  assert.equal(extractQuestion('not json'), '')
  assert.equal(extractQuestion(JSON.stringify({ question: 'x'.repeat(300) })).endsWith('…'), true)
})

test('原因与动作映射覆盖全部取值', async () => {
  const { EVENT_KINDS } = await import('../lib/config.js')
  for (const kind of EVENT_KINDS) assert.ok(REASONS[kind], `缺少 ${kind} 的样式`)
  for (const kind of ['approval', 'question', 'goalBlocked']) assert.ok(ACTIONS[kind], `缺少 ${kind} 的样式`)
})