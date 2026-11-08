/**
 * 把本地文件回传到飞书（DSH → 飞书）。
 *
 * 飞书发文件要两步：先上传拿 `file_key` / `image_key`，再发一条消息引用它。
 * 上传用 multipart，权限与下载同一个 `im:resource`。
 *
 * @module dsh-feishu-notify/upload
 */
import fs from 'node:fs'
import path from 'node:path'
import { tenantToken } from './channels/feishu.js'

/** 这些扩展名按图片走（飞书图片消息可以直接预览）。 */
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.ico'])

/** 上限：飞书单文件 30 MB。 */
export const MAX_UPLOAD_BYTES = 30 * 1024 * 1024

/**
 * 判断一个路径该按图片还是按文件发。
 * @param filePath - 本地路径。
 * @returns `'image'` 或 `'file'`。
 */
export function kindOfFile(filePath) {
  return IMAGE_EXTENSIONS.has(path.extname(String(filePath ?? '')).toLowerCase()) ? 'image' : 'file'
}

/**
 * 上传并拿到 key。
 * @param options - appId / appSecret / filePath（或 buffer + fileName）/ timeoutMs / fetchImpl。
 * @returns `{ key, kind, fileName, bytes }`。
 */
export async function uploadForFeishu({ appId, appSecret, filePath, buffer, fileName, timeoutMs, fetchImpl } = {}) {
  if (typeof appId !== 'string' || appId === '' || typeof appSecret !== 'string' || appSecret === '') {
    throw new Error('缺少 App ID / App Secret')
  }
  const name = typeof fileName === 'string' && fileName !== '' ? fileName : (typeof filePath === 'string' ? path.basename(filePath) : '')
  let data = buffer
  if (data === undefined) {
    if (typeof filePath !== 'string' || filePath === '') throw new Error('缺少要发送的文件')
    data = fs.readFileSync(filePath)
  }
  if (!Buffer.isBuffer(data) || data.length === 0) throw new Error('文件是空的')
  if (data.length > MAX_UPLOAD_BYTES) throw new Error(`文件超过 30 MB（${Math.round(data.length / 1024 / 1024)} MB）`)

  const doFetch = fetchImpl ?? globalThis.fetch
  const token = await tenantToken(appId, appSecret, doFetch)
  const kind = kindOfFile(name)
  const form = new FormData()
  if (kind === 'image') {
    form.append('image_type', 'message')
    form.append('image', new Blob([data]), name)
  } else {
    form.append('file_type', 'stream')
    form.append('file_name', name)
    form.append('file', new Blob([data]), name)
  }

  const url = kind === 'image'
    ? 'https://open.feishu.cn/open-apis/im/v1/images'
    : 'https://open.feishu.cn/open-apis/im/v1/files'
  const response = await doFetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
    signal: AbortSignal.timeout(Number.isFinite(timeoutMs) ? Math.max(5000, timeoutMs) : 60_000),
  })
  const parsed = await response.json().catch(() => ({}))
  if (parsed.code !== 0) throw new Error(`上传失败：code=${parsed.code} ${parsed.msg ?? ''}（缺 im:resource 权限时会这样）`)
  const key = kind === 'image' ? parsed.data?.image_key : parsed.data?.file_key
  if (typeof key !== 'string' || key === '') throw new Error('上传成功但没拿到 key')
  return { key, kind, fileName: name, bytes: data.length }
}

/**
 * 上传 + 发送一条消息（图片走 image 消息，其余走 file 消息）。
 * @param options - appId / appSecret / filePath（或 buffer+fileName）/ chatIds / text（可选附带说明）/ timeoutMs / fetchImpl。
 * @returns `{ ok, kind, fileName, results }`。
 */
export async function sendFileToFeishu({ appId, appSecret, filePath, buffer, fileName, chatIds, text, timeoutMs, fetchImpl } = {}) {
  const doFetch = fetchImpl ?? globalThis.fetch
  const uploaded = await uploadForFeishu({ appId, appSecret, filePath, buffer, fileName, timeoutMs, fetchImpl: doFetch })
  const targets = Array.isArray(chatIds) && chatIds.length > 0 ? chatIds : []
  if (targets.length === 0) throw new Error('没有目标会话')

  const message = uploaded.kind === 'image'
    ? { msg_type: 'image', content: { image_key: uploaded.key } }
    : { msg_type: 'file', content: { file_key: uploaded.key } }

  const results = []
  for (const chatId of targets) {
    // 说明文字先发，文件消息后发；文字发失败不影响文件
    if (typeof text === 'string' && text.trim() !== '') {
      try {
        await postMessage(doFetch, appId, appSecret, chatId, { msg_type: 'text', content: { text: text.trim() } }, timeoutMs)
      } catch {
        // 文字失败就算了，文件更重要
      }
    }
    try {
      const messageId = await postMessage(doFetch, appId, appSecret, chatId, message, timeoutMs)
      results.push({ ok: true, target: chatId, messageId })
    } catch (error) {
      results.push({ ok: false, target: chatId, error: String(error?.message ?? error) })
    }
  }
  return {
    ok: results.every((item) => item.ok),
    kind: uploaded.kind,
    fileName: uploaded.fileName,
    bytes: uploaded.bytes,
    results,
  }
}

/** 发一条消息到某个会话，返回 message_id。 */
async function postMessage(doFetch, appId, appSecret, chatId, body, timeoutMs) {
  const token = await tenantToken(appId, appSecret, doFetch)
  const content = typeof body.content === 'string' ? body.content : JSON.stringify(body.content ?? {})
  const response = await doFetch('https://open.feishu.cn/open-apis/im/v1/messages?receive_id_type=chat_id', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ receive_id: chatId, msg_type: body.msg_type, content }),
    signal: AbortSignal.timeout(Number.isFinite(timeoutMs) ? Math.max(5000, timeoutMs) : 30_000),
  })
  const parsed = await response.json().catch(() => ({}))
  if (parsed.code !== 0) throw new Error(`发送失败：code=${parsed.code} ${parsed.msg ?? ''}`)
  return parsed.data?.message_id ?? ''
}