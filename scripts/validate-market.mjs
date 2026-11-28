#!/usr/bin/env node
/**
 * 校验 market/index.json 能不能被 DSH 接受。
 *
 * 分两层：
 *  1. 结构层（任何机器都能跑）：format / title.en / 版本时间戳 / 降序 / 图标文件存在 / 无 BOM；
 *  2. 语义层（在本机装了 DSH 的地方跑）：用 DSH 自带的
 *     @deepseek-ai/dsh-plugin-market-index 跑 parseMarketIndex —— 和「发现」页是同一份规则。
 *
 * 因为校验器在 Desktop 的 app.asar 里，普通 node 读不了 asar，必须用 Electron 当 node：
 *
 *   $env:ELECTRON_RUN_AS_NODE = '1'
 *   & $env:DSH_NODE_EXECUTABLE scripts/validate-market.mjs
 *
 * 没有 DSH 的环境（例如 CI）直接 `node scripts/validate-market.mjs`，语义层会跳过而不是失败。
 */
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const MARKET = path.join(ROOT, 'market')
const INDEX_FILE = path.join(MARKET, 'index.json')
const MAX_INDEX_BYTES = 128 * 1024 * 1024
const MAX_ICON_BYTES = 32 * 1024

const INDEX_URL =
  process.env.DSH_MARKET_INDEX_URL ??
  'https://cdn.jsdelivr.net/npm/dsh-feishu-lark-notify@latest/market/index.json'

let failures = 0
let checks = 0

function ok(label, detail = '') {
  checks += 1
  process.stdout.write(`  PASS  ${label}${detail ? ` — ${detail}` : ''}\n`)
}
function bad(label, detail) {
  checks += 1
  failures += 1
  process.stdout.write(`  FAIL  ${label} — ${detail}\n`)
}
function skip(label, detail) {
  process.stdout.write(`  SKIP  ${label} — ${detail}\n`)
}
function expect(cond, label, detail) {
  if (cond) ok(label, detail)
  else bad(label, detail)
  return cond
}

function compareVersions(a, b) {
  const strip = (v) => v.split('+')[0].split('-')
  const [ax, ap = ''] = strip(a)
  const [bx, bp = ''] = strip(b)
  const an = ax.split('.').map(Number)
  const bn = bx.split('.').map(Number)
  for (let i = 0; i < 3; i += 1) {
    if ((an[i] ?? 0) !== (bn[i] ?? 0)) return (an[i] ?? 0) - (bn[i] ?? 0)
  }
  if (!ap && !bp) return 0
  if (!ap) return 1
  if (!bp) return -1
  return ap < bp ? -1 : ap > bp ? 1 : 0
}

// ---------- 1. 结构层 ----------
process.stdout.write(`索引文件：${path.relative(ROOT, INDEX_FILE)}\n索引 URL：${INDEX_URL}\n\n[结构]\n`)

let raw
try {
  raw = fs.readFileSync(INDEX_FILE)
} catch (err) {
  bad('读取 index.json', err.message)
  process.exit(1)
}

expect(raw.length > 0, '非空文件', `${raw.length} 字节`)
expect(raw.length < MAX_INDEX_BYTES, '体积上限', `≤ 128 MiB`)
expect(!(raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf), '无 UTF-8 BOM', 'DSH 按严格 UTF-8 解析')

let index
try {
  index = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw))
  ok('严格 UTF-8 + JSON 可解析')
} catch (err) {
  bad('严格 UTF-8 + JSON 可解析', err.message)
  process.exit(1)
}

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
expect(index.format === 1, 'format', '= 1')
expect(typeof index.title?.en === 'string' && index.title.en.length > 0, 'title.en 存在', '本地化对象必须含 en')
expect(Array.isArray(index.plugins) && index.plugins.length > 0, 'plugins 非空')

const categories = Object.keys(index.metadata?.categories ?? {})
const labels = Object.keys(index.metadata?.labels ?? {})
const sortKeys = Object.keys(index.metadata?.sortKeys ?? {})
const seen = new Set()

for (const plugin of index.plugins ?? []) {
  const where = `plugins[${plugin.name ?? '?'}]`
  if (!expect(typeof plugin.name === 'string' && plugin.name, `${where}.name`)) continue
  expect(!seen.has(plugin.name), `${where} 名字唯一`)
  seen.add(plugin.name)
  expect(plugin.title === undefined || typeof plugin.title?.en === 'string', `${where}.title.en`)

  if (plugin.metadata?.category !== undefined) {
    expect(categories.includes(plugin.metadata.category), `${where}.metadata.category 已声明`, plugin.metadata.category)
  }
  for (const label of plugin.metadata?.labels ?? []) {
    expect(labels.includes(label), `${where}.metadata.labels 已声明`, label)
  }
  for (const key of Object.keys(plugin.metadata?.sortKeys ?? {})) {
    expect(sortKeys.includes(key), `${where}.metadata.sortKeys 已声明`, key)
  }

  // 图标：内联 data: 或 http(s) 绝对 URL 或相对路径；相对路径必须真的落在 market/ 里
  if (plugin.icon) {
    if (/^data:/.test(plugin.icon)) {
      const payload = plugin.icon.slice(plugin.icon.indexOf(',') + 1)
      expect(Buffer.from(payload, 'base64').length <= MAX_ICON_BYTES, `${where}.icon 内联体积`, '≤ 32 KiB')
    } else if (/^https?:/.test(plugin.icon)) {
      ok(`${where}.icon 绝对 URL`, plugin.icon)
    } else {
      const file = path.join(MARKET, plugin.icon)
      const exists = fs.existsSync(file)
      if (expect(exists, `${where}.icon 文件存在`, plugin.icon)) {
        expect(fs.statSync(file).size <= MAX_ICON_BYTES, `${where}.icon 文件体积`, '≤ 32 KiB')
      }
    }
  }

  const versions = plugin.versions
  if (!expect(Array.isArray(versions) && versions.length > 0, `${where}.versions 非空`)) continue
  for (let i = 0; i < versions.length; i += 1) {
    const v = versions[i]
    const tag = `${where}.versions[${v.version ?? i}]`
    if (!expect(/^\d+\.\d+\.\d+/.test(v.version ?? ''), `${tag}.version 是 SemVer`)) continue
    expect(Number.isInteger(v.publishTimestamp) && v.publishTimestamp > 0, `${tag}.publishTimestamp 整数秒`)
    const source = v.source
    if (expect(source && typeof source.type === 'string', `${tag}.source`)) {
      if (source.type === 'npm') {
        ok(`${tag}.source.type = npm`)
      } else if (source.type === 'git') {
        expect(/^[0-9a-f]{40}$/.test(source.commit ?? ''), `${tag}.source.commit 40 位 sha`)
        expect(/^https:/.test(source.url ?? ''), `${tag}.source.url 是 https`)
      } else {
        bad(`${tag}.source.type`, '只能是 npm 或 git')
      }
    }
    if (v.engines !== undefined) {
      expect(typeof v.engines?.dsh === 'string' && v.engines.dsh.trim(), `${tag}.engines.dsh 是范围字符串`)
    }
  }
  for (let i = 1; i < versions.length; i += 1) {
    if (compareVersions(versions[i - 1].version, versions[i].version) <= 0) {
      bad(`${where}.versions 降序`, `${versions[i - 1].version} 之后是 ${versions[i].version}`)
      break
    }
  }
  ok(`${where}.versions 降序`)

  // engines 与包自身一致（只在索引里的版本 == 仓库当前版本时才有意义）
  const same = versions.find((v) => v.version === pkg.version)
  if (same) {
    const inPkg = pkg.engines?.dsh
    if (inPkg && same.engines?.dsh !== inPkg) {
      bad(`${where} engines.dsh 与 package.json 一致`, `索引 ${same.engines?.dsh} / 包 ${inPkg}`)
    } else if (!inPkg && same.engines?.dsh) {
      bad(`${where} engines.dsh 与 package.json 一致`, `package.json 没有 engines.dsh，索引不该声明`)
    } else if (!inPkg) {
      skip(`${where} engines.dsh`, 'package.json 尚未声明 engines.dsh，索引里也不写（下一个版本再带）')
    } else {
      ok(`${where} engines.dsh 与 package.json 一致`, inPkg)
    }
  }
}

// ---------- 2. 语义层：DSH 自带校验器 ----------
function loadValidator() {
  const install = process.env.DSH_INSTALL_DIR
  if (!install) {
    skip('parseMarketIndex', '没有 DSH_INSTALL_DIR；结构层通过即视为合格，语义层请在本机 DSH 环境再跑一次')
    return null
  }
  const validatorDir = path.join(path.dirname(install), 'dsh-plugin-market-index')
  try {
    return createRequire(import.meta.url)(validatorDir)
  } catch (err) {
    skip('parseMarketIndex', `无法加载 ${validatorDir}（普通 node 读不了 app.asar，请用 ELECTRON_RUN_AS_NODE + DSH_NODE_EXECUTABLE）：${err.message}`)
    return null
  }
}

function validateWithDSH(mod, indexObject, label) {
  let parsed
  try {
    parsed = mod.parseMarketIndex(indexObject, INDEX_URL)
    ok(`parseMarketIndex 接受${label}`)
  } catch (err) {
    bad(`parseMarketIndex 拒绝${label}`, `${err.path ?? ''} ${err.reason ?? err.message}`)
    return
  }
  for (const plugin of parsed.plugins) {
    const stable = plugin.versions.find((v) => !/-/.test(v.version))
    const target = stable ?? plugin.versions[0]
    const got = mod.marketInstallTarget(plugin.name, target)
    const want = `${plugin.name}@${target.version}`
    expect(got?.spec === want, `install spec（默认版本 ${target.version}）`, got?.spec)
  }
  // 图标相对路径在真实索引 URL 下会解析成什么
  for (const plugin of parsed.plugins) {
    if (plugin.icon) ok(`${plugin.name}.icon 解析为`, plugin.icon)
  }
  ok('版本集合', parsed.plugins.map((p) => `${p.name}: ${p.versions.length} 个版本，最新 ${p.versions[0].version}`).join('；'))
}

process.stdout.write('\n[DSH 校验器 · 本地文件]\n')
const validator = loadValidator()
if (validator) validateWithDSH(validator, index, '索引')

// ---------- 3. 传输层：真的按 URL 取一次（--http）----------
if (process.argv.includes('--http')) {
  process.stdout.write(`\n[传输 · ${INDEX_URL}]\n`)
  let res
  try {
    res = await fetch(INDEX_URL, { redirect: 'manual', headers: { 'user-agent': 'dsh-market-check' } })
  } catch (err) {
    bad('GET 索引 URL', err.message)
  }
  if (res) {
    const okStatus = expect(res.status >= 200 && res.status < 300, '状态码 2xx', String(res.status))
    if (!okStatus && res.status >= 300 && res.status < 400) {
      bad('不能重定向', `DSH 拒绝重定向，改用 ${res.headers.get('location') ?? '最终地址'}`)
    }
    expect(/json/i.test(res.headers.get('content-type') ?? ''), 'Content-Type 是 JSON', res.headers.get('content-type') ?? '(缺失)')
    const bytes = Buffer.from(await res.arrayBuffer())
    expect(bytes.length > 0 && bytes.length < MAX_INDEX_BYTES, '响应体积', `${bytes.length} 字节`)
    let remote
    try {
      remote = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
      ok('响应是严格 UTF-8 的 JSON')
    } catch (err) {
      bad('响应是严格 UTF-8 的 JSON', err.message)
    }
    if (remote && validator) validateWithDSH(validator, remote, '远程索引')
    // 图标真的能取到（DSH 相对索引 URL 解析图标）
    const icon = remote?.plugins?.find((p) => p.icon && !/^(data:|https?:)/.test(p.icon))?.icon
    if (icon) {
      const iconUrl = new URL(icon, INDEX_URL).href
      try {
        const iconRes = await fetch(iconUrl, { redirect: 'manual' })
        expect(iconRes.status === 200, '图标可取到', `${iconUrl} → ${iconRes.status}`)
      } catch (err) {
        bad('图标可取到', `${iconUrl} → ${err.message}`)
      }
    }
  }
}

process.stdout.write(`\n${failures ? '✗' : '✓'} ${checks - failures}/${checks} 项通过\n`)
if (failures) process.exitCode = 1