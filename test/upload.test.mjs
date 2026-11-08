/**
 * 文件回传：上传拿 key、再发消息（DSH → 飞书）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { kindOfFile, uploadForFeishu, sendFileToFeishu, MAX_UPLOAD_BYTES } from '../lib/upload.js'

/** 假飞书：记录上传与发送。 */
function mockFetch({ failUpload = false } = {}) {
  const calls = []
  const fetchImpl = async (url, init) => {
    const target = String(url)
    calls.push({ url: target, init })
    if (target.includes('tenant_access_token')) {
      return { json: async () => ({ code: 0, tenant_access_token: 'tok-u', expire: 7200 }) }
    }
    if (target.includes('/im/v1/images') || target.includes('/im/v1/files')) {
      if (failUpload) return { json: async () => ({ code: 99991672, msg: 'no permission' }) }
      const isImage = target.includes('/images')
      return { json: async () => ({ code: 0, data: isImage ? { image_key: 'img_k' } : { file_key: 'file_k' } }) }
    }
    if (target.includes('/im/v1/messages')) {
      return { json: async () => ({ code: 0, data: { message_id: 'om_sent' } }) }
    }
    throw new Error(`未预期：${target}`)
  }
  return { calls, fetchImpl }
}

test('按扩展名决定发图片还是文件', () => {
  assert.equal(kindOfFile('a.PNG'), 'image')
  assert.equal(kindOfFile('a.docx'), 'file')
  assert.equal(kindOfFile('noext'), 'file')
  assert.equal(kindOfFile(''), 'file')
})

test('上传图片：走 /im/v1/images，返回 image_key', async () => {
  const { calls, fetchImpl } = mockFetch()
  const result = await uploadForFeishu({
    appId: 'cli_up', appSecret: 'sec',
    buffer: Buffer.from('PNGDATA'), fileName: 'shot.png',
    fetchImpl,
  })
  assert.deepEqual({ key: result.key, kind: result.kind }, { key: 'img_k', kind: 'image' })
  const upload = calls.find((item) => item.url.includes('/im/v1/images'))
  assert.ok(upload.init.body instanceof FormData, '应当用 multipart')
})

test('上传文件：走 /im/v1/files，带 file_name', async () => {
  const { calls, fetchImpl } = mockFetch()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'upload-'))
  const file = path.join(dir, '报告.docx')
  fs.writeFileSync(file, Buffer.from('DOCX'))
  const result = await uploadForFeishu({ appId: 'cli_up', appSecret: 'sec', filePath: file, fetchImpl })
  assert.equal(result.key, 'file_k')
  assert.equal(result.kind, 'file')
  assert.equal(result.fileName, '报告.docx')
  assert.ok(calls.some((item) => item.url.includes('/im/v1/files')))
})

test('上传失败：把飞书的 code 带出来并提示权限', async () => {
  const { fetchImpl } = mockFetch({ failUpload: true })
  await assert.rejects(
    () => uploadForFeishu({ appId: 'cli_up', appSecret: 'sec', buffer: Buffer.from('x'), fileName: 'a.bin', fetchImpl }),
    /99991672.*im:resource/s,
  )
})

test('超限 / 空文件 / 缺参数都会报错', async () => {
  const { fetchImpl } = mockFetch()
  await assert.rejects(() => uploadForFeishu({ appId: '', appSecret: '', buffer: Buffer.from('x'), fetchImpl }), /App ID/s)
  await assert.rejects(() => uploadForFeishu({ appId: 'a', appSecret: 'b', buffer: Buffer.alloc(0), fileName: 'x.bin', fetchImpl }), /空的/s)
  await assert.rejects(
    () => uploadForFeishu({ appId: 'a', appSecret: 'b', buffer: Buffer.alloc(MAX_UPLOAD_BYTES + 1), fileName: 'big.bin', fetchImpl }),
    /30 MB/s,
  )
})

test('发送：先文字后文件，两条都成功', async () => {
  const { calls, fetchImpl } = mockFetch()
  const result = await sendFileToFeishu({
    appId: 'cli_up', appSecret: 'sec',
    buffer: Buffer.from('PNGDATA'), fileName: 'shot.png',
    chatIds: ['oc_a'], text: '这是今天的图', fetchImpl,
  })
  assert.equal(result.ok, true)
  assert.equal(result.kind, 'image')
  const messages = calls.filter((item) => item.url.includes('/im/v1/messages'))
  assert.equal(messages.length, 2, '文字 + 图片各一条')
  const bodies = messages.map((item) => JSON.parse(item.init.body))
  assert.equal(bodies[0].msg_type, 'text')
  assert.equal(bodies[1].msg_type, 'image')
  assert.deepEqual(JSON.parse(bodies[1].content), { image_key: 'img_k' })
})