/**
 * 0.10 新增能力：会话目录（群/单聊）、内容详略开关。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  chatKind, normalizeChat, rememberChat, loadChatStore, saveChatStore,
  listBotChats, getBotChat, describeChatsError, CHAT_KIND_LABEL,
} from '../lib/chats.js'
import { summarize } from '../lib/channels/shared.js'
import { resolveConfig, publicConfig, mergeSubmitted } from '../lib/config.js'
import { applyEnv, renderEnvTemplate } from '../lib/env.js'

/** 造一个按顺序返回预设响应的 fetch。 */
function mockFetch(bodies) {
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init })
    const body = bodies[Math.min(calls.length - 1, bodies.length - 1)]
    return { json: async () => body }
  }
  return { fetchImpl, calls }
}

test('会话类型：p2p / group / 未知按群聊算', () => {
  assert.equal(chatKind({ chat_mode: 'p2p' }), 'p2p')
  assert.equal(chatKind({ chat_type: 'group' }), 'group')
  assert.equal(chatKind({ type: 'topic' }), 'group')
  assert.equal(chatKind({}), 'group')
  assert.equal(CHAT_KIND_LABEL.p2p, '单聊')
  assert.equal(CHAT_KIND_LABEL.group, '群聊')
})

test('normalizeChat 兼容飞书原始字段', () => {
  const chat = normalizeChat({ chat_id: 'oc_1', name: '测试群', chat_mode: 'group' })
  assert.equal(chat.chatId, 'oc_1')
  assert.equal(chat.name, '测试群')
  assert.equal(chat.kind, 'group')
  assert.equal(normalizeChat({ name: '没有 id' }), undefined)
})

test('rememberChat 去重、最新的在最前、新名字缺失时沿用旧名字', () => {
  const first = rememberChat([], { chatId: 'oc_1', name: '老群', kind: 'group' }, { now: 1000 })
  assert.equal(first.length, 1)
  const second = rememberChat(first, { chatId: 'oc_2', kind: 'p2p' }, { now: 2000 })
  assert.deepEqual(second.map((chat) => chat.chatId), ['oc_2', 'oc_1'])
  const third = rememberChat(second, { chatId: 'oc_1', name: '' }, { now: 3000 })
  assert.equal(third.length, 2)
  assert.equal(third[0].chatId, 'oc_1')
  assert.equal(third[0].name, '老群', '名字不该被空值覆盖')
})

test('会话目录可以落盘再读回，坏文件不抛错', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'feishu-chats-'))
  const file = path.join(dir, 'nested', 'chats.json')
  assert.deepEqual(loadChatStore(file), [])
  assert.equal(saveChatStore(file, [{ chatId: 'oc_9', name: '私聊', kind: 'p2p' }]), true)
  const back = loadChatStore(file)
  assert.equal(back.length, 1)
  assert.equal(back[0].kind, 'p2p')
  fs.writeFileSync(file, '{ not json', 'utf8')
  assert.deepEqual(loadChatStore(file), [])
  assert.equal(saveChatStore('', []), false)
})

test('listBotChats 取 token 后翻页拉群并标出单聊/群聊', async () => {
  const { fetchImpl, calls } = mockFetch([
    { code: 0, tenant_access_token: 't-1', expire: 7200 },
    {
      code: 0,
      data: {
        items: [
          { chat_id: 'oc_a', name: '产品群', chat_mode: 'group' },
          { chat_id: 'oc_b', name: '钟意', chat_mode: 'p2p' },
        ],
        has_more: true,
        page_token: 'p2',
      },
    },
    { code: 0, data: { items: [{ chat_id: 'oc_c', name: '研发群', chat_mode: 'group' }], has_more: false } },
  ])
  const result = await listBotChats({ appId: 'cli_paging', appSecret: 's', fetchImpl })
  assert.equal(result.chats.length, 3)
  assert.equal(result.complete, true)
  assert.deepEqual(result.chats.map((chat) => chat.chatId), ['oc_a', 'oc_b', 'oc_c'])
  assert.equal(result.chats[1].kind, 'p2p')
  assert.equal(result.chats[1].source, 'api')
  // 第一次是取 token，第二次是第一页群，第三次带 page_token
  assert.match(calls[0].url, /tenant_access_token/)
  assert.match(calls[1].url, /im\/v1\/chats\?page_size=100/)
  assert.match(calls[2].url, /page_token=p2/)
  assert.equal(calls[1].init.headers.Authorization, 'Bearer t-1')
})

test('listBotChats 缺凭据直接报错，接口报错带出 code', async () => {
  await assert.rejects(() => listBotChats({ appId: '', appSecret: '' }), /App ID/)
  const { fetchImpl } = mockFetch([
    { code: 0, tenant_access_token: 't-2', expire: 7200 },
    { code: 99991672, msg: 'permission denied' },
  ])
  await assert.rejects(() => listBotChats({ appId: 'cli_denied', appSecret: 's', fetchImpl }), /code=99991672/)
})

test('describeChatsError 给权限错误补一句人话', () => {
  assert.match(describeChatsError(new Error('code=99991672 x')), /im:chat:readonly/)
  assert.equal(describeChatsError(new Error('timeout')), 'timeout')
})

test('getBotChat 查单个会话详情（单聊也能拿到 chat_mode）', async () => {
  const { fetchImpl, calls } = mockFetch([
    { code: 0, tenant_access_token: 't-detail', expire: 7200 },
    { code: 0, data: { chat_id: 'oc_dm', name: '', chat_mode: 'p2p' } },
  ])
  const chat = await getBotChat({ appId: 'cli_detail', appSecret: 's', chatId: 'oc_dm', fetchImpl })
  assert.equal(chat.chatId, 'oc_dm')
  assert.equal(chat.kind, 'p2p')
  assert.match(calls[1].url, /im\/v1\/chats\/oc_dm/)
  await assert.rejects(() => getBotChat({ appId: '', appSecret: '', chatId: 'oc_dm' }), /App ID/)
  await assert.rejects(() => getBotChat({ appId: 'cli_detail2', appSecret: 's', chatId: '' }), /chatId/)
})

test('summarize 关闭 includeDetails 后省掉耗时/工具/时间/目录', () => {
  const info = {
    emoji: '✅', label: '任务完成', project: '日常', prompt: '整理周报', answer: '已生成',
    tools: 3, durationText: '42s', time: '2026-11-05 06:00:00', session: 'session-1', cwd: 'D:\\work',
  }
  const full = summarize(info)
  assert.match(full.head.join('\n'), /耗时 42s/)
  assert.match(full.head.join('\n'), /工具 3 次/)
  assert.match(full.footer, /session-1/)

  const slim = summarize({ ...info, includeDetails: false })
  assert.doesNotMatch(slim.head.join('\n'), /耗时/)
  assert.doesNotMatch(slim.head.join('\n'), /工具/)
  assert.equal(slim.footer, '')
  assert.equal(slim.durationText, '')
  // 项目、任务、结果、回答仍然保留
  assert.match(slim.head.join('\n'), /项目：日常/)
  assert.match(slim.head.join('\n'), /任务：整理周报/)
  assert.equal(slim.body, '已生成')
})

test('includeDetails 默认开，显式 false 才精简，并且能被表单保存', () => {
  assert.equal(resolveConfig({}).includeDetails, true)
  assert.equal(resolveConfig({ includeDetails: false }).includeDetails, false)
  assert.equal(resolveConfig({ includeDetails: 'nope' }).includeDetails, true)
  const merged = mergeSubmitted(resolveConfig({}), { includeDetails: false })
  assert.equal(merged.includeDetails, false)
  assert.equal(publicConfig(merged).includeDetails, false)
})

test('DSH_NOTIFY_INCLUDE_DETAILS 能接管 includeDetails 且出现在模板里', () => {
  const base = resolveConfig({})
  const applied = applyEnv(base, { DSH_NOTIFY_INCLUDE_DETAILS: 'false' })
  assert.equal(applied.config.includeDetails, false)
  assert.equal(applied.overrides.includeDetails, 'DSH_NOTIFY_INCLUDE_DETAILS')
  assert.match(renderEnvTemplate(), /DSH_NOTIFY_INCLUDE_DETAILS=/)
})
