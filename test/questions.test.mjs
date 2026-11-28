/**
 * 问题侧的逻辑：回复解析、待答登记、卡片结构。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  parseQuestionReply, createQuestionHub, questionCard, questionResultCard, MAX_BUTTON_OPTIONS,
} from '../lib/questions.js'

const withOptions = (labels, extra = {}) => ({
  id: 'q1',
  question: '这次发版走哪条线？',
  options: labels.map((label) => ({ label })),
  ...extra,
})

test('回复解析：编号、标签、多选、自定义', () => {
  const single = withOptions(['staging', 'prod', 'canary'])
  assert.deepEqual(parseQuestionReply('1', single), { selected: ['staging'], matched: true })
  assert.deepEqual(parseQuestionReply('3', single), { selected: ['canary'], matched: true })
  // 单选给多个 → 只取第一个
  assert.equal(parseQuestionReply('1 2', single).selected.length, 1)
  assert.deepEqual(parseQuestionReply('2 3', single).selected, ['prod'], )

  // 直接打标签
  assert.deepEqual(parseQuestionReply('prod', single), { selected: ['prod'], matched: true })

  // 多选题：1 3 / 1,3 / 1，3
  const multi = withOptions(['A', 'B', 'C'], { multiSelect: true })
  assert.deepEqual(parseQuestionReply('1 3', multi).selected, ['A', 'C'])
  assert.deepEqual(parseQuestionReply('1,3', multi).selected, ['A', 'C'])
  assert.deepEqual(parseQuestionReply('1，3', multi).selected, ['A', 'C'])

  // 认不出编号 → 当自定义回答
  const custom = parseQuestionReply('我想用蓝绿部署', single)
  assert.deepEqual(custom, { selected: [], custom: '我想用蓝绿部署', matched: true })

  // 越界编号 → 也算自定义（不猜）
  assert.equal(parseQuestionReply('9', single).custom, '9')
  assert.equal(parseQuestionReply('', single).matched, false)
})

test('待答登记：按钮点击落定，答案形状符合宿主要求', async () => {
  const hub = createQuestionHub()
  const pending = hub.register(withOptions(['staging', 'prod']))
  assert.ok(pending)
  assert.equal(hub.size, 1)
  assert.deepEqual(hub.list().map((item) => item.options), [2])

  const verdict = hub.resolveById('q1', ['prod'], { byUserId: 'ou_me' })
  assert.equal(verdict.ok, true)
  assert.deepEqual(await pending.promise, { answers: [{ id: 'q1', selected: ['prod'] }] })
  assert.equal(hub.size, 0)
  // 再点一次无效
  assert.equal(hub.resolveById('q1', ['prod']).ok, false)
})

test('待答登记：文字回复（编号/自定义/多选）', async () => {
  const hub = createQuestionHub()
  const first = hub.register(withOptions(['A', 'B'], { id: 'q1' }))
  const byIndex = hub.resolveByText('2', { byUserId: 'ou_me' })
  assert.equal(byIndex.ok, true)
  assert.deepEqual(await first.promise, { answers: [{ id: 'q1', selected: ['B'] }] })

  const second = hub.register(withOptions(['A', 'B', 'C'], { id: 'q2', multiSelect: true }))
  const byMulti = hub.resolveByText('1 3', { byUserId: 'ou_me' })
  assert.equal(byMulti.ok, true)
  assert.deepEqual(await second.promise, { answers: [{ id: 'q2', selected: ['A', 'C'] }] })

  const third = hub.register(withOptions(['A', 'B'], { id: 'q3' }))
  const byCustom = hub.resolveByText('都不合适，用灰度', { byUserId: 'ou_me' })
  assert.equal(byCustom.ok, true)
  const answer = (await third.promise).answers[0]
  assert.deepEqual(answer.selected, [])
  assert.equal(answer.custom, '都不合适，用灰度')
})

test('待答登记：无权的人不生效、没有待答时不消费文本', async () => {
  const hub = createQuestionHub()
  assert.equal(hub.resolveByText('1'), undefined, '没有待答问题时不该消费')
  const pending = hub.register(withOptions(['A', 'B']))
  const denied = hub.resolveByText('1', { byUserId: 'ou_other', allowedUserIds: ['ou_me'] })
  assert.equal(denied.ok, false)
  assert.equal(denied.reason, 'not-allowed')
  assert.equal(hub.size, 1)
  assert.equal(hub.resolveById('q1', ['A'], { byUserId: 'ou_other', allowedUserIds: ['ou_me'] }).ok, false)
  hub.abandon('q1')
  assert.equal(await pending.promise, undefined)
})

test('超时返回 undefined（调用方据此回落 next()）', async () => {
  const hub = createQuestionHub({ timeoutMs: 1000 })
  const pending = hub.register(withOptions(['A']))
  const started = Date.now()
  // 同 interactions.test.mjs：超时定时器是 unref 的，测试要自己保住事件循环，
  // 否则 Promise 永远 pending，后面的用例会被 cancelledByParent 连坐。
  const keepAlive = setTimeout(() => {}, 5000)
  try {
    assert.equal(await pending.promise, undefined)
  } finally {
    clearTimeout(keepAlive)
  }
  assert.ok(Date.now() - started >= 900)
  assert.equal(hub.size, 0)
})

test('卡片：少选项给按钮，多选项/多选退化成编号清单', () => {
  const few = questionCard({ pending: { id: 'q1', header: '发版', question: '走哪条？', options: [{ label: 'staging' }, { label: 'prod' }] }, timeoutMs: 60_000 })
  const action = few.card.elements.find((item) => item.tag === 'action')
  assert.equal(action.actions.length, 2)
  assert.deepEqual(action.actions[1].value, { kind: 'question', id: 'q1', selected: ['prod'] })
  assert.match(few.card.header.title.content, /等待你回答/)

  const many = Array.from({ length: MAX_BUTTON_OPTIONS + 2 }, (_, index) => ({ label: `opt${index + 1}` }))
  const lots = questionCard({ pending: { id: 'q2', question: '选一个', options: many }, timeoutMs: 60_000 })
  assert.equal(lots.card.elements.find((item) => item.tag === 'action'), undefined, '超过 5 个不该出按钮')
  const listed = lots.card.elements[1].text.content
  assert.match(listed, /\*\*1\.\*\* opt1/)
  assert.match(lots.card.elements.at(-1).elements[0].content, /回复编号/)

  const multi = questionCard({ pending: { id: 'q3', question: '多选', multiSelect: true, options: [{ label: 'A' }, { label: 'B' }] }, timeoutMs: 30_000 })
  assert.equal(multi.card.elements.find((item) => item.tag === 'action'), undefined, '多选题不出按钮')
  assert.match(multi.card.elements.at(-1).elements[0].content, /「1 3」/)
})

test('结果卡片：显示选中项或自定义回答', () => {
  const chosen = questionResultCard({ pending: { header: '发版', question: '走哪条？' }, answer: { selected: ['prod'] }, byUserId: 'ou_me' })
  assert.equal(chosen.header.template, 'green')
  assert.match(chosen.elements[0].text.content, /prod/)
  assert.match(chosen.elements[0].text.content, /ou_me/)

  const custom = questionResultCard({ pending: { question: '走哪条？' }, answer: { selected: [], custom: '蓝绿部署' } })
  assert.match(custom.elements[0].text.content, /蓝绿部署/)
})
test('多选题卡片：用原生多选 + 提交按钮', () => {
  const card = questionCard({
    pending: {
      id: 'q9',
      question: '选几个水果',
      options: [{ label: '苹果' }, { label: '葡萄', description: '紫的' }, { label: '西瓜' }],
      multiSelect: true,
    },
    timeoutMs: 60_000,
  })
  const form = card.card.elements.find((item) => item.tag === 'form')
  assert.ok(form, '多选应当用 form')
  const select = form.elements.find((item) => item.tag === 'multi_select_static')
  assert.ok(select, '应当有 multi_select_static')
  assert.equal(select.name, 'choice:q9', '字段名带问题 id，提交时才能认准')
  assert.deepEqual(select.options.map((item) => item.value), ['苹果', '葡萄', '西瓜'])
  const submit = form.elements.find((item) => item.tag === 'button')
  assert.equal(submit.form_action_type, 'submit')
  assert.deepEqual(submit.value, { kind: 'question-submit', id: 'q9' })
  // 编号文本仍然保留，作为文字回复的退路
  assert.match(JSON.stringify(card), /1\..*苹果/)
})

test('单选题（选项 > 5）：也用表单，而不是一堆按钮', () => {
  const options = Array.from({ length: 7 }, (_, index) => ({ label: `选项${index + 1}` }))
  const card = questionCard({ pending: { id: 'q10', question: '选一个', options, multiSelect: false }, timeoutMs: 60_000 })
  assert.ok(card.card.elements.some((item) => item.tag === 'form'))
  assert.equal(card.card.elements.some((item) => item.tag === 'action'), false, '不该再出按钮行')
})