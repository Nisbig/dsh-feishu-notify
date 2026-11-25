/**
 * 各渠道消息体与投递单测（用假 fetch，不联网）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as feishu from '../lib/channels/feishu.js'
import * as wecom from '../lib/channels/wecom.js'
import * as dingtalk from '../lib/channels/dingtalk.js'
import * as slack from '../lib/channels/slack.js'
import * as discord from '../lib/channels/discord.js'
import * as telegram from '../lib/channels/telegram.js'
import * as webhook from '../lib/channels/webhook.js'
import * as email from '../lib/channels/email.js'
import { dispatch } from '../lib/channels/index.js'
import { summarize } from '../lib/channels/shared.js'
import { describe, describeAction } from '../lib/notify.js'
import { resolveConfig } from '../lib/config.js'

/** 样例轮次通知。 */
function turnSummary() {
  const info = describe({
    reasonKind: 'completed',
    state: { sessionId: 'session-1', sessionStart: 1000, turnStart: 1000, tools: 3, lastUser: '整理周报', lastAssistant: '已生成 output.docx', cwd: 'D:\\work\\demo' },
    endTime: 43000,
    startedAt: 1000,
    maxChars: 400,
  })
  return summarize(info)
}

/** 样例提醒。 */
function actionSummary() {
  return summarize(describeAction({ kind: 'approval', state: { sessionId: 'session-2', cwd: 'D:\\work\\demo' }, detail: '需要授权写 C:\\Windows', extra: '工具 pwsh', endTime: 5000 }))
}

/** 假 fetch：记录调用并返回预设响应。 */
function fakeFetch(response, calls = []) {
  return async (url, init) => {
    calls.push({ url, body: init?.body, headers: init?.headers })
    return {
      ok: response.ok ?? true,
      status: response.status ?? 200,
      text: async () => (typeof response.text === 'function' ? response.text() : (response.text ?? '')),
    }
  }
}

test('飞书：应用机器人模式（统一身份）', async () => {
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url, init })
    if (String(url).includes('tenant_access_token')) {
      return { ok: true, status: 200, json: async () => ({ code: 0, tenant_access_token: 't-123', expire: 7200 }) }
    }
    return { ok: true, status: 200, json: async () => ({ code: 0, data: { message_id: 'om_x' } }) }
  }

  // 配置判定：应用模式要求 appId/appSecret/receiveChatIds
  assert.equal(feishu.configured({ useAppBot: true, appId: 'cli_x', appSecret: 's', receiveChatIds: ['oc_1'] }), true)
  assert.equal(feishu.configured({ useAppBot: true, appId: 'cli_x', appSecret: 's', receiveChatIds: [] }), false)
  assert.equal(feishu.configured({ useAppBot: false, webhooks: ['https://open.feishu.cn/x'] }), true)

  const results = await feishu.deliver(
    { useAppBot: true, appId: 'cli_x', appSecret: 's', receiveChatIds: ['oc_1', 'oc_2'] },
    turnSummary(),
    { style: 'card', timeoutMs: 3000, fetchImpl },
  )
  assert.equal(results.length, 2)
  assert.ok(results.every((item) => item.ok))
  assert.equal(calls.length, 3, '一次 token + 两次发消息')
  assert.match(calls[0].url, /tenant_access_token/)
  assert.match(calls[1].url, /im\/v1\/messages\?receive_id_type=chat_id/)
  assert.equal(calls[1].init.headers.Authorization, 'Bearer t-123')
  const body = JSON.parse(calls[1].init.body)
  assert.equal(body.receive_id, 'oc_1')
  assert.equal(body.msg_type, 'interactive')
})

test('飞书：应用机器人发消息失败被记录', async () => {
  const fetchImpl = async (url) => {
    if (String(url).includes('tenant_access_token')) {
      return { ok: true, status: 200, json: async () => ({ code: 0, tenant_access_token: 't', expire: 7200 }) }
    }
    return { ok: true, status: 200, json: async () => ({ code: 99991663, msg: 'no permission' }) }
  }
  const results = await feishu.deliver({ useAppBot: true, appId: 'cli_x', appSecret: 's', receiveChatIds: ['oc_1'] }, turnSummary(), { style: 'text', timeoutMs: 2000, fetchImpl })
  assert.equal(results[0].ok, false)
  assert.match(results[0].error, /99991663/)
})

test('飞书：卡片与文本', () => {
  const card = feishu.payload(turnSummary(), 'card')
  assert.equal(card.msg_type, 'interactive')
  assert.equal(card.card.header.template, 'green')
  assert.match(card.card.header.title.content, /✅ 任务完成 · demo/)
  assert.match(card.card.elements[0].text.content, /\*\*项目\*\*：demo/)
  assert.match(card.card.elements[2].text.content, /已生成 output\.docx/)

  const text = feishu.payload(turnSummary(), 'text')
  assert.equal(text.msg_type, 'text')
  assert.match(text.content.text, /最终回答：已生成 output\.docx/)

  const action = feishu.payload(actionSummary(), 'card')
  assert.equal(action.card.header.template, 'orange')
  assert.match(action.card.elements[0].text.content, /需要你处理/)
})

test('飞书：加签与投递', async () => {
  const calls = []
  const summary = turnSummary()
  const channel = { webhooks: ['https://open.feishu.cn/open-apis/bot/v2/hook/abc'], secret: 's3cret' }
  const results = await feishu.deliver(channel, summary, { style: 'card', timeoutMs: 1000, fetchImpl: fakeFetch({ text: '{"code":0,"msg":"success"}' }, calls) })
  assert.equal(results[0].ok, true)
  const payload = JSON.parse(calls[0].body)
  assert.ok(payload.timestamp)
  assert.equal(payload.sign, feishu.feishuSign('s3cret', payload.timestamp))
})

test('飞书：业务错误码视为失败', async () => {
  const results = await feishu.deliver({ webhooks: ['https://open.feishu.cn/x'] }, turnSummary(), {
    style: 'text',
    timeoutMs: 1000,
    fetchImpl: fakeFetch({ text: '{"code":19021,"msg":"sign match fail"}' }),
  })
  assert.equal(results[0].ok, false)
  assert.match(results[0].error, /19021/)
})

test('企业微信：markdown 与 errcode', () => {
  const payload = wecom.payload(turnSummary(), 'card')
  assert.equal(payload.msgtype, 'markdown')
  assert.match(payload.markdown.content, /\*\*✅ 任务完成 · demo\*\*/)
  assert.match(payload.markdown.content, /> 项目：demo/)
  assert.equal(wecom.payload(turnSummary(), 'text').msgtype, 'text')
})

test('企业微信：errcode 非 0 失败', async () => {
  const good = await wecom.deliver({ webhooks: ['https://qyapi.weixin.qq.com/1'] }, turnSummary(), { style: 'card', timeoutMs: 1000, fetchImpl: fakeFetch({ text: '{"errcode":0,"errmsg":"ok"}' }) })
  assert.equal(good[0].ok, true)
  const bad = await wecom.deliver({ webhooks: ['https://qyapi.weixin.qq.com/1'] }, turnSummary(), { style: 'card', timeoutMs: 1000, fetchImpl: fakeFetch({ text: '{"errcode":93000,"errmsg":"invalid webhook url"}' }) })
  assert.equal(bad[0].ok, false)
  assert.match(bad[0].error, /93000/)
})

test('钉钉：加签 URL 与 markdown', () => {
  const url = dingtalk.signedUrl('https://oapi.dingtalk.com/robot/send?access_token=abc', 'SECtest', '1700000000000')
  assert.match(url, /access_token=abc&timestamp=1700000000000&sign=/)
  assert.equal(dingtalk.signedUrl('https://oapi.dingtalk.com/robot/send?access_token=abc', ''), 'https://oapi.dingtalk.com/robot/send?access_token=abc')

  const payload = dingtalk.payload(turnSummary(), 'card')
  assert.equal(payload.msgtype, 'markdown')
  assert.equal(payload.markdown.title, '✅ 任务完成 · demo')
  assert.match(payload.markdown.text, /### ✅ 任务完成 · demo/)
})

test('钉钉：投递时带上签名参数', async () => {
  const calls = []
  const results = await dingtalk.deliver({ webhooks: ['https://oapi.dingtalk.com/robot/send?access_token=abc'], secret: 'SECx' }, turnSummary(), {
    style: 'card',
    timeoutMs: 1000,
    fetchImpl: fakeFetch({ text: '{"errcode":0,"errmsg":"ok"}' }, calls),
  })
  assert.equal(results[0].ok, true)
  assert.match(calls[0].url, /timestamp=\d+&sign=/)
})

test('Slack：blocks 与 ok 校验', async () => {
  const payload = slack.payload(turnSummary(), 'card')
  assert.ok(Array.isArray(payload.attachments[0].blocks))
  assert.equal(payload.attachments[0].blocks[0].type, 'header')
  assert.match(payload.attachments[0].color, /^#[0-9a-f]{6}$/)
  assert.equal(slack.payload(turnSummary(), 'text').text.includes('最终回答'), true)

  const ok = await slack.deliver({ webhooks: ['https://hooks.slack.com/services/a/b/c'] }, turnSummary(), { style: 'card', timeoutMs: 1000, fetchImpl: fakeFetch({ text: 'ok' }) })
  assert.equal(ok[0].ok, true)
  const bad = await slack.deliver({ webhooks: ['https://hooks.slack.com/services/a/b/c'] }, turnSummary(), { style: 'card', timeoutMs: 1000, fetchImpl: fakeFetch({ text: 'invalid_payload' }) })
  assert.equal(bad[0].ok, false)
})

test('Discord：embed 与 204', async () => {
  const payload = discord.payload(turnSummary(), 'card')
  assert.equal(payload.embeds[0].color, 0x2eb67d)
  assert.match(payload.embeds[0].title, /✅ 任务完成/)
  const results = await discord.deliver({ webhooks: ['https://discord.com/api/webhooks/a/b'] }, turnSummary(), { style: 'card', timeoutMs: 1000, fetchImpl: fakeFetch({ status: 204 }) })
  assert.equal(results[0].ok, true)
})

test('Telegram：每个 chatId 各发一次', async () => {
  const calls = []
  const results = await telegram.deliver({ botToken: '123:abc', chatIds: ['1', '@chan'] }, turnSummary(), {
    timeoutMs: 1000,
    fetchImpl: fakeFetch({ text: '{"ok":true,"result":{}}' }, calls),
  })
  assert.equal(results.length, 2)
  assert.ok(results.every((item) => item.ok))
  assert.equal(calls.length, 2)
  assert.match(calls[0].url, /^https:\/\/api\.telegram\.org\/bot123:abc\/sendMessage$/)
  assert.equal(JSON.parse(calls[0].body).chat_id, '1')
})

test('Telegram：ok=false 失败', async () => {
  const results = await telegram.deliver({ botToken: 't', chatIds: ['1'] }, turnSummary(), { timeoutMs: 1000, fetchImpl: fakeFetch({ text: '{"ok":false,"error_code":400,"description":"chat not found"}' }) })
  assert.equal(results[0].ok, false)
  assert.match(results[0].error, /400/)
})

test('通用 Webhook：字段与自定义头', async () => {
  const calls = []
  const payload = webhook.payload(turnSummary(), 'card')
  assert.equal(payload.kind, 'turn')
  assert.match(payload.title, /✅ 任务完成/)
  const results = await webhook.deliver({ webhooks: ['https://example.test/notify'], secret: 'top' }, turnSummary(), {
    style: 'card',
    timeoutMs: 1000,
    fetchImpl: fakeFetch({ text: 'ok' }, calls),
  })
  assert.equal(results[0].ok, true)
  assert.equal(calls[0].headers['X-Feishu-Notify-Secret'], 'top')
  assert.equal(webhook.payload(actionSummary(), 'card').kind, 'action')
})

test('邮件：渲染主题并调用注入的发送器', async () => {
  const payload = email.payload(turnSummary())
  assert.match(payload.subject, /✅ 任务完成 · demo/)
  assert.match(payload.text, /最终回答/)

  const seen = []
  const results = await email.deliver({ host: 'smtp.qq.com', port: 465, secure: true, user: 'u@qq.com', to: ['a@x.com'] }, turnSummary(), {
    timeoutMs: 1000,
    sendMailImpl: async (options) => {
      seen.push(options)
      return { ok: true, accepted: options.to.length }
    },
  })
  assert.equal(results[0].ok, true)
  assert.equal(seen[0].host, 'smtp.qq.com')
  assert.deepEqual(seen[0].to, ['a@x.com'])
})

test('邮件：发送失败被捕获', async () => {
  const results = await email.deliver({ host: 'smtp.qq.com', user: 'u@qq.com', to: ['a@x.com'] }, turnSummary(), {
    timeoutMs: 1000,
    sendMailImpl: async () => {
      throw new Error('535 auth failed')
    },
  })
  assert.equal(results[0].ok, false)
  assert.match(results[0].error, /535/)
})

test('dispatch：只发启用的渠道，未配置的跳过', async () => {
  const calls = []
  const config = resolveConfig({
    channels: {
      feishu: { enabled: true, webhooks: ['https://open.feishu.cn/x'] },
      wecom: { enabled: true, webhooks: ['https://qyapi.weixin.qq.com/1'] },
      slack: { enabled: false, webhooks: ['https://hooks.slack.com/services/a/b/c'] },
      telegram: { enabled: true, botToken: '', chatIds: [] },
    },
  })
  const outcomes = await dispatch(config, describe({
    reasonKind: 'completed',
    state: { sessionId: 's', sessionStart: 1, turnStart: 1, tools: 0, lastUser: '', lastAssistant: 'done', cwd: 'D:\\w' },
    endTime: 2000,
    startedAt: 1000,
    maxChars: 100,
  }), { fetchImpl: fakeFetch({ text: '{"code":0,"errcode":0}' }, calls) })

  const byId = Object.fromEntries(outcomes.map((item) => [item.channel, item]))
  assert.equal(byId.feishu.ok, true)
  assert.equal(byId.wecom.ok, true)
  assert.equal(byId.slack.skipped, 'disabled')
  assert.equal(byId.telegram.skipped, 'unconfigured')
  assert.equal(byId.email.skipped, 'disabled')
  assert.equal(calls.length, 2)
})

test('dispatch：only 只发指定渠道', async () => {
  const calls = []
  const config = resolveConfig({
    channels: {
      feishu: { enabled: true, webhooks: ['https://open.feishu.cn/x'] },
      wecom: { enabled: true, webhooks: ['https://qyapi.weixin.qq.com/1'] },
    },
  })
  const outcomes = await dispatch(config, actionSummary(), { only: 'wecom', fetchImpl: fakeFetch({ text: '{"errcode":0}' }, calls) })
  const sent = outcomes.filter((item) => item.skipped === undefined)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].channel, 'wecom')
  assert.equal(calls.length, 1)
})

//#region 体积上限与卡片按钮（0.29.0）

/** 造一份超长通知：正文 8 万字，模拟「不截断」时把整份日志塞进卡片。 */
function hugeSummary() {
  const info = describe({
    reasonKind: 'completed',
    state: {
      sessionId: 'session-1',
      sessionStart: 1000,
      turnStart: 1000,
      tools: 2,
      lastUser: '把构建日志整理一下',
      lastAssistant: 'error TS2345: 类型不匹配\n'.repeat(3000),
      cwd: 'D:\\work\\demo',
    },
    endTime: 43000,
    startedAt: 1000,
    maxChars: 0,
  })
  return summarize(info)
}

test('飞书：正文超长时按体积上限截断，保证这条消息能发出去', () => {
  const summary = hugeSummary()
  assert.ok(summary.body.length > 40000, `样例正文不够长：${summary.body.length}`)

  const fitted = feishu.fitPayload(summary, 'card', 8000)
  assert.equal(fitted.truncated, true)
  const size = Buffer.byteLength(JSON.stringify(fitted.payload), 'utf8')
  assert.ok(size <= 8000, `截断后仍有 ${size} 字节，仍然会被飞书拒收`)

  const flat = JSON.stringify(fitted.payload)
  assert.match(flat, /已截断/, '要告诉用户内容被截断了')
  assert.match(flat, /DSH/, '标题不能丢')
})

test('飞书：没超限的内容原样发送，不加截断提示', () => {
  const fitted = feishu.fitPayload(turnSummary(), 'card', feishu.MAX_PAYLOAD_BYTES)
  assert.equal(fitted.truncated, false)
  assert.equal(JSON.stringify(fitted.payload).includes('已截断'), false)
})

test('飞书：卡片底部按钮按 actions 渲染，纯文本模式不渲染', () => {
  const actions = [
    { text: '重试', value: { kind: 'session', action: 'retry', sessionId: 'session-1' } },
    { text: '继续', type: 'primary', value: { kind: 'session', action: 'continue', sessionId: 'session-1' } },
    { text: '新开会话', value: { kind: 'session', action: 'new', sessionId: 'session-1' } },
  ]
  const card = feishu.payload({ ...turnSummary(), actions }, 'card')
  const actionElement = card.card.elements.find((element) => element.tag === 'action')
  assert.ok(actionElement, '卡片里没有按钮行')
  assert.deepEqual(actionElement.actions.map((button) => button.text.content), ['重试', '继续', '新开会话'])
  assert.equal(actionElement.actions[1].type, 'primary')
  assert.deepEqual(actionElement.actions[0].value, { kind: 'session', action: 'retry', sessionId: 'session-1' })

  const text = feishu.payload({ ...turnSummary(), actions }, 'text')
  assert.equal(text.msg_type, 'text')
  assert.equal(String(text.content.text).includes('新开会话'), false, '纯文本消息不支持按钮')
})

test('飞书：应用机器人发送也会截断，并在结果里标记', async () => {
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url, init })
    if (String(url).includes('tenant_access_token')) {
      return { ok: true, status: 200, json: async () => ({ code: 0, tenant_access_token: 't-1', expire: 7200 }) }
    }
    return { ok: true, status: 200, json: async () => ({ code: 0, data: { message_id: 'om_huge' } }) }
  }
  const results = await feishu.deliver(
    { useAppBot: true, appId: 'cli_x', appSecret: 's', receiveChatIds: ['oc_1'] },
    hugeSummary(),
    { style: 'card', timeoutMs: 3000, fetchImpl },
  )
  assert.equal(results.length, 1)
  assert.equal(results[0].ok, true)
  assert.equal(results[0].truncated, true)
  const sentBody = JSON.parse(calls[calls.length - 1].init.body)
  assert.ok(
    Buffer.byteLength(sentBody.content, 'utf8') <= feishu.MAX_PAYLOAD_BYTES,
    `实际发出去的 content 有 ${Buffer.byteLength(sentBody.content, 'utf8')} 字节`,
  )
})

//#endregion
