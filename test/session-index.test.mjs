/**
 * 会话索引：把项目里所有历史对话读出来（标题来自投影缓存）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { listSessionIndex, readSessionMeta, readArchivedIds, readWorkspaces, pickWorkspace, readSessionModel, DEFAULT_LIMIT } from '../lib/session-index.js'

/** 造一份投影缓存文件。 */
function writeSession(dir, { id, title, first, cwd, mtime }) {
  const file = path.join(dir, `session-${id}.json`)
  fs.writeFileSync(file, JSON.stringify({
    version: 7,
    record: {
      identity: { createdAt: 1793697560164, cwd, isSeeded: false },
      rows: {
        ...(title === undefined ? {} : { title: { ver: 1, seq: 1, val: title } }),
        ...(first === undefined ? {} : { titleInput: { ver: 3, seq: 1, val: { first: { seq: 8, text: first }, count: 1 } } }),
      },
    },
  }), 'utf8')
  if (typeof mtime === 'number') fs.utimesSync(file, new Date(mtime), new Date(mtime))
  return file
}

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'session-index-'))
}

test('readSessionMeta：标题优先，没有标题用第一句用户消息', () => {
  assert.equal(readSessionMeta({ record: { rows: { title: { val: '接入飞书通知' } } } }).title, '接入飞书通知')
  assert.equal(readSessionMeta({ record: { rows: { titleInput: { val: { first: { text: '把周报整理成 docx' } } } } } }).title, '把周报整理成 docx')
  assert.equal(readSessionMeta({}).title, '')
  assert.equal(readSessionMeta({ record: { identity: { cwd: 'D:\\work' } } }).cwd, 'D:\\work')
})

test('listSessionIndex：按更新时间倒序、能按项目目录过滤、坏文件跳过', () => {
  const dir = tempDir()
  writeSession(dir, { id: 'aaaa1111', title: '旧会话', cwd: 'D:\\proj', mtime: 1_700_000_000 })
  writeSession(dir, { id: 'bbbb2222', title: '新会话', cwd: 'D:\\proj', mtime: 1_800_000_000 })
  writeSession(dir, { id: 'cccc3333', title: '别的项目', cwd: 'E:\\other', mtime: 1_900_000_000 })
  writeSession(dir, { id: 'dddd4444', first: '只有第一句', cwd: 'D:\\proj', mtime: 1_600_000_000 })
  fs.writeFileSync(path.join(dir, 'session-broken.json'), '{ not json', 'utf8')
  fs.writeFileSync(path.join(dir, 'not-a-session.json'), '{}', 'utf8')

  const all = listSessionIndex({ dir })
  assert.deepEqual(all.map((item) => item.id), ['session-cccc3333', 'session-bbbb2222', 'session-aaaa1111', 'session-dddd4444'])

  const scoped = listSessionIndex({ dir, cwd: 'D:\\proj' })
  assert.deepEqual(scoped.map((item) => item.id), ['session-bbbb2222', 'session-aaaa1111', 'session-dddd4444'])
  assert.equal(scoped[2].title, '只有第一句')

  assert.deepEqual(listSessionIndex({ dir: '' }), [])
  assert.deepEqual(listSessionIndex({ dir: path.join(dir, 'nope') }), [])
  assert.ok(DEFAULT_LIMIT >= 10)
})

test('listSessionIndex：limit 生效', () => {
  const dir = tempDir()
  for (let index = 0; index < 5; index += 1) {
    writeSession(dir, { id: `s${index}`, title: `t${index}`, cwd: 'D:\\proj', mtime: 1_700_000_000 + index * 1000 })
  }
  assert.equal(listSessionIndex({ dir, limit: 2 }).length, 2)
})
test('归档清单：带/不带 session- 前缀都能匹配', () => {
  const dir = tempDir()
  const file = path.join(dir, 'workspace.json')
  fs.writeFileSync(file, JSON.stringify({
    global: { archivedSessionIds: ['session-aaaa1111', 'bbbb2222'] },
    tables: { workspaces: { w1: { path: 'D:\\proj', title: '日常', sessionIds: ['session-aaaa1111', 'session-cccc3333'] } } },
  }), 'utf8')

  const archived = readArchivedIds(file)
  assert.equal(archived.size, 2)
  assert.ok(archived.has('aaaa1111'), '去掉前缀')
  assert.ok(archived.has('bbbb2222'), '本来就无前缀')

  const sessionsDir = tempDir()
  writeSession(sessionsDir, { id: 'aaaa1111', title: '归档的', cwd: 'D:\\proj', mtime: 1_700_000_000 })
  writeSession(sessionsDir, { id: 'cccc3333', title: '留着的', cwd: 'D:\\proj', mtime: 1_700_000_100 })
  const kept = listSessionIndex({ dir: sessionsDir, excludeIds: archived })
  assert.deepEqual(kept.map((item) => item.id), ['session-cccc3333'])
})

test('工作区：分组与按路径/会话反查', () => {
  const dir = tempDir()
  const file = path.join(dir, 'workspace.json')
  fs.writeFileSync(file, JSON.stringify({
    tables: { workspaces: {
      w1: { path: 'D:\\proj', title: '日常', sessionIds: ['session-aaaa1111'] },
      w2: { path: 'E:\\other', title: '别的', sessionIds: ['session-bbbb2222'] },
    } },
  }), 'utf8')

  const workspaces = readWorkspaces(file)
  assert.equal(workspaces.length, 2)
  assert.equal(pickWorkspace(workspaces, { cwd: 'D:\\proj' }).title, '日常')
  assert.equal(pickWorkspace(workspaces, { sessionId: 'session-bbbb2222' }).title, '别的')
  assert.equal(pickWorkspace(workspaces, { cwd: 'F:\\nope' }), undefined)
  assert.deepEqual(readWorkspaces(path.join(dir, 'missing.json')), [])
})
test('读会话模型：唤醒时必须带上，否则 {{model}} 为空', () => {
  const dir = tempDir()
  fs.writeFileSync(path.join(dir, 'session-mmmm1111.json'), JSON.stringify({
    record: { identity: { cwd: 'D:\\proj' }, rows: {
      title: { val: '前端日报' },
      modelSelection: { val: { lastUsed: { provider: 'deepseek-official', model: 'deepseek-flash', reasoningEffort: 'high' }, pending: null } },
    } },
  }), 'utf8')
  fs.writeFileSync(path.join(dir, 'session-nnnn2222.json'), JSON.stringify({
    record: { identity: { cwd: 'D:\\proj' }, rows: { title: { val: '没记录模型' }, modelSelection: { val: { lastUsed: null, pending: null } } } },
  }), 'utf8')

  assert.deepEqual(readSessionModel({ dir, id: 'session-mmmm1111' }), {
    provider: 'deepseek-official', model: 'deepseek-flash', reasoningEffort: 'high',
  })
  assert.equal(readSessionModel({ dir, id: 'mmmm1111' }).model, 'deepseek-flash', '不带 session- 前缀也认')
  assert.equal(readSessionModel({ dir, id: 'session-nnnn2222' }), undefined)
  assert.equal(readSessionModel({ dir, id: 'session-missing' }), undefined)
  assert.equal(readSessionModel({ dir: '', id: 'x' }), undefined)
})