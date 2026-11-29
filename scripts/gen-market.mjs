#!/usr/bin/env node
/**
 * 从 market/sources.json + npm registry 生成 market/index.json（DSH 插件索引 format 1）。
 *
 *   node scripts/gen-market.mjs              # 生成
 *   node scripts/gen-market.mjs --check       # 只比对，不写文件（CI 用）
 *
 * 为什么要有这脚本：索引里每个版本都要一个精确的 publishTimestamp（Unix 秒），
 * 手抄必然出错，而 DSH 只要有一条不合规就整个索引拒收。
 * 生成后一定跑 scripts/validate-market.mjs —— 那里用的是 DSH 自带的校验器。
 *
 * 只读网络、只写 market/index.json，从不安装或执行任何包的代码。
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const MARKET = path.join(ROOT, 'market')
const SOURCES = path.join(MARKET, 'sources.json')
const OUTPUT = path.join(MARKET, 'index.json')
const REGISTRY = 'https://registry.npmjs.org'
const DOWNLOADS = 'https://api.npmjs.org/downloads/point/last-week'
const CHECK_ONLY = process.argv.includes('--check')
/**
 * --with-local：把仓库当前版本也写进索引。
 *
 * 为什么需要它：索引跟着 npm 包一起发，但发版那一刻 registry 上还没有这个版本，
 * 于是包里的索引永远滞后一版（发 0.29.1 时只能列到 0.29.0）。npm publish 会先跑
 * prepublishOnly，这一步用 --with-local 把即将发布的版本补进索引，包里那份就正确了。
 *
 * 只在 prepublishOnly 里用：平时（含 CI）跑不带这个 flag，绝不凭空列出 registry 上没有的版本。
 */
const WITH_LOCAL = process.argv.includes('--with-local')
const PKG = JSON.parse(await fs.readFile(path.join(ROOT, 'package.json'), 'utf8'))

const UA = 'dsh-market-index-generator (+https://gitee.com/zy230252/dsh-feishu-notify)'

async function getJson(url, timeoutMs = 25000) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, { signal: controller.signal, headers: { 'user-agent': UA } })
    if (!res.ok) throw new Error(`${res.status} ${res.statusText} — ${url}`)
    return await res.json()
  } finally {
    clearTimeout(timer)
  }
}

/** SemVer 比较：足够处理本仓库用到的 x.y.z 与带 prerelease 的形式。 */
function compareVersions(a, b) {
  const split = (v) => {
    const [core, pre = ''] = v.split('+')[0].split('-', 2)
    return [core.split('.').map((n) => Number(n) || 0), pre ? pre.split('.') : []]
  }
  const [ac, ap] = split(a)
  const [bc, bp] = split(b)
  for (let i = 0; i < 3; i += 1) {
    if (ac[i] !== bc[i]) return ac[i] - bc[i]
  }
  if (!ap.length && !bp.length) return 0
  if (!ap.length) return 1
  if (!bp.length) return -1
  for (let i = 0; i < Math.max(ap.length, bp.length); i += 1) {
    const x = ap[i]
    const y = bp[i]
    if (x === undefined) return -1
    if (y === undefined) return 1
    const nx = /^\d+$/.test(x)
    const ny = /^\d+$/.test(y)
    if (nx && ny && Number(x) !== Number(y)) return Number(x) - Number(y)
    if (nx !== ny) return nx ? -1 : 1
    if (x !== y) return x < y ? -1 : 1
  }
  return 0
}

/** 一个包在索引里的版本：未弃用、未设私有、且声明了 dsh.bundle。 */
function collectVersions(doc, entry) {
  const times = doc.time ?? {}
  const out = []
  for (const [version, manifest] of Object.entries(doc.versions ?? {})) {
    if (!manifest || typeof manifest !== 'object') continue
    if (manifest.deprecated) continue
    if (manifest.private === true) continue
    if (!manifest.dsh?.bundle) continue
    if (entry.includePrerelease === false && /-/.test(version.replace(/^v/, ''))) continue
    const iso = times[version]
    const published = iso ? Math.floor(Date.parse(iso) / 1000) : 0
    if (!Number.isInteger(published) || published <= 0) continue
    const record = {
      version,
      publishTimestamp: published,
      source: { type: 'npm' },
    }
    // 索引里的 engines.dsh 必须与包自身一致：包没声明就不写，别替它承诺兼容性。
    const range = manifest.engines?.dsh
    if (typeof range === 'string' && range.trim()) record.engines = { dsh: range.trim() }
    out.push(record)
  }
  out.sort((a, b) => compareVersions(b.version, a.version))
  return out
}

async function weeklyDownloads(name) {
  try {
    const doc = await getJson(`${DOWNLOADS}/${name.startsWith('@') ? name.replace('/', '%2F') : name}`)
    return Number.isFinite(doc?.downloads) ? doc.downloads : null
  } catch (err) {
    process.stderr.write(`  ! 周下载量取不到（${name}）：${err.message}\n`)
    return null
  }
}

function buildPlugin(entry, doc, downloads) {
  const highest = Object.entries(doc.versions ?? {})
    .map(([v, m]) => [v, m])
    .filter(([, m]) => m && !m.deprecated)
    .sort((a, b) => compareVersions(b[0], a[0]))[0]?.[1]
  const versions = collectVersions(doc, entry)
  if (!versions.length) throw new Error(`${entry.name}: registry 里没有声明 dsh.bundle 的可发布版本`)

  const plugin = { name: entry.name }
  const title = entry.title ?? highest?.dsh?.bundle?.title
  const description = entry.description ?? highest?.description
  if (title) plugin.title = title
  if (description) plugin.description = description
  if (entry.icon) plugin.icon = entry.icon
  plugin.author = entry.author ?? highest?.author?.name ?? 'zy230252'
  if (entry.homepage ?? highest?.homepage) plugin.homepage = entry.homepage ?? highest.homepage
  if (entry.repository ?? highest?.repository) {
    const repo = entry.repository ?? { url: `https://github.com/${String(highest.repository.url).replace(/^git\+|\.git$|^github:/g, '')}` }
    plugin.repository = repo
  }
  const metadata = {}
  if (entry.category) metadata.category = entry.category
  // keywords 会进「发现」页的搜索匹配范围（包名 + 作者 + keywords + 各语言标题/描述/分类标签）。
  // 注意字段位置：插件级 `keywords` 会被校验器当未知字段丢掉，必须在 metadata.keywords。
  const keywords = Array.isArray(entry.keywords) && entry.keywords.length
    ? entry.keywords
    : (Array.isArray(highest?.keywords) ? highest.keywords : [])
  if (keywords.length) metadata.keywords = keywords
  if (Array.isArray(entry.labels) && entry.labels.length) metadata.labels = entry.labels
  const sortKeys = { ...(entry.sortKeys ?? {}) }
  if (downloads !== null) sortKeys.npm_weekly_downloads = downloads
  if (Object.keys(sortKeys).length) metadata.sortKeys = sortKeys
  if (Object.keys(metadata).length) plugin.metadata = metadata
  plugin.versions = versions
  return plugin
}

/** --with-local：把仓库当前版本补进索引（仅 prepublishOnly 使用，见上方注释）。 */
function prependLocalVersion(plugin) {
  if (PKG.name !== plugin.name) return
  if (!PKG.dsh?.bundle) return
  if (!/^\d+\.\d+\.\d+/.test(PKG.version ?? '')) return
  if (plugin.versions.some((v) => v.version === PKG.version)) return
  const record = { version: PKG.version, publishTimestamp: Math.floor(Date.now() / 1000), source: { type: 'npm' } }
  const range = PKG.engines?.dsh
  if (typeof range === 'string' && range.trim()) record.engines = { dsh: range.trim() }
  plugin.versions.unshift(record)
  plugin.versions.sort((a, b) => compareVersions(b.version, a.version))
  process.stdout.write(`  含本地未发布版本 ${PKG.version}（--with-local，随本次发布上线）\n`)
}

async function main() {
  const sources = JSON.parse(await fs.readFile(SOURCES, 'utf8'))
  if (!sources.title?.en) throw new Error('sources.json: title 必须带 en（DSH 要求本地化文本对象含 en）')
  if (!Array.isArray(sources.plugins) || !sources.plugins.length) throw new Error('sources.json: plugins 不能为空')

  const index = { format: 1, title: sources.title }
  if (sources.description) index.description = sources.description
  const metadata = {}
  if (sources.categories && Object.keys(sources.categories).length) metadata.categories = sources.categories
  if (sources.labels && Object.keys(sources.labels).length) metadata.labels = sources.labels
  if (sources.sortKeys && Object.keys(sources.sortKeys).length) metadata.sortKeys = sources.sortKeys
  if (Object.keys(metadata).length) index.metadata = metadata

  const plugins = []
  for (const entry of sources.plugins) {
    if (!entry?.name) throw new Error('sources.json: 每个插件都要有 name')
    process.stdout.write(`· ${entry.name}\n`)
    const doc = await getJson(`${REGISTRY}/${entry.name.startsWith('@') ? entry.name.replace('/', '%2F') : entry.name}`)
    const downloads = await weeklyDownloads(entry.name)
    const plugin = buildPlugin(entry, doc, downloads)
    if (WITH_LOCAL) prependLocalVersion(plugin)
    process.stdout.write(
      `  ${plugin.versions.length} 个版本，最新 ${plugin.versions[0].version}` +
        (downloads === null ? '' : `，周下载 ${downloads}`) +
        '\n',
    )
    plugins.push(plugin)
  }
  index.plugins = plugins

  const body = `${JSON.stringify(index, null, 2)}\n`
  const previous = await fs.readFile(OUTPUT, 'utf8').catch(() => null)
  if (CHECK_ONLY) {
    if (previous === body) {
      process.stdout.write('index.json 与生成结果一致\n')
      return
    }
    process.stderr.write('index.json 与 registry 现状不一致，请运行 node scripts/gen-market.mjs\n')
    process.exitCode = 1
    return
  }
  if (previous === body) {
    process.stdout.write('index.json 无变化\n')
    return
  }
  await fs.writeFile(OUTPUT, body, 'utf8')
  process.stdout.write(`已写入 ${path.relative(ROOT, OUTPUT)}（${Buffer.byteLength(body)} 字节）\n`)
}

await main()