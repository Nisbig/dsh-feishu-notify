/**
 * 推送内容结构：思考过程默认过滤、字段可单独关掉。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { messageText, describe } from '../lib/notify.js'
import { resolveContent, CONTENT_KEYS, DEFAULTS } from '../lib/config.js'

test('抽文本：默认丢掉思考过程，只留正式回答', () => {
  const content = [
    { type: 'reasoning', text: '让我想想……先看文件' },
    { type: 'text', text: '已经改好了' },
    { type: 'thinking', text: '再检查一遍' },
  ]
  assert.equal(messageText(content), '已经改好了')
  assert.match(messageText(content, { reasoning: true }), /让我想想/)
  assert.match(messageText(content, { reasoning: true }), /再检查一遍/)
})

test('抽文本：字符串 / 缺 type 的 part 照常保留', () => {
  assert.equal(messageText('纯字符串'), '纯字符串')
  assert.equal(messageText([{ text: '没有 type' }]), '没有 type')
  assert.equal(messageText([{ type: 'tool-call', name: 'x' }]), '', '没有 text 的 part 跳过')
  assert.equal(messageText(undefined), '')
})

test('resolveContent：只认已知键，缺省用默认值', () => {
  const resolved = resolveContent({ answer: false, reasoning: true, nonsense: 1 })
  assert.equal(resolved.answer, false)
  assert.equal(resolved.reasoning, true)
  assert.equal(resolved.tools, DEFAULTS.content.tools, '没写的保持默认')
  assert.equal(Object.hasOwn(resolved, 'nonsense'), false)
  assert.deepEqual(Object.keys(resolveContent({})), CONTENT_KEYS)
})

/** 造一份会话状态。 */
function sampleState() {
  return {
    sessionId: 'session-abc',
    cwd: 'D:\\proj\\demo',
    sessionStart: Date.now() - 60_000,
    tools: 7,
    lastUser: '把周报整理成 docx',
    lastAssistant: '已生成，共 4 页。',
  }
}

test('describe：关掉的字段变空，没关的保留', () => {
  const full = describe({ reasonKind: 'completed', state: sampleState(), endTime: Date.now(), maxChars: 0, content: resolveContent({}) })
  assert.equal(full.project, 'demo')
  assert.equal(full.prompt, '把周报整理成 docx')
  assert.equal(full.answer, '已生成，共 4 页。')
  assert.equal(full.tools, 7)
  assert.ok(full.durationText !== '')
  assert.ok(full.time !== '')
  assert.equal(full.session, 'session-abc')

  const slim = describe({
    reasonKind: 'completed',
    state: sampleState(),
    endTime: Date.now(),
    maxChars: 0,
    content: resolveContent({ answer: false, tools: false, duration: false, time: false, session: false, project: false }),
  })
  assert.equal(slim.project, '')
  assert.equal(slim.answer, '')
  assert.equal(slim.tools, 0)
  assert.equal(slim.durationText, '')
  assert.equal(slim.time, '')
  assert.equal(slim.session, '')
  assert.equal(slim.prompt, '把周报整理成 docx', '没关的仍然保留')
})

test('describe：不传 content 时全开（老行为不变）', () => {
  const info = describe({ reasonKind: 'completed', state: sampleState(), endTime: Date.now(), maxChars: 0 })
  assert.equal(info.answer, '已生成，共 4 页。')
  assert.equal(info.tools, 7)
})