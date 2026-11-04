/**
 * 配置模块单测：渠道归一化、旧版兼容、合并提交、密钥打码。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {
  CHANNEL_DEFS,
  CHANNEL_IDS,
  DEFAULTS,
  EVENT_KINDS,
  resolveConfig,
  resolveChannel,
  mergeSubmitted,
  publicConfig,
  configuredChannels,
  normalizeList,
  normalizeWebhooks,
} from '../lib/config.js'

/** 读 package.json 的版本。 */
function packageVersion() {
  return JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
}

test('版本号与 package.json 一致', async () => {
  const { VERSION } = await import('../lib/index.js')
  assert.equal(VERSION, packageVersion())
})

test('八个渠道都在描述表里', () => {
  assert.deepEqual(CHANNEL_IDS, ['feishu', 'wecom', 'dingtalk', 'slack', 'discord', 'telegram', 'email', 'webhook'])
  for (const def of CHANNEL_DEFS) {
    assert.ok(def.label.length > 0, `${def.id} 缺 label`)
    assert.ok(Array.isArray(def.fields) && def.fields.length > 0, `${def.id} 缺 fields`)
  }
})

test('有坑的渠道都带了 note，会被渲染到配置页', () => {
  for (const id of ['feishu', 'wecom', 'dingtalk', 'email']) {
    const def = CHANNEL_DEFS.find((item) => item.id === id)
    assert.ok(typeof def.note === 'string' && def.note.length > 10, `${id} 缺 note`)
  }
  const feishu = CHANNEL_DEFS.find((item) => item.id === 'feishu')
  assert.match(feishu.note, /关键词/)
  const dingtalk = CHANNEL_DEFS.find((item) => item.id === 'dingtalk')
  assert.match(dingtalk.note, /310000/)
})

test('默认配置：全部渠道关闭', () => {
  const config = resolveConfig(undefined)
  for (const id of CHANNEL_IDS) assert.equal(config.channels[id].enabled, false, `${id} 默认应关闭`)
  assert.deepEqual(config.events, DEFAULTS.events)
  assert.equal(config.format, 'card')
  assert.deepEqual(configuredChannels(config), [])
})

test('旧版 webhook/secret 自动映射成飞书渠道', () => {
  const config = resolveConfig({ webhook: ['https://open.feishu.cn/open-apis/bot/v2/hook/abc'], secret: 's3cret', events: ['completed'] })
  assert.equal(config.channels.feishu.enabled, true)
  assert.deepEqual(config.channels.feishu.webhooks, ['https://open.feishu.cn/open-apis/bot/v2/hook/abc'])
  assert.equal(config.channels.feishu.secret, 's3cret')
  assert.deepEqual(configuredChannels(config), ['feishu'])
})

test('新版 channels 存在时不会被旧字段覆盖', () => {
  const config = resolveConfig({
    webhook: ['https://legacy.example/hook'],
    channels: { feishu: { enabled: false, webhooks: ['https://new.example/hook'] } },
  })
  assert.equal(config.channels.feishu.enabled, false, '旧字段只在 channels.feishu 缺失时生效')
  assert.deepEqual(config.channels.feishu.webhooks, ['https://new.example/hook'])
})

test('列表字段接受数组与逗号分隔字符串', () => {
  assert.deepEqual(normalizeList('a, b ,c'), ['a', 'b', 'c'])
  assert.deepEqual(normalizeList([' a ', 'b', '']), ['a', 'b'])
  assert.deepEqual(normalizeWebhooks('https://a.example/x, ftp://bad, https://b.example/y'), ['https://a.example/x', 'https://b.example/y'])
})

test('渠道字段归一化', () => {
  const feishu = resolveChannel('feishu', { enabled: 'yes', webhooks: [' https://a.example/hook '], secret: '  s  ' })
  assert.equal(feishu.enabled, false, '只有 true 才算启用')
  assert.deepEqual(feishu.webhooks, ['https://a.example/hook'])
  assert.equal(feishu.secret, 's')

  const telegram = resolveChannel('telegram', { enabled: true, botToken: ' 123:abc ', chatIds: '@chan, 42' })
  assert.equal(telegram.botToken, '123:abc')
  assert.deepEqual(telegram.chatIds, ['@chan', '42'])

  const email = resolveChannel('email', { enabled: true, host: ' smtp.qq.com ', port: '465', user: 'u@qq.com', to: 'a@x.com, b@x.com' })
  assert.equal(email.host, 'smtp.qq.com')
  assert.equal(email.port, 465)
  assert.equal(email.secure, true, '465 默认直连 TLS')
  assert.deepEqual(email.to, ['a@x.com', 'b@x.com'])
})

test('邮箱端口决定 secure 默认值', () => {
  assert.equal(resolveChannel('email', { port: 587 }).secure, false)
  assert.equal(resolveChannel('email', { port: 587, secure: true }).secure, true)
})

test('配置了目标地址才算“可用”', () => {
  const onlyEnabled = resolveConfig({ channels: { wecom: { enabled: true } } })
  assert.deepEqual(configuredChannels(onlyEnabled), [], '只开开关不算配置')

  const wecom = resolveConfig({ channels: { wecom: { enabled: true, webhooks: ['https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=1'] } } })
  assert.deepEqual(configuredChannels(wecom), ['wecom'])

  const mail = resolveConfig({ channels: { email: { enabled: true, host: 'smtp.qq.com', user: 'u@qq.com', to: [] } } })
  assert.deepEqual(configuredChannels(mail), [], '邮箱必须有收件人')

  const tg = resolveConfig({ channels: { telegram: { enabled: true, botToken: 't', chatIds: [] } } })
  assert.deepEqual(configuredChannels(tg), [], 'telegram 必须有 chatId')
})

test('多渠道同时可用', () => {
  const config = resolveConfig({
    channels: {
      feishu: { enabled: true, webhooks: ['https://open.feishu.cn/x'] },
      dingtalk: { enabled: true, webhooks: ['https://oapi.dingtalk.com/robot/send?access_token=1'] },
      slack: { enabled: true, webhooks: ['https://hooks.slack.com/services/a/b/c'] },
    },
  })
  assert.deepEqual(configuredChannels(config), ['feishu', 'dingtalk', 'slack'])
})

test('mergeSubmitted 只改提交的渠道，其余保留', () => {
  const current = resolveConfig({
    channels: {
      feishu: { enabled: true, webhooks: ['https://open.feishu.cn/x'], secret: 'keep' },
      wecom: { enabled: false, webhooks: [] },
    },
    events: ['completed'],
  })
  const next = mergeSubmitted(current, { channels: { wecom: { enabled: true, webhooks: ['https://qyapi.weixin.qq.com/1'] } } })
  assert.deepEqual(next.channels.feishu.webhooks, ['https://open.feishu.cn/x'])
  assert.equal(next.channels.feishu.secret, 'keep')
  assert.equal(next.channels.wecom.enabled, true)
  assert.deepEqual(next.events, ['completed'])
})

test('mergeSubmitted 里留空的密码字段保留原值', () => {
  const current = resolveConfig({ channels: { feishu: { enabled: true, webhooks: ['https://open.feishu.cn/x'], secret: 'old' } } })
  const next = mergeSubmitted(current, { channels: { feishu: { enabled: true, webhooks: ['https://open.feishu.cn/x'] } } })
  assert.equal(next.channels.feishu.secret, 'old')
})

test('publicConfig 不泄漏任何密钥', () => {
  const view = publicConfig(resolveConfig({
    channels: {
      feishu: { enabled: true, webhooks: ['https://open.feishu.cn/x'], secret: 'feishu-secret' },
      telegram: { enabled: true, botToken: 'tg-token', chatIds: ['1'] },
      email: { enabled: true, host: 'smtp.qq.com', user: 'u@qq.com', pass: 'mail-pass', to: ['a@x.com'] },
      dingtalk: { enabled: true, webhooks: ['https://oapi.dingtalk.com/1'], secret: 'ding-secret' },
    },
  }))
  const text = JSON.stringify(view)
  for (const secret of ['feishu-secret', 'tg-token', 'mail-pass', 'ding-secret']) {
    assert.equal(text.includes(secret), false, `${secret} 泄漏了`)
  }
  assert.equal(view.channels.feishu.secretSet, true)
  assert.equal(view.channels.telegram.botTokenSet, true)
  assert.equal(view.channels.email.passSet, true)
  assert.equal(view.channels.dingtalk.secretSet, true)
  assert.deepEqual(view.channels.feishu.webhooks, ['https://open.feishu.cn/x'])
  assert.equal(view.channels.feishu.configured, true)
  assert.equal(view.channels.wecom.configured, false)
})

test('事件白名单与数值边界', () => {
  assert.deepEqual(resolveConfig({ events: ['completed', 'nonsense'] }).events, ['completed'])
  assert.deepEqual(resolveConfig({ events: [] }).events, DEFAULTS.events)
  // maxChars：0 = 不截断，上限 20000
  assert.equal(resolveConfig({ maxChars: 0 }).maxChars, 0)
  assert.equal(resolveConfig({ maxChars: -5 }).maxChars, 0)
  assert.equal(resolveConfig({ maxChars: 200 }).maxChars, 200)
  assert.equal(resolveConfig({ maxChars: 99999 }).maxChars, 20000)
  assert.equal(resolveConfig({}).maxChars, 0, '默认不截断')
  assert.equal(resolveConfig({ timeoutMs: 10 }).timeoutMs, 1000)
  assert.equal(resolveConfig({ uiPrefix: '/plugins/x/' }).uiPrefix, '/plugins/x')
  assert.equal(resolveConfig({ uiPrefix: 'plugins/x' }).uiPrefix, DEFAULTS.uiPrefix)
})

test('需要处理的提醒开关', () => {
  assert.equal(resolveConfig({}).notifyApprovals, true)
  assert.equal(resolveConfig({ notifyApprovals: false }).notifyApprovals, false)
  assert.equal(resolveConfig({ notifyUserQuestions: false }).notifyUserQuestions, false)
  assert.equal(resolveConfig({ notifyGoalBlocked: 'yes' }).notifyGoalBlocked, false)
})

test('提醒宽限期有默认值与上下限', () => {
  assert.equal(resolveConfig({}).actionGraceMs, 1200)
  assert.equal(resolveConfig({ actionGraceMs: 0 }).actionGraceMs, 0)
  assert.equal(resolveConfig({ actionGraceMs: -5 }).actionGraceMs, 0)
  assert.equal(resolveConfig({ actionGraceMs: 999999 }).actionGraceMs, 10000)
  assert.equal(resolveConfig({ actionGraceMs: 'x' }).actionGraceMs, 1200)
})