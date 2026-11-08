/**
 * 问答接线：宿主瀑布 → 发卡片 → 文字/按钮 → 返回 `{ answers }`；以及回落与双通道。
 */
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { apply } from '../lib/index.js'
import { fakeCtx, fakeWebServer, fakeRequest, fakeResponse, waitFor, closeAllServers } from './helpers.mjs'

after(closeAllServers)

const PREFIX = '/plugins/feishu-notify'
const CALLBACK = `${PREFIX}/callback`

/** 拦截飞书接口，记录发出的消息体。 */
function mockFeishu() {
  const sent = []
  const original = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    const target = String(url)
    if (target.includes('tenant_access_token')) return { json: async () => ({ code: 0, tenant_access_token: 'tok-q', expire: 7200 }) }
    if (target.includes('/im/v1/messages')) {
      sent.push({ url: target, body: JSON.parse(init.body) })
      return { json: async () => ({ code: 0, data: { message_id: 'om_q' } }) }
    }
    throw new Error(`未预期的请求：${target}`)
  }
  return { sent, restore: () => { globalThis.fetch = original } }
}

/** 挂载插件。`dualQuestions` 默认关：多数用例验证「飞书单通道接管」。 */
function mount(appId, { dualQuestions = false, extraServices = {} } = {}) {
  const webServer = fakeWebServer()
  const entry = { options: { id: 'feishu-notify', name: 'dsh-feishu-notify', config: {} }, fiber: { state: 2 } }
  const mounted = fakeCtx({ roots: [{ id: 'root' }], webServer, entry, extraServices })
  apply(mounted.ctx, {
    channels: { feishu: { enabled: true, useAppBot: true, appId, appSecret: 'sec', receiveChatIds: ['oc_dm'] } },
    inbound: { enabled: true, dryRun: false, requirePrefix: false, allowedChatIds: ['oc_dm'], allowedUserIds: ['ou_me'] },
    interactive: { enabled: true, timeoutMs: 60_000, cardTransport: 'webhook', allowFromUsers: ['ou_me'], dualQuestions },
  })
  const questionHandler = (mounted.ctx.handlers.get('user-questions/request') ?? [])[0]
  assert.ok(questionHandler, '没有接管 user-questions/request')
  const page = webServer.routes.find((item) => item.path === PREFIX)
  assert.ok(page, '配置页路由未注册')
  return { ...mounted, page, callback: webServer.routes.find((item) => item.path === CALLBACK), questionHandler }
}

async function postCallback(route, body) {
  const res = fakeResponse()
  await route.handler(fakeRequest({ method: 'POST', url: CALLBACK, body }), res)
  if (res.state.status === 0) await waitFor(() => res.state.status !== 0, 'callback')
  return res
}

/** 造一个单问题请求（带 3 个选项）。 */
function questionRequest({ id = 'q1', multiSelect = false } = {}) {
  return {
    agent: { session: { id: 'root' } },
    questions: [{
      id,
      header: '发版',
      question: '走哪条线？',
      options: [
        { label: 'staging', description: '预发' },
        { label: 'prod', description: '生产' },
        { label: 'canary' },
      ],
      multiSelect,
    }],
  }
}

function textEvent(text, { userId = 'ou_me' } = {}) {
  return {
    schema: '2.0',
    header: { event_type: 'im.message.receive_v1', token: 'tok' },
    event: {
      sender: { sender_id: { open_id: userId } },
      message: { chat_id: 'oc_dm', chat_type: 'p2p', message_id: 'om_1', content: JSON.stringify({ text }), mentions: [] },
    },
  }
}

function cardEvent(value, { openId = 'ou_me' } = {}) {
  return { schema: '2.0', header: { event_type: 'card.action.trigger', token: 'tok' }, event: { operator: { open_id: openId }, action: { value } } }
}

test('问答：发选项卡片，文字回「2」后返回对应选项', async () => {
  const feishu = mockFeishu()
  try {
    const { callback, questionHandler } = mount('cli_q_text')
    let nextCalled = false
    const answerPromise = questionHandler(questionRequest(), () => { nextCalled = true; return Promise.resolve({ answers: [] }) })

    await waitFor(() => feishu.sent.length === 1, '问答卡片')
    const card = JSON.parse(feishu.sent[0].body.content)
    const action = card.elements.find((item) => item.tag === 'action')
    assert.equal(action.actions.length, 3)
    assert.deepEqual(action.actions[1].value, { kind: 'question', id: 'q1', selected: ['prod'] })

    const res = await postCallback(callback, textEvent('2'))
    assert.equal(res.json().question, 'prod')

    const answers = await answerPromise
    assert.deepEqual(answers, { answers: [{ id: 'q1', selected: ['prod'] }] })
    assert.equal(nextCalled, false)
  } finally {
    feishu.restore()
  }
})

test('问答：点按钮生效，并回一个已回答的结果卡', async () => {
  const feishu = mockFeishu()
  try {
    const { callback, questionHandler } = mount('cli_q_button')
    const answerPromise = questionHandler(questionRequest({ id: 'q2' }), () => Promise.resolve({ answers: [] }))
    await waitFor(() => feishu.sent.length === 1, '问答卡片')

    const res = await postCallback(callback, cardEvent({ kind: 'question', id: 'q2', selected: ['canary'] }))
    const payload = res.json()
    assert.equal(payload.toast.type, 'success')
    assert.match(payload.toast.content, /已回答/)
    assert.match(payload.card.data.elements[0].text.content, /canary/)

    assert.deepEqual(await answerPromise, { answers: [{ id: 'q2', selected: ['canary'] }] })
  } finally {
    feishu.restore()
  }
})

test('问答：多选题发编号清单（无按钮），回「1 3」选中两个', async () => {
  const feishu = mockFeishu()
  try {
    const { callback, questionHandler } = mount('cli_q_multi')
    const answerPromise = questionHandler(questionRequest({ id: 'q3', multiSelect: true }), () => Promise.resolve({ answers: [] }))
    await waitFor(() => feishu.sent.length === 1, '问答卡片')

    const card = JSON.parse(feishu.sent[0].body.content)
    assert.equal(card.elements.find((item) => item.tag === 'action'), undefined, '多选题不该出按钮')
    assert.match(card.elements.at(-1).elements[0].content, /「1 3」/)

    const res = await postCallback(callback, textEvent('1 3'))
    assert.equal(res.json().question, 'staging、canary')
    assert.deepEqual(await answerPromise, { answers: [{ id: 'q3', selected: ['staging', 'canary'] }] })
  } finally {
    feishu.restore()
  }
})

test('问答：不是编号的文字当作自定义回答', async () => {
  const feishu = mockFeishu()
  try {
    const { callback, questionHandler } = mount('cli_q_custom')
    const answerPromise = questionHandler(questionRequest({ id: 'q4' }), () => Promise.resolve({ answers: [] }))
    await waitFor(() => feishu.sent.length === 1, '问答卡片')

    await postCallback(callback, textEvent('都别用，走蓝绿'))
    const answers = await answerPromise
    assert.deepEqual(answers.answers[0].selected, [])
    assert.equal(answers.answers[0].custom, '都别用，走蓝绿')
  } finally {
    feishu.restore()
  }
})

test('问答：一次问多个问题时交还 GUI（避免答案错位）', async () => {
  const feishu = mockFeishu()
  try {
    const { questionHandler } = mount('cli_q_many')
    let nextCalled = false
    const result = await questionHandler(
      { agent: { session: { id: 'root' } }, questions: [{ id: 'a', question: '一？' }, { id: 'b', question: '二？' }] },
      () => { nextCalled = true; return Promise.resolve({ answers: [] }) },
    )
    assert.equal(nextCalled, true)
    assert.deepEqual(result, { answers: [] })
    assert.equal(feishu.sent.length, 0, '不该发卡片')
  } finally {
    feishu.restore()
  }
})

test('问答自检接口：发卡片、回编号、把结论回显', async () => {
  const feishu = mockFeishu()
  try {
    const { page, callback } = mount('cli_q_selftest')
    const pageRes = fakeResponse()
    await page.handler(fakeRequest({ url: PREFIX }), pageRes)
    const token = pageRes.state.body.match(/name="feishu-notify-token" content="([^"]+)"/)[1]

    const res = fakeResponse()
    const pendingResponse = Promise.resolve(
      page.handler(fakeRequest({ method: 'POST', url: `${PREFIX}/api/question-test`, headers: { 'x-feishu-notify-token': token }, body: {} }), res),
    )
    await waitFor(() => feishu.sent.length === 1, '自检问答卡片')
    const card = JSON.parse(feishu.sent[0].body.content)
    const action = card.elements.find((item) => item.tag === 'action')
    const id = action.actions[0].value.id

    await postCallback(callback, cardEvent({ kind: 'question', id, selected: ['选项 B'] }))
    await pendingResponse
    assert.equal(res.state.status, 200)
    assert.equal(res.json().outcome, '选项 B')
  } finally {
    feishu.restore()
  }
})

test('双通道：电脑先答 → 返回电脑答案，并给飞书补一条「已在电脑上回答」', async () => {
  const feishu = mockFeishu()
  try {
    const { questionHandler } = mount('cli_q_dual_gui', { dualQuestions: true })
    const answer = await questionHandler(
      questionRequest({ id: 'qd1' }),
      () => Promise.resolve({ answers: [{ id: 'qd1', selected: ['prod'] }] }),
    )
    assert.deepEqual(answer, { answers: [{ id: 'qd1', selected: ['prod'] }] })
    // 电脑先答时：卡片已经发出，另外补一条纯文本提示，告诉用户飞书这张作废
    assert.equal(feishu.sent.length, 2, '应当是一条卡片 + 一条提示')
    assert.equal(feishu.sent[0].body.msg_type, 'interactive')
    assert.equal(feishu.sent[1].body.msg_type, 'text')
    assert.match(String(feishu.sent[1].body.content), /电脑上回答/)
  } finally {
    feishu.restore()
  }
})

test('双通道：飞书先答 → 返回飞书答案，并把答案同步回宿主', async () => {
  const feishu = mockFeishu()
  const answered = []
  try {
    const { callback, questionHandler } = mount('cli_q_dual_feishu', {
      dualQuestions: true,
      extraServices: {
        userQuestions: {
          answer: async (agent, callId, value) => {
            answered.push({ agentSession: agent?.session?.id, callId, value })
            return true
          },
        },
      },
    })
    // 电脑那侧永远不答（模拟「人在外面」）
    const pending = questionHandler(
      { agent: { session: { id: 'root' } }, wait: { callId: 'call-9' }, questions: questionRequest({ id: 'qd2' }).questions },
      () => new Promise(() => {}),
    )

    await waitFor(() => feishu.sent.length === 1, '问答卡片')
    const card = JSON.parse(feishu.sent[0].body.content)
    const action = card.elements.find((item) => item.tag === 'action')
    const id = action.actions[0].value.id
    await postCallback(callback, cardEvent({ kind: 'question', id, selected: ['canary'] }))

    const answer = await pending
    assert.deepEqual(answer, { answers: [{ id: 'qd2', selected: ['canary'] }] })
    assert.equal(answered.length, 1, '应当把答案同步回宿主')
    assert.equal(answered[0].callId, 'call-9')
    assert.deepEqual(answered[0].value.answers[0].selected, ['canary'])
  } finally {
    feishu.restore()
  }
})
test('问答：多选表单提交后返回多个选中项', async () => {
  const feishu = mockFeishu()
  try {
    const { callback, questionHandler } = mount('cli_q_form')
    const answerPromise = questionHandler(questionRequest({ id: 'qf1', multiSelect: true }), () => Promise.resolve({ answers: [] }))
    await waitFor(() => feishu.sent.length === 1, '问答卡片')

    const card = JSON.parse(feishu.sent[0].body.content)
    const form = card.elements.find((item) => item.tag === 'form')
    assert.ok(form, '多选卡片应当有 form')

    const res = await postCallback(callback, {
      schema: '2.0',
      header: { event_type: 'card.action.trigger', token: 'tok' },
      event: {
        operator: { open_id: 'ou_me' },
        action: { name: 'submit', value: { kind: 'question-submit', id: 'qf1' }, form_value: { choice: ['staging', 'canary'] } },
      },
    })
    const payload = res.json()
    assert.equal(payload.toast.type, 'success')
    assert.deepEqual(await answerPromise, { answers: [{ id: 'qf1', selected: ['staging', 'canary'] }] })
  } finally {
    feishu.restore()
  }
})

test('问答：表单没选就提交 → 提示先选', async () => {
  const feishu = mockFeishu()
  try {
    const { callback, questionHandler } = mount('cli_q_form_empty')
    const answerPromise = questionHandler(questionRequest({ id: 'qf2', multiSelect: true }), () => Promise.resolve({ answers: [] }))
    await waitFor(() => feishu.sent.length === 1, '问答卡片')

    const res = await postCallback(callback, {
      schema: '2.0',
      header: { event_type: 'card.action.trigger', token: 'tok' },
      event: { operator: { open_id: 'ou_me' }, action: { value: { kind: 'question-submit', id: 'qf2' }, form_value: {} } },
    })
    assert.equal(res.json().toast.type, 'error')
    await postCallback(callback, textEvent('2'))
    assert.deepEqual(await answerPromise, { answers: [{ id: 'qf2', selected: ['prod'] }] }, '空提交不该消费掉问题')
  } finally {
    feishu.restore()
  }
})
test('问答自检：?multi=1 发多选表单卡，提交后回显多个选项', async () => {
  const feishu = mockFeishu()
  try {
    const { page, callback } = mount('cli_q_selftest_multi')
    const pageRes = fakeResponse()
    await page.handler(fakeRequest({ url: PREFIX }), pageRes)
    const token = pageRes.state.body.match(/name="feishu-notify-token" content="([^"]+)"/)[1]

    const res = fakeResponse()
    const pendingResponse = Promise.resolve(
      page.handler(fakeRequest({ method: 'POST', url: `${PREFIX}/api/question-test?multi=1`, headers: { 'x-feishu-notify-token': token }, body: {} }), res),
    )
    await waitFor(() => feishu.sent.length === 1, '自检多选卡片')
    const card = JSON.parse(feishu.sent[0].body.content)
    const form = card.elements.find((item) => item.tag === 'form')
    assert.ok(form, '自检卡应当是多选表单')
    const id = form.elements.find((item) => item.tag === 'button').value.id

    await postCallback(callback, {
      schema: '2.0',
      header: { event_type: 'card.action.trigger', token: 'tok' },
      event: { operator: { open_id: 'ou_me' }, action: { value: { kind: 'question-submit', id }, form_value: { choice: ['选项 A', '选项 C'] } } },
    })
    await pendingResponse
    assert.equal(res.state.status, 200)
    assert.equal(res.json().outcome, '选项 A、选项 C')
  } finally {
    feishu.restore()
  }
})
test('问答复底：认不出 kind 的表单提交，按唯一待答问题处理', async () => {
  const feishu = mockFeishu()
  try {
    const { callback, questionHandler } = mount('cli_q_form_fallback')
    const answerPromise = questionHandler(questionRequest({ id: 'qfb', multiSelect: true }), () => Promise.resolve({ answers: [] }))
    await waitFor(() => feishu.sent.length === 1, '问答卡片')

    // 真实飞书可能只给 action.value = { choice: [...] }，没有我们的 kind
    const res = await postCallback(callback, {
      schema: '2.0',
      header: { event_type: 'card.action.trigger', token: 'tok' },
      event: { operator: { open_id: 'ou_me' }, action: { name: 'submit', value: { choice: ['staging'] } } },
    })
    assert.equal(res.json().toast.type, 'success')
    assert.deepEqual(await answerPromise, { answers: [{ id: 'qfb', selected: ['staging'] }] })
  } finally {
    feishu.restore()
  }
})
test('真实载荷形状：只有 name 与 form_value，也能认准问题', async () => {
  const feishu = mockFeishu()
  try {
    const { callback, questionHandler } = mount('cli_q_real_form')
    const answerPromise = questionHandler(questionRequest({ id: 'qreal', multiSelect: true }), () => Promise.resolve({ answers: [] }))
    await waitFor(() => feishu.sent.length === 1, '问答卡片')

    // 飞书真实提交的样子（实测）：没有 value，只有 name + form_value
    const res = await postCallback(callback, {
      schema: '2.0',
      header: { event_type: 'card.action.trigger', token: 'tok' },
      event: {
        operator: { open_id: 'ou_me' },
        action: { tag: 'button', timezone: 'Asia/Shanghai', name: 'submit:qreal', form_value: { 'choice:qreal': ['staging', 'prod'] } },
      },
    })
    assert.equal(res.json().toast.type, 'success')
    assert.deepEqual(await answerPromise, { answers: [{ id: 'qreal', selected: ['staging', 'prod'] }] })
  } finally {
    feishu.restore()
  }
})