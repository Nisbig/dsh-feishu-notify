/**
 * 长连接 SDK 的查找逻辑：别人新克隆仓库时 `tools/sdk` 是空的（被 gitignore），
 * 所以必须能自适应「插件根目录装过」的情况，并在完全找不到时给出可照抄的命令。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DEFAULT_SDK_ENTRY, sdkCandidates, resolveSdkPath, loadSdk } from '../lib/inbound-ws.js'

test('候选 SDK 入口：显式 → tools/sdk → 插件根目录，且去重', () => {
  const explicit = 'D:/custom/node-sdk/index.js'
  const list = sdkCandidates(explicit)
  assert.equal(list[0], explicit)
  assert.ok(list.includes(DEFAULT_SDK_ENTRY), '应当包含 tools/sdk 的默认入口')
  assert.ok(list.some((item) => item.includes(path.join('node_modules', '@larksuiteoapi', 'node-sdk'))), '应当包含插件根目录的 node_modules')
  assert.equal(new Set(list).size, list.length, '不应有重复项')

  // 不传显式入口时不该出现空串
  assert.equal(sdkCandidates().includes(''), false)
  assert.equal(sdkCandidates('').includes(''), false)
})

test('resolveSdkPath 取第一个真实存在的路径', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sdk-candidates-'))
  const missing = path.join(dir, 'nope.js')
  const present = path.join(dir, 'sdk', 'index.js')
  fs.mkdirSync(path.dirname(present), { recursive: true })
  fs.writeFileSync(present, 'module.exports = { ok: true }\n', 'utf8')

  assert.equal(resolveSdkPath([missing, present]), present)
  assert.equal(resolveSdkPath([missing]), undefined)
  assert.equal(resolveSdkPath([]), undefined)
  // 空值不该抛错
  assert.equal(resolveSdkPath([undefined, '', null, present]), present)
})

test('找不到 SDK 时，报错里带两条可照抄的安装命令', () => {
  // 用一个只有不存在路径的候选列表无法注入，所以这里直接验证 loadSdk 的真实报错文案：
  // 本机装了 SDK 时会成功加载，因此只在「确实没装」的环境断言文案。
  const installed = resolveSdkPath(sdkCandidates()) !== undefined
  if (installed) {
    const sdk = loadSdk()
    assert.equal(typeof sdk, 'object')
    assert.ok(sdk.WSClient, '加载到的 SDK 应当有 WSClient')
    return
  }
  assert.throws(() => loadSdk(), (error) => {
    assert.match(error.message, /npm i @larksuiteoapi\/node-sdk/)
    assert.match(error.message, /pnpm --dir/)
    assert.match(error.message, /只发通知不需要/)
    return true
  })
})