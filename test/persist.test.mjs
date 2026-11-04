/**
 * 兜底写入（直改 cordis.patch.yml）单测。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { MANAGED_MARKER, yamlScalar, renderOverrideBlock, resolvePatchPath, writePatchRow } from '../lib/persist.js'

/** 建一个临时目录里的 patch 文件。 */
function tempPatch(content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'feishu-notify-'))
  const file = path.join(dir, 'cordis.patch.yml')
  if (content !== undefined) fs.writeFileSync(file, content, 'utf8')
  return { dir, file }
}

const RAW = {
  webhook: ['https://open.feishu.cn/open-apis/bot/v2/hook/abc'],
  secret: 'btTEgUL5kkFVjjJHyN9Dng',
  events: ['completed', 'error'],
  notifySubagents: false,
  minDurationMs: 0,
  format: 'card',
  maxChars: 400,
  titlePrefix: 'DSH',
  timeoutMs: 8000,
}

test('yamlScalar 引号转义', () => {
  assert.equal(yamlScalar('abc'), "'abc'")
  assert.equal(yamlScalar("it's"), "'it''s'")
  assert.equal(yamlScalar(true), 'true')
  assert.equal(yamlScalar(42), '42')
  assert.equal(yamlScalar(''), "''")
})

test('渲染的覆盖行结构正确', () => {
  const block = renderOverrideBlock({ id: 'feishu-notify', name: 'dsh-feishu-notify', config: RAW })
  assert.ok(block.startsWith(MANAGED_MARKER))
  assert.match(block, /\n- id: feishu-notify\n/)
  assert.match(block, /  name: 'dsh-feishu-notify'/)
  assert.match(block, /  config:\n {4}webhook:\n {6}- 'https:\/\/open\.feishu\.cn/)
  assert.match(block, / {4}events:\n {6}- 'completed'\n {6}- 'error'/)
  assert.match(block, / {4}notifySubagents: false/)
  assert.ok(block.endsWith('\n'))
})

test('空文件写入后是可用的 patch', () => {
  const { file } = tempPatch('')
  const result = writePatchRow({ file, id: 'feishu-notify', name: 'dsh-feishu-notify', config: RAW })
  assert.equal(result.replaced, false)
  const text = fs.readFileSync(file, 'utf8')
  assert.ok(text.startsWith(MANAGED_MARKER))
  assert.match(text, /- id: feishu-notify/)
})

test('`[]` 空序列会被替换掉而不是被追加', () => {
  const { file } = tempPatch('[]\n')
  writePatchRow({ file, id: 'feishu-notify', name: 'dsh-feishu-notify', config: RAW })
  const text = fs.readFileSync(file, 'utf8')
  assert.equal(text.includes('[]'), false)
  assert.ok(text.startsWith(MANAGED_MARKER))
})

test('保留用户已有内容与注释', () => {
  const { file } = tempPatch('# 我的配置\n- id: ui-theme\n  name: "@deepseek-ai/dsh-client-ui-theme"\n  config:\n    preference: dark\n')
  writePatchRow({ file, id: 'feishu-notify', name: 'dsh-feishu-notify', config: RAW })
  const text = fs.readFileSync(file, 'utf8')
  assert.ok(text.startsWith('# 我的配置'))
  assert.match(text, /preference: dark/)
  assert.ok(text.indexOf(MANAGED_MARKER) > text.indexOf('preference: dark'))
})

test('重复保存不会堆叠段落', () => {
  const { file } = tempPatch('')
  writePatchRow({ file, id: 'feishu-notify', name: 'dsh-feishu-notify', config: RAW })
  const second = writePatchRow({ file, id: 'feishu-notify', name: 'dsh-feishu-notify', config: { ...RAW, format: 'text' } })
  const text = fs.readFileSync(file, 'utf8')
  assert.equal(second.replaced, true)
  assert.equal(text.split(MANAGED_MARKER).length - 1, 1)
  assert.match(text, /format: 'text'/)
  assert.equal(text.includes("format: 'card'"), false)
})

test('缺少 name 时拒绝写入（避免造出第二个实例）', () => {
  const { file } = tempPatch('')
  assert.throws(() => writePatchRow({ file, id: 'feishu-notify', name: '', config: RAW }), /name/)
})

test('路径解析的优先级', () => {
  assert.equal(resolvePatchPath({ configEditor: { documentPath: 'A' }, profileContext: { patchPath: 'B' } }), 'A')
  assert.equal(resolvePatchPath({ configEditor: {}, profileContext: { patchPath: 'B' } }), 'B')
  assert.equal(resolvePatchPath({ profileContext: { dir: path.join('x', 'y') } }), path.join('x', 'y', 'cordis.patch.yml'))
  assert.equal(resolvePatchPath({}), undefined)
})