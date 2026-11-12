/**
 * 保存后自检：插件的挂载条目被整体覆盖时能发现。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { inspectPatch, verifyAfterSave, ENTRY_ID } from '../lib/patch-guard.js'

function tempPatch(content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'patch-guard-'))
  const file = path.join(dir, 'cordis.patch.yml')
  fs.writeFileSync(file, content, 'utf8')
  return file
}

const HEALTHY = `- id: agent-default-model
  name: "@deepseek-ai/dsh-agent-default-model"

# 任务通知：insert 负责挂载，顶层同 id 负责覆盖配置
- insert:
    - id: feishu-notify
      name: 'file:///D:/x/dsh-feishu-notify/lib/index.js'

- id: permission
  name: something

- id: feishu-notify
  name: file:///D:/x/dsh-feishu-notify/lib/index.js
  config:
    channels:
      feishu:
        enabled: true
`

test('健康：挂载 1 次 + 配置 1 次', () => {
  const state = inspectPatch(tempPatch(HEALTHY))
  assert.equal(state.ok, true)
  assert.equal(state.mounts, 1)
  assert.equal(state.configs, 1)
  assert.equal(state.reason, '')
})

test('被整体覆盖：两段都没了', () => {
  const file = tempPatch('- id: agent-default-model\n  name: x\n')
  const state = inspectPatch(file)
  assert.equal(state.ok, false)
  assert.equal(state.mounts, 0)
  assert.equal(state.configs, 0)
  assert.match(state.reason, /都不见了/)
})

test('只剩配置、挂载丢了（最危险：重启后不加载）', () => {
  const file = tempPatch(`- id: feishu-notify
  name: file:///D:/x/lib/index.js
  config:
    channels:
      feishu:
        enabled: true
`)
  const state = inspectPatch(file)
  assert.equal(state.ok, false)
  assert.equal(state.mounts, 0)
  assert.equal(state.configs, 1)
  assert.match(state.reason, /挂载条目/)
})

test('只剩挂载、配置丢了', () => {
  const file = tempPatch(`- insert:
    - id: feishu-notify
      name: 'file:///D:/x/lib/index.js'
`)
  const state = inspectPatch(file)
  assert.equal(state.ok, false)
  assert.equal(state.mounts, 1)
  assert.equal(state.configs, 0)
  assert.match(state.reason, /配置条目/)
})

test('文件不存在 / 空 id 都是不健康', () => {
  assert.equal(inspectPatch(path.join(os.tmpdir(), 'nope-xyz.yml')).ok, false)
  assert.equal(inspectPatch('').ok, false)
})

test('verifyAfterSave：健康时无消息，坏了给出可操作的提示', () => {
  const good = verifyAfterSave(tempPatch(HEALTHY))
  assert.equal(good.ok, true)
  assert.equal(good.message, '')

  const bad = verifyAfterSave(tempPatch('- id: other\n'), { backup: 'C:/x/cordis.patch.yml.bak-1' })
  assert.equal(bad.ok, false)
  assert.match(bad.message, /不完整/)
  assert.match(bad.message, /cordis\.patch\.yml\.bak-1/, '要告诉用户能用哪个备份恢复')
})

test('换 id 也能用（以后改 id 不至于失效）', () => {
  const file = tempPatch(`- insert:
    - id: my-plugin
      name: 'x'

- id: my-plugin
  name: x
`)
  assert.equal(inspectPatch(file, 'my-plugin').ok, true)
  assert.equal(inspectPatch(file).ok, false, '用默认 id 查不到')
  assert.equal(ENTRY_ID, 'feishu-notify')
})