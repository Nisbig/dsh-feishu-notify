/**
 * 消息渲染与投递单测。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import {
  REASONS,
  ACTIONS,
  clip,
  durationText,
  projectName,
  describe,
  describeAction,
  buildCardMessage,
  buildTextMessage,
  buildMessage,
  buildActionCard,
  buildActionText,
  buildActionMessage,
  extractQuestion,
  feishuSign,
  postToFeishu,
  messageText,
} from '../lib/notify.js'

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
  assert.equal(projectName(undefined), '')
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
  assert.equal(info.titlePrefix, 'DSH')
})

test('未知原因有兜底样式', () => {
  const info = describe({ reasonKind: 'weird', state: state(), endTime: 2000, startedAt: 1000, maxChars: 100 })
  assert.equal(info.emoji, '🔔')
  assert.equal(info.color, 'blue')
})

test('卡片消息结构', () => {
  const info = describe({ reasonKind: 'completed', state: state(), endTime: 43000, startedAt: 1000, maxChars: 400, titlePrefix: 'DSH' })
  const message = buildCardMessage(info)
  assert.equal(message.msg_type, 'interactive')
  assert.equal(message.card.header.template, 'green')
  assert.match(message.card.header.title.content, /✅ 任务完成 · 日常/)
  const text = message.card.elements[0].text.content
  assert.match(text, /\*\*项目\*\*：日常/)
  assert.match(text, /\*\*任务\*\*：把周报整理成 docx/)
  assert.match(text, /耗时 42\.0s · 工具 4 次/)
  assert.match(message.card.elements[2].text.content, /已生成 output\.docx/)
  const note = message.card.elements.at(-1).elements[0].content
  assert.match(note, /session session-test/)
})

test('没有回答时卡片省略回答段', () => {
  const info = describe({ reasonKind: 'blocked', state: state({ lastAssistant: '' }), endTime: 2000, startedAt: 1000, maxChars: 100 })
  const message = buildCardMessage(info)
  assert.equal(message.card.elements.some((element) => element.tag === 'hr'), false)
  assert.equal(message.card.header.template, 'orange')
})

test('文本消息结构', () => {
  const info = describe({ reasonKind: 'error', state: state(), endTime: 2000, startedAt: 1000, maxChars: 100 })
  const message = buildTextMessage(info)
  assert.equal(message.msg_type, 'text')
  assert.match(message.content.text, /❌ 任务出错 · 日常/)
  assert.match(message.content.text, /最终回答：已生成 output\.docx/)
})

test('buildMessage 按 format 选择', () => {
  const info = describe({ reasonKind: 'completed', state: state(), endTime: 2000, startedAt: 1000, maxChars: 100 })
  assert.equal(buildMessage({ format: 'text' }, info).msg_type, 'text')
  assert.equal(buildMessage({ format: 'card' }, info).msg_type, 'interactive')
})

test('加签算法与飞书一致', () => {
  const timestamp = '1700000000'
  const secret = 'btTEgUL5kkFVjjJHyN9Dng'
  const expected = crypto.createHmac('sha256', `${timestamp}\n${secret}`).update('').digest('base64')
  assert.equal(feishuSign(secret, timestamp), expected)
})

test('投递成功返回体', async () => {
  const calls = []
  const result = await postToFeishu('https://example.test/hook', {
    message: { msg_type: 'text', content: { text: 'hi' } },
    secret: 's3cret',
    timeoutMs: 1000,
    fetchImpl: async (url, init) => {
      calls.push({ url, init })
      return { ok: true, status: 200, text: async () => '{"code":0,"msg":"success"}' }
    },
  })
  assert.equal(result.ok, true)
  assert.equal(calls.length, 1)
  const payload = JSON.parse(calls[0].init.body)
  assert.equal(payload.msg_type, 'text')
  assert.ok(payload.timestamp)
  assert.equal(payload.sign, feishuSign('s3cret', payload.timestamp))
  assert.equal(calls[0].init.headers['Content-Type'], 'application/json')
})

test('飞书业务错误码会抛错', async () => {
  await assert.rejects(
    () => postToFeishu('https://example.test/hook', {
      message: { msg_type: 'text', content: { text: 'hi' } },
      timeoutMs: 1000,
      fetchImpl: async () => ({ ok: true, status: 200, text: async () => '{"code":19001,"msg":"param invalid"}' }),
    }),
    /feishu rejected: code=19001 param invalid/,
  )
})

test('HTTP 500 会抛错', async () => {
  await assert.rejects(
    () => postToFeishu('https://example.test/hook', {
      message: { msg_type: 'text', content: { text: 'hi' } },
      timeoutMs: 1000,
      fetchImpl: async () => ({ ok: false, status: 500, text: async () => 'boom' }),
    }),
    /feishu rejected: HTTP 500/,
  )
})

test('响应不是 JSON 但 2xx 也算成功', async () => {
  const result = await postToFeishu('https://example.test/hook', {
    message: { msg_type: 'text', content: { text: 'hi' } },
    timeoutMs: 1000,
    fetchImpl: async () => ({ ok: true, status: 204, text: async () => '' }),
  })
  assert.equal(result.ok, true)
})

test('原因映射覆盖全部事件', async () => {
  const { EVENT_KINDS } = await import('../lib/config.js')
  for (const kind of EVENT_KINDS) assert.ok(REASONS[kind], `缺少 ${kind} 的样式`)
})

test('需要处理的提醒：卡片结构', () => {
  const info = describeAction({ kind: 'approval', state: state(), detail: '需要 danger-full-access', extra: '工具 pwsh', endTime: 5000 })
  const message = buildActionCard(info)
  assert.equal(message.msg_type, 'interactive')
  assert.equal(message.card.header.template, 'orange')
  assert.match(message.card.header.title.content, /🔐 等待你确认 · 日常/)
  const body = message.card.elements[0].text.content
  assert.match(body, /\*\*需要你处理\*\*：需要 danger-full-access/)
  assert.match(body, /\*\*线索\*\*：工具 pwsh/)
  assert.match(message.card.elements.at(-1).elements[0].content, /session session-test/)
})

test('需要处理的提醒：三类样式', () => {
  assert.equal(ACTIONS.approval.emoji, '🔐')
  assert.equal(ACTIONS.question.emoji, '❓')
  assert.equal(ACTIONS.goalBlocked.emoji, '⛔')
  const text = buildActionText(describeAction({ kind: 'question', state: state(), detail: '要覆盖吗？', endTime: 5000 }))
  assert.equal(text.msg_type, 'text')
  assert.match(text.content.text, /❓ 等待你回答 · 日常/)
  assert.match(text.content.text, /要覆盖吗/)
})

test('buildActionMessage 按 format 选择', () => {
  const info = describeAction({ kind: 'goalBlocked', state: state(), detail: '轮次上限', endTime: 5000 })
  assert.equal(buildActionMessage({ format: 'text' }, info).msg_type, 'text')
  assert.equal(buildActionMessage({ format: 'card' }, info).msg_type, 'interactive')
})

test('从工具参数里抽问题', () => {
  assert.equal(extractQuestion(JSON.stringify({ questions: [{ question: '继续吗？' }] })), '继续吗？')
  assert.equal(extractQuestion(JSON.stringify({ question: '选哪个？' })), '选哪个？')
  assert.equal(extractQuestion(JSON.stringify({ questions: [{ header: '确认' }, { header: '范围' }] })), '确认')
  assert.equal(extractQuestion(JSON.stringify({ questions: [{}, {}] })), '2 个问题待回答')
  assert.equal(extractQuestion('{}'), '')
  assert.equal(extractQuestion('not json'), '')
  assert.equal(extractQuestion(undefined), '')
  assert.equal(extractQuestion(JSON.stringify({ question: 'x'.repeat(300) })).endsWith('…'), true)
})