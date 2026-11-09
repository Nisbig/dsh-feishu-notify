/**
 * 体检：配置读取（profile patch）、错误码翻译、整体判定。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { readProfileChatIds, findProfilePatch, explainError, runDoctor } from '../lib/doctor.js'

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'doctor-'))
}

const PATCH = `# 组合包 patch
- id: some-other-plugin
  name: "@deepseek-ai/other"
  config:
    enabled: false

- insert:
    - id: feishu-notify
      name: 'dsh-feishu-lark-notify'
      config:
        channels:
          feishu:
            enabled: true
            useAppBot: true
            receiveChatIds:
              - oc_923266ccbecc329a24fa6892f65536fd
              - oc_second
          wecom:
            enabled: false
        events: [completed]
        inbound:
          enabled: true
          mode: ws

- id: next-plugin
  name: something
`

test('读 profile patch：块列表形式的 receiveChatIds', () => {
  const dir = tempDir()
  const file = path.join(dir, 'cordis.patch.yml')
  fs.writeFileSync(file, PATCH, 'utf8')
  const parsed = readProfileChatIds(file)
  assert.deepEqual(parsed.receiveChatIds, ['oc_923266ccbecc329a24fa6892f65536fd', 'oc_second'])
  assert.equal(parsed.enabled, true)
})

test('读 profile patch：行内数组也认', () => {
  const dir = tempDir()
  const file = path.join(dir, 'cordis.patch.yml')
  fs.writeFileSync(file, `- id: feishu-notify\n  name: x\n  config:\n    channels:\n      feishu:\n        enabled: false\n        receiveChatIds: [oc_a, 'oc_b']\n`, 'utf8')
  assert.deepEqual(readProfileChatIds(file).receiveChatIds, ['oc_a', 'oc_b'])
})

test('读 profile patch：没有该条目 / 文件不存在 → 空', () => {
  const dir = tempDir()
  const file = path.join(dir, 'cordis.patch.yml')
  fs.writeFileSync(file, '- id: other\n  name: x\n', 'utf8')
  assert.deepEqual(readProfileChatIds(file).receiveChatIds, [])
  assert.deepEqual(readProfileChatIds(path.join(dir, 'nope.yml')).receiveChatIds, [])
  assert.deepEqual(readProfileChatIds('').receiveChatIds, [])
})

test('找 patch：取最新修改的那个 profile', () => {
  const home = tempDir()
  fs.mkdirSync(path.join(home, 'profiles', 'old'), { recursive: true })
  fs.mkdirSync(path.join(home, 'profiles', 'new'), { recursive: true })
  const oldFile = path.join(home, 'profiles', 'old', 'cordis.patch.yml')
  const newFile = path.join(home, 'profiles', 'new', 'cordis.patch.yml')
  fs.writeFileSync(oldFile, 'x', 'utf8')
  fs.writeFileSync(newFile, 'y', 'utf8')
  const past = new Date(Date.now() - 86_400_000)
  fs.utimesSync(oldFile, past, past)
  assert.equal(findProfilePatch(home), newFile)
  assert.equal(findProfilePatch(tempDir()), '')
})

test('错误码翻译成人话', () => {
  assert.match(explainError('code=99991672 no permission'), /缺权限/)
  assert.match(explainError('code=230002 Bot/User can NOT be out of the chat'), /机器人不在这个会话/)
  assert.match(explainError('code=200671'), /card\.action\.trigger/)
  assert.equal(explainError('随便一个错'), '随便一个错')
})

/** 造一个只有配置、不做网络请求的假 config。 */
function configWith(overrides = {}) {
  return {
    channels: { feishu: { enabled: true, appId: 'cli_x', appSecret: 'sec', useAppBot: true, receiveChatIds: [], ...overrides } },
    inbound: { enabled: false, mode: 'ws', requirePrefix: false, commandPrefix: '#dsh' },
    logFile: '',
  }
}

test('体检：没会话时报 fail，有 profile 里的会话就通过', async () => {
  const fetchImpl = async (url) => {
    const target = String(url)
    if (target.includes('tenant_access_token')) return { json: async () => ({ code: 0, tenant_access_token: 'tok', expire: 7200 }) }
    if (target.includes('/bot/v3/info')) return { json: async () => ({ code: 0, bot: { open_id: 'ou_bot', app_name: 'DSH助手' } }) }
    if (target.includes('/im/v1/chats?')) return { json: async () => ({ code: 0, data: { items: [], has_more: false } }) }
    if (target.includes('/im/v1/chats/')) return { json: async () => ({ code: 0, data: { chat_id: 'oc_a', chat_mode: 'p2p', name: '' } }) }
    throw new Error(`未预期：${target}`)
  }

  const without = await runDoctor({ config: configWith(), fetchImpl })
  assert.equal(without.ok, false)
  assert.ok(without.checks.some((item) => item.id === 'config.targets' && item.level === 'fail'))

  const withIds = await runDoctor({ config: configWith(), fetchImpl, profileChatIds: ['oc_a'] })
  assert.ok(withIds.checks.some((item) => item.id === 'chat.oc_a' && item.level === 'ok'))
  assert.equal(withIds.checks.some((item) => item.id === 'config.targets' && item.level === 'fail'), false)
})

test('体检：缺 App ID 直接短路', async () => {
  const result = await runDoctor({ config: configWith({ appId: '' }), fetchImpl: async () => { throw new Error('不该发请求') } })
  assert.equal(result.ok, false)
  assert.ok(result.checks.some((item) => item.id === 'config.credentials' && item.level === 'fail'))
})
test('读 profile patch：insert 挂载段 + 顶层配置段同时存在时，取到真实配置', () => {
  const dir = tempDir()
  const file = path.join(dir, 'cordis.patch.yml')
  fs.writeFileSync(file, `- insert:
    - id: feishu-notify
      name: 'dsh-feishu-lark-notify'

- id: subagent-model-selection-settings
  name: other

- id: feishu-notify
  name: 'dsh-feishu-lark-notify'
  config:
    channels:
      feishu:
        enabled: true
        receiveChatIds:
          - oc_real
`, 'utf8')
  const parsed = readProfileChatIds(file)
  assert.deepEqual(parsed.receiveChatIds, ['oc_real'], '要跳过只有 name 的挂载段')
  assert.equal(parsed.enabled, true)
})