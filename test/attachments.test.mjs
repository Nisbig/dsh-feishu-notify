/**
 * 附件消息：解析图片/文件，下载落盘，再把路径交给会话。
 */
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply } from '../lib/index.js'
import { extractMessage, isAttachmentMessage } from '../lib/inbound.js'
import { fakeCtx, fakeWebServer, fakeRequest, fakeResponse, waitFor, closeAllServers } from './helpers.mjs'

after(closeAllServers)

const PREFIX = '/plugins/feishu-notify'
const CALLBACK = `${PREFIX}/callback`

/** 临时 DSH_HOME，避免测试往真实 ~/.dsh 里写文件。 */
function withTempHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'attachment-home-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  return {
    home,
    restore() {
      if (previous === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previous
    },
  }
}

/** 拦截飞书：token / 下载 / 发消息。 */
function mockFeishu({ binary = Buffer.from('PNG-BYTES') } = {}) {
  const sent = []
  const downloads = []
  const original = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    const target = String(url)
    if (target.includes('tenant_access_token')) return { json: async () => ({ code: 0, tenant_access_token: 'tok-a', expire: 7200 }) }
    if (target.includes('/resources/')) {
      downloads.push(target)
      return {
        headers: { get: () => 'image/png' },
        arrayBuffer: async () => binary.buffer.slice(binary.byteOffset, binary.byteOffset + binary.byteLength),
      }
    }
    if (target.includes('/im/v1/messages')) {
      sent.push({ url: target, body: JSON.parse(init.body) })
      return { json: async () => ({ code: 0, data: { message_id: 'om_a' } }) }
    }
    throw new Error(`未预期的请求：${target}`)
  }
  return { sent, downloads, restore: () => { globalThis.fetch = original } }
}

function mount() {
  const inbox = []
  const agents = [{ id: 'session-aaaa1111', status: 'running', session: { id: 'session-aaaa1111' }, followup: (message) => inbox.push(message.content[0].text) }]
  const webServer = fakeWebServer()
  const entry = { options: { id: 'feishu-notify', name: 'dsh-feishu-notify', config: {} }, fiber: { state: 2 } }
  const mounted = fakeCtx({ roots: agents, webServer, entry })
  apply(mounted.ctx, {
    channels: { feishu: { enabled: true, useAppBot: true, appId: 'cli_attach', appSecret: 'sec', receiveChatIds: ['oc_dm'] } },
    inbound: { enabled: true, dryRun: false, requirePrefix: false, allowedChatIds: ['oc_dm'], allowedUserIds: ['ou_me'] },
  })
  const callback = webServer.routes.find((item) => item.path === CALLBACK)
  assert.ok(callback, '回调路由未注册')
  return { callback, inbox }
}

function imageEvent({ key = 'img_key_1', messageId = 'om_img' } = {}) {
  return {
    schema: '2.0',
    header: { event_type: 'im.message.receive_v1', token: 'tok' },
    event: {
      sender: { sender_id: { open_id: 'ou_me' } },
      message: { chat_id: 'oc_dm', chat_type: 'p2p', message_id: messageId, message_type: 'image', content: JSON.stringify({ image_key: key }), mentions: [] },
    },
  }
}

async function post(route, body) {
  const res = fakeResponse()
  await route.handler(fakeRequest({ method: 'POST', url: CALLBACK, body }), res)
  await waitFor(() => res.state.status !== 0, 'callback')
  return res
}

test('解析：图片消息带出 msgType 与 image_key', () => {
  const parsed = extractMessage(imageEvent().event)
  assert.equal(parsed.msgType, 'image')
  assert.equal(parsed.imageKey, 'img_key_1')
  assert.equal(parsed.messageId, 'om_img')
  assert.equal(isAttachmentMessage(parsed), true)
  assert.equal(isAttachmentMessage({ msgType: 'text' }), false)
})

test('解析：文件消息带出文件名与大小', () => {
  const parsed = extractMessage({
    message: { chat_id: 'oc', message_id: 'om_f', message_type: 'file', content: JSON.stringify({ file_key: 'f1', file_name: 'report.pdf', file_size: 2048 }) },
    sender: { sender_id: { open_id: 'ou' } },
  })
  assert.equal(parsed.msgType, 'file')
  assert.equal(parsed.fileKey, 'f1')
  assert.equal(parsed.fileName, 'report.pdf')
  assert.equal(parsed.fileSize, 2048)
})

test('解析：富文本（post）把文字段拼起来，不当成附件', () => {
  const parsed = extractMessage({
    message: {
      chat_id: 'oc',
      message_id: 'om_p',
      message_type: 'post',
      content: JSON.stringify({ title: '标题', content: [[{ tag: 'text', text: '第一段' }], [{ tag: 'text', text: '第二段' }]] }),
    },
    sender: { sender_id: { open_id: 'ou' } },
  })
  assert.match(parsed.text, /第一段/)
  assert.match(parsed.text, /第二段/)
  assert.equal(isAttachmentMessage(parsed), false)
})

test('图片：下载落盘，并把路径交给会话', async () => {
  const home = withTempHome()
  const feishu = mockFeishu()
  try {
    const { callback, inbox } = mount()
    const res = await post(callback, imageEvent())
    assert.equal(res.json().attachment, 'image')
    assert.equal(feishu.downloads.length, 1)
    assert.match(feishu.downloads[0], /type=image/)

    const savedPath = res.json().path
    assert.ok(fs.existsSync(savedPath), '文件应当落盘')
    assert.equal(fs.readFileSync(savedPath).toString(), 'PNG-BYTES')
    assert.ok(savedPath.startsWith(path.join(home.home, 'dsh-feishu-notify.inbox')), '应当放在临时 DSH_HOME 下')

    assert.equal(inbox.length, 1)
    assert.match(inbox[0], /图片/)
    assert.match(inbox[0], /已保存到/)
  } finally {
    feishu.restore()
    home.restore()
  }
})

test('文件：保留原文件名，路径里能看出是哪个文件', async () => {
  const home = withTempHome()
  const feishu = mockFeishu({ binary: Buffer.from('PDF-DATA') })
  try {
    const { callback, inbox } = mount()
    const event = {
      schema: '2.0',
      header: { event_type: 'im.message.receive_v1', token: 'tok' },
      event: {
        sender: { sender_id: { open_id: 'ou_me' } },
        message: { chat_id: 'oc_dm', chat_type: 'p2p', message_id: 'om_file', message_type: 'file', content: JSON.stringify({ file_key: 'fk1', file_name: '周报 2026-11.pdf', file_size: 8 }), mentions: [] },
      },
    }
    const res = await post(callback, event)
    const savedPath = res.json().path
    assert.ok(savedPath.endsWith('.pdf'), `应当保留扩展名：${savedPath}`)
    assert.match(inbox[0], /文件/)
    assert.match(inbox[0], /周报 2026-11\.pdf/)
  } finally {
    feishu.restore()
    home.restore()
  }
})

test('下载失败：把飞书的错误带回来，不静默', async () => {
  const home = withTempHome()
  const original = globalThis.fetch
  globalThis.fetch = async (url) => {
    const target = String(url)
    if (target.includes('tenant_access_token')) return { json: async () => ({ code: 0, tenant_access_token: 'tok', expire: 7200 }) }
    if (target.includes('/resources/')) {
      return { headers: { get: () => 'application/json' }, json: async () => ({ code: 99991672, msg: 'no permission' }) }
    }
    return { json: async () => ({ code: 0, data: {} }) }
  }
  try {
    const { callback, inbox } = mount()
    const res = await post(callback, imageEvent())
    assert.equal(res.json().ok, false)
    assert.match(res.json().error, /权限/)
    assert.deepEqual(inbox, [], '不该把空路径交给会话')
  } finally {
    globalThis.fetch = original
    home.restore()
  }
})
test('图片按 Content-Type 定扩展名：JPEG 存成 .jpg（不是 .png）', async () => {
  const home = withTempHome()
  const original = globalThis.fetch
  globalThis.fetch = async (url) => {
    const target = String(url)
    if (target.includes('tenant_access_token')) return { json: async () => ({ code: 0, tenant_access_token: 'tok', expire: 7200 }) }
    if (target.includes('/resources/')) {
      const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])
      return {
        headers: { get: () => 'image/jpeg' },
        arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      }
    }
    return { json: async () => ({ code: 0, data: { message_id: 'om' } }) }
  }
  try {
    const { callback } = mount()
    const res = await post(callback, imageEvent())
    assert.ok(res.json().path.endsWith('.jpg'), `JPEG 应当存成 .jpg，实际 ${res.json().path}`)
  } finally {
    globalThis.fetch = original
    home.restore()
  }
})

test('图片按 Content-Type 定扩展名：PNG 仍是 .png', async () => {
  const home = withTempHome()
  const feishu = mockFeishu({ binary: Buffer.from([0x89, 0x50, 0x4e, 0x47]) })
  try {
    const { callback } = mount()
    const res = await post(callback, imageEvent())
    assert.ok(res.json().path.endsWith('.png'), `PNG 应当存成 .png，实际 ${res.json().path}`)
  } finally {
    feishu.restore()
    home.restore()
  }
})