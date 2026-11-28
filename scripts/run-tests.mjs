#!/usr/bin/env node
/**
 * 跨 Node 版本的测试入口。
 *
 * 为什么不直接在 package.json 里写 `node --test "test/*.test.mjs"`：
 * - Node 20 的 `--test` **不展开 glob**，会报
 *   `Could not find '.../test/*.test.mjs'` 直接失败（Node 22+ 才支持 glob 模式），
 *   所以 node 20 的 CI 一直是红的；
 * - 而退回 `node --test`（不带参数）也不行：自动发现会把
 *   `scripts/test-app-send.mjs`（真会发消息的手动脚本）和 `test/helpers.mjs`
 *   也当成测试文件跑，前者必然失败。
 *
 * 所以这里自己展开 `test/*.test.mjs`，把确切文件列表交给 `--test`。
 * 额外参数透传，例如 `node scripts/run-tests.mjs --watch`。
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const TEST_DIR = path.join(ROOT, 'test')

const files = fs
  .readdirSync(TEST_DIR)
  .filter((name) => name.endsWith('.test.mjs'))
  .sort()
  .map((name) => path.join('test', name))

if (files.length === 0) {
  console.error('没有找到 test/*.test.mjs')
  process.exit(1)
}

const extra = process.argv.slice(2)
const child = spawnSync(process.execPath, ['--test', ...extra, ...files], { cwd: ROOT, stdio: 'inherit' })
process.exit(child.status ?? 1)