/**
 * 文档不改「写死」——这里断言：
 * 1. `docs/config-reference.md` 与代码生成的产物逐字一致（字段/环境变量变了就必须重新生成）；
 * 2. 每个字段都有中文说明（防止新增字段后文档里出现占位符）；
 * 3. `.env.example` 覆盖了所有 `DSH_NOTIFY_*` 变量；
 * 4. 文档里的相对链接都指向真实文件（防 404 死链）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { renderConfigReference, OUTPUT } from '../scripts/gen-docs.mjs'
import { DEFAULTS } from '../lib/config.js'
import { ENV_BINDINGS } from '../lib/env.js'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')

test('config-reference.md 与代码一致（跑 npm run docs 重新生成）', () => {
  const expected = renderConfigReference()
  assert.ok(fs.existsSync(OUTPUT), 'docs/config-reference.md 不存在')
  const actual = fs.readFileSync(OUTPUT, 'utf8')
  assert.equal(actual, expected, 'docs/config-reference.md 与代码不同步，请运行 npm run docs')
})

test('每个配置字段都有中文说明，没有占位符漏出', () => {
  const text = renderConfigReference()
  assert.equal(text.includes('缺说明'), false, '有字段没写说明（GLOBAL_NOTES / INBOUND_NOTES）')
  // 全局与 inbound 的键都必须出现在表里
  for (const key of Object.keys(DEFAULTS)) {
    if (key === 'channels') continue
    assert.ok(text.includes(`\`${key}\``), `字段 ${key} 没出现在文档里`)
  }
  for (const [key] of Object.entries(DEFAULTS.inbound)) {
    assert.ok(text.includes(`\`${key}\``), `inbound.${key} 没出现在文档里`)
  }
})

test('.env.example 覆盖全部 DSH_NOTIFY_* 变量', () => {
  const example = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8')
  const missing = ENV_BINDINGS.filter((binding) => !example.includes(binding.name)).map((binding) => binding.name)
  assert.deepEqual(missing, [], `这些变量没写进 .env.example：${missing.join(', ')}`)
})

test('文档里的相对链接都指向存在的文件', () => {
  const files = [
    'README.md',
    'README.zh.md',
    'CONTRIBUTING.md',
    'SECURITY.md',
    ...fs.readdirSync(path.join(ROOT, 'docs')).filter((name) => name.endsWith('.md')).map((name) => path.join('docs', name)),
  ].filter((file) => fs.existsSync(path.join(ROOT, file)))

  const broken = []
  for (const file of files) {
    const text = fs.readFileSync(path.join(ROOT, file), 'utf8')
    const regex = /\[[^\]]*\]\(([^)]+)\)/g
    let match
    while ((match = regex.exec(text)) !== null) {
      const raw = match[1].trim()
      if (/^(https?:|mailto:|#)/.test(raw)) continue
      const target = raw.split('#')[0].split('?')[0]
      if (target === '') continue
      const resolved = path.resolve(path.dirname(path.join(ROOT, file)), decodeURI(target))
      if (!fs.existsSync(resolved)) broken.push(`${file} -> ${raw}`)
    }
  }
  assert.deepEqual(broken, [], `死链：\n${broken.join('\n')}`)
})