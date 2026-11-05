/**
 * `.env` 读取与叠加的单测。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseEnvFile, loadEnvSources, applyEnv, coerce, renderEnvTemplate, resolveHome, ENV_BINDINGS, isKnownEnvVar } from '../lib/env.js'
import { resolveConfig } from '../lib/config.js'
import { renderSettingsPage } from '../lib/settings-page.js'

/** 建一个临时 DSH home。 */
function tempHome(files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'feishu-notify-env-'))
  for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), content, 'utf8')
  return dir
}

test('parseEnvFile 支持注释、export、引号与行尾注释', () => {
  const text = [
    '# 注释行',
    '',
    'DSH_NOTIFY_FEISHU_WEBHOOKS=https://a.example/hook',
    'export DSH_NOTIFY_FEISHU_SECRET=plain',
    'DSH_NOTIFY_EMAIL_PASS="p@ss word"',
    "DSH_NOTIFY_TITLE_PREFIX='带 空格'",
    'DSH_NOTIFY_FORMAT=text # 行尾注释',
    'DSH_NOTIFY_EMAIL_TO=a@x.com,b@x.com',
    '未加前缀的变量=ignored',
  ].join('\r\n')
  const values = parseEnvFile(text)
  assert.equal(values.DSH_NOTIFY_FEISHU_WEBHOOKS, 'https://a.example/hook')
  assert.equal(values.DSH_NOTIFY_FEISHU_SECRET, 'plain')
  assert.equal(values.DSH_NOTIFY_EMAIL_PASS, 'p@ss word')
  assert.equal(values.DSH_NOTIFY_TITLE_PREFIX, '带 空格')
  assert.equal(values.DSH_NOTIFY_FORMAT, 'text')
  // 非 ASCII 键不是合法变量名，直接忽略
  assert.equal(values['未加前缀的变量'], undefined)
})

test('coerce 解析类型', () => {
  assert.equal(coerce('bool', 'true'), true)
  assert.equal(coerce('bool', '0'), false)
  assert.deepEqual(coerce('list', 'a, b ,c'), ['a', 'b', 'c'])
  assert.equal(coerce('number', '1200'), 1200)
  assert.equal(coerce('string', ' x '), 'x')
})

test('loadEnvSources 优先级：process.env > 插件文件 > DSH home .env', () => {
  const home = tempHome({
    '.env': 'DSH_NOTIFY_FEISHU_SECRET=from-home\nDSH_NOTIFY_FORMAT=text\n',
    'dsh-feishu-notify.env': 'DSH_NOTIFY_FEISHU_SECRET=from-plugin\n',
  })
  const env = {
    DSH_NOTIFY_FEISHU_WEBHOOKS: 'from-process',
    DSH_NOTIFY_TITLE_PREFIX: 'from-process',
  }
  const loaded = loadEnvSources({ env, home, cwd: os.tmpdir() })
  assert.equal(loaded.values.DSH_NOTIFY_FEISHU_WEBHOOKS, 'from-process')
  assert.equal(loaded.values.DSH_NOTIFY_FEISHU_SECRET, 'from-plugin', '插件文件覆盖 home .env')
  assert.equal(loaded.values.DSH_NOTIFY_FORMAT, 'text', 'home .env 的其它变量也生效')
  assert.equal(loaded.sources.DSH_NOTIFY_FEISHU_SECRET, path.join(home, 'dsh-feishu-notify.env'))
  assert.equal(loaded.sources.DSH_NOTIFY_FEISHU_WEBHOOKS, 'process.env')
})

test('loadEnvSources 只认 DSH_NOTIFY_ 前缀', () => {
  const home = tempHome({ '.env': 'SOME_OTHER_KEY=x\nDSH_NOTIFY_FORMAT=text\n' })
  const loaded = loadEnvSources({ env: { UNRELATED: '1' }, home, cwd: os.tmpdir() })
  assert.deepEqual(Object.keys(loaded.values), ['DSH_NOTIFY_FORMAT'])
})

test('loadEnvSources 支持 DSH_NOTIFY_ENV_FILE 指定文件', () => {
  const home = tempHome({})
  const custom = path.join(home, 'custom.env')
  fs.writeFileSync(custom, 'DSH_NOTIFY_SLACK_WEBHOOKS=https://hooks.slack.com/services/a/b/c\n', 'utf8')
  const loaded = loadEnvSources({ env: { DSH_NOTIFY_ENV_FILE: custom }, home, cwd: os.tmpdir() })
  assert.deepEqual(loaded.values.DSH_NOTIFY_SLACK_WEBHOOKS, ['https://hooks.slack.com/services/a/b/c'][0] ? loaded.values.DSH_NOTIFY_SLACK_WEBHOOKS : undefined)
  assert.equal(loaded.values.DSH_NOTIFY_SLACK_WEBHOOKS, 'https://hooks.slack.com/services/a/b/c')
})

test('applyEnv 覆盖渠道字段并记录来源', () => {
  const base = resolveConfig({ channels: { feishu: { enabled: false, webhooks: [], secret: '' } } })
  const { config, overrides } = applyEnv(base, {
    DSH_NOTIFY_FEISHU_ENABLED: 'true',
    DSH_NOTIFY_FEISHU_WEBHOOKS: 'https://open.feishu.cn/open-apis/bot/v2/hook/abc',
    DSH_NOTIFY_FEISHU_SECRET: 's3cret',
    DSH_NOTIFY_EVENTS: 'completed,error',
    DSH_NOTIFY_ACTION_GRACE_MS: '300',
  })
  assert.equal(config.channels.feishu.enabled, true)
  assert.deepEqual(config.channels.feishu.webhooks, ['https://open.feishu.cn/open-apis/bot/v2/hook/abc'])
  assert.equal(config.channels.feishu.secret, 's3cret')
  assert.deepEqual(config.events, ['completed', 'error'])
  assert.equal(config.actionGraceMs, 300)
  assert.equal(overrides['channels.feishu.webhooks'], 'DSH_NOTIFY_FEISHU_WEBHOOKS')
  assert.equal(overrides.events, 'DSH_NOTIFY_EVENTS')
  // 入参不被修改
  assert.deepEqual(base.channels.feishu.webhooks, [])
})

test('applyEnv 忽略未知变量与非法值', () => {
  const base = resolveConfig({})
  const { config, overrides } = applyEnv(base, {
    DSH_NOTIFY_NOPE: 'x',
    DSH_NOTIFY_EMAIL_PORT: 'not-a-number',
  })
  assert.deepEqual(overrides, {})
  assert.equal(config.channels.email.port, 465)
})

test('applyEnv 不会因为隐藏渠道而丢字段', () => {
  const base = resolveConfig({})
  const { config } = applyEnv(base, { DSH_NOTIFY_TELEGRAM_CHAT_IDS: '1,@chan' })
  assert.deepEqual(config.channels.telegram.chatIds, ['1', '@chan'])
})

test('所有绑定都指向真实存在的配置字段', () => {
  const base = resolveConfig({})
  for (const binding of ENV_BINDINGS) {
    assert.ok(binding.name.startsWith('DSH_NOTIFY_'), binding.name)
    if (binding.channel !== undefined) {
      const channel = base.channels[binding.channel]
      assert.ok(channel !== undefined, `${binding.channel} 不存在`)
      assert.ok(Object.hasOwn(channel, binding.field), `${binding.channel}.${binding.field} 不存在`)
    } else if (binding.inbound !== undefined) {
      assert.ok(Object.hasOwn(base.inbound, binding.inbound), `inbound.${binding.inbound} 不存在`)
    } else if (binding.interactive !== undefined) {
      assert.ok(Object.hasOwn(base.interactive, binding.interactive), `interactive.${binding.interactive} 不存在`)
    } else if (binding.ui !== undefined) {
      assert.ok(Object.hasOwn(base.ui, binding.ui), `ui.${binding.ui} 不存在`)
    } else {
      assert.ok(binding.global === 'events' || Object.hasOwn(base, binding.global), `${binding.global} 不存在`)
    }
    assert.ok(isKnownEnvVar(binding.name))
  }
})

test('inbound 相关变量能覆盖配置', () => {
  const base = resolveConfig({})
  const { config, overrides } = applyEnv(base, {
    DSH_NOTIFY_INBOUND_ENABLED: 'true',
    DSH_NOTIFY_INBOUND_DRY_RUN: 'false',
    DSH_NOTIFY_INBOUND_ALLOWED_CHATS: 'oc_a,oc_b',
    DSH_NOTIFY_INBOUND_PREFIX: '!dsh',
  })
  assert.equal(config.inbound.enabled, true)
  assert.equal(config.inbound.dryRun, false)
  assert.deepEqual(config.inbound.allowedChatIds, ['oc_a', 'oc_b'])
  assert.equal(config.inbound.commandPrefix, '!dsh')
  assert.equal(overrides['inbound.enabled'], 'DSH_NOTIFY_INBOUND_ENABLED')
})

test('resolveHome 优先 DSH_HOME', () => {
  assert.equal(resolveHome({ DSH_HOME: 'X:/dsh' }), 'X:/dsh')
  assert.match(resolveHome({ USERPROFILE: 'C:/Users/x' }), /[\\/]\.dsh$/)
})

test('renderEnvTemplate 覆盖所有渠道', () => {
  const template = renderEnvTemplate()
  for (const binding of ENV_BINDINGS) {
    assert.ok(template.includes(binding.name), `模板缺 ${binding.name}`)
  }
  assert.ok(template.startsWith('#'))
})

test('配置页脚本语法有效，且含环境变量区块', () => {
  const html = renderSettingsPage({ token: 't', version: '0.0.0', uiPrefix: '/plugins/x' })
  assert.match(html, /环境变量（\.env）/)
  assert.match(html, /id="env"/)
  const script = html.split('<script>')[1].split('</script>')[0]
  assert.doesNotThrow(() => new Function(script), '页面脚本有语法错误')
})