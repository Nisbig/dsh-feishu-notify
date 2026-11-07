/**
 * 日志滚动：超过上限就改名为 .1，避免 notify.log 无限增长。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { appendLogLine, DEFAULT_MAX_BYTES } from '../lib/logfile.js'

function tempFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notify-log-'))
  return path.join(dir, 'notify.log')
}

test('正常追加：不滚动时只往同一个文件写', () => {
  const file = tempFile()
  const first = appendLogLine({ file, line: 'one' })
  const second = appendLogLine({ file, line: 'two' })
  assert.deepEqual(first, { ok: true, rotated: false })
  assert.deepEqual(second, { ok: true, rotated: false })
  assert.equal(fs.readFileSync(file, 'utf8'), 'one\ntwo\n')
  assert.equal(fs.existsSync(`${file}.1`), false)
})

test('超过上限：旧内容滚到 .1，新文件从空开始', () => {
  const file = tempFile()
  const line = 'x'.repeat(60)
  let rotatedAt = -1
  for (let index = 0; index < 10; index += 1) {
    const result = appendLogLine({ file, line: `${index}-${line}`, maxBytes: 200 })
    if (result.rotated) rotatedAt = index
  }
  assert.ok(rotatedAt >= 1, '应当在写入过程中触发过滚动')
  assert.ok(fs.existsSync(`${file}.1`), '旧内容应当留在 .1')
  const archived = fs.readFileSync(`${file}.1`, 'utf8').split('\n').filter(Boolean)
  const current = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)
  assert.ok(archived.length > 0, '.1 不该是空的')
  // keep=1 只留最近一批历史，所以用「序号更小」来验证先后关系
  const indexOf = (name) => Number(name.split('-')[0])
  assert.ok(indexOf(archived[0]) < indexOf(current[current.length - 1]), '历史文件里的行应当更早')
  assert.ok(current.length <= 4, `当前文件不该超过上限行数，实际 ${current.length}`)
})

test('只保留一份历史：多次滚动不会堆积 .2', () => {
  const file = tempFile()
  const line = 'y'.repeat(50)
  for (let index = 0; index < 30; index += 1) {
    appendLogLine({ file, line: `${index}-${line}`, maxBytes: 200 })
  }
  assert.ok(fs.existsSync(`${file}.1`))
  assert.equal(fs.existsSync(`${file}.2`), false, '默认 keep=1，不该有 .2')
})

test('边界：空路径 / 空内容 / 写不进去都不抛错', () => {
  assert.deepEqual(appendLogLine({ file: '', line: 'x' }), { ok: false, rotated: false })
  assert.deepEqual(appendLogLine({ file: tempFile(), line: '' }), { ok: true, rotated: false })
  // 目录不存在 → 写失败，但不能抛
  const broken = path.join(os.tmpdir(), 'no-such-dir-xyz', 'a.log')
  assert.equal(appendLogLine({ file: broken, line: 'x' }).ok, false)
  assert.ok(DEFAULT_MAX_BYTES >= 1024)
})