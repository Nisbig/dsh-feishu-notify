/**
 * 配置兜底写入：当 `configEditor` 不可用（或它的内部签名在升级中变了）时，
 * 直接、原子地改 profile 的 `cordis.patch.yml`，让“保存”按钮不会随宿主 API 一起失效。
 *
 * 只做一件保守的事：把自己管理的那一段（带固定标记）追加/替换到文件末尾。
 * patch 组合是“同一行 id 后者覆盖前者”，所以追加一段同 id、同 name 的覆盖行即可生效，
 * 且不会碰用户的其它配置与注释。
 *
 * @module dsh-feishu-notify/persist
 */
import fs from 'node:fs'
import path from 'node:path'

/** 本模块管理的段落标记；同一文件里只保留一份。 */
export const MANAGED_MARKER = '# == feishu-notify (managed by its settings page)'

/** YAML 标量：字符串一律单引号，内部 `'` 用 `''` 转义。 */
export function yamlScalar(value) {
  if (typeof value === 'boolean' || typeof value === 'number') return String(value)
  const text = value === null || value === undefined ? '' : String(value)
  return `'${text.replace(/'/g, "''")}'`
}

/**
 * 递归渲染 YAML 值（支持字符串/数字/布尔/数组/嵌套对象）。
 * @param value - 任意配置值。
 * @param indent - 当前键的缩进层级（空格数）。
 * @returns 该值之后的行（不含键本身）。
 */
function renderValue(value, indent) {
  const pad = ' '.repeat(indent)
  if (Array.isArray(value)) {
    if (value.length === 0) return []
    return value.flatMap((item) => (item !== null && typeof item === 'object' ? [`${pad}-`, ...renderValue(item, indent + 2)] : [`${pad}- ${yamlScalar(item)}`]))
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value)
    if (entries.length === 0) return []
    return entries.flatMap(([key, item]) => {
      if (Array.isArray(item)) return item.length === 0 ? [`${pad}${key}: []`] : [`${pad}${key}:`, ...renderValue(item, indent + 2)]
      if (item !== null && typeof item === 'object') {
        const nested = renderValue(item, indent + 2)
        return nested.length === 0 ? [`${pad}${key}: {}`] : [`${pad}${key}:`, ...nested]
      }
      return [`${pad}${key}: ${yamlScalar(item)}`]
    })
  }
  return [`${pad}${yamlScalar(value)}`]
}

/**
 * 渲染一段覆盖行（含段落标记）。
 * @param options - id、name、config（归一化后的原始配置）。
 * @returns 以换行结尾的 YAML 文本。
 */
export function renderOverrideBlock({ id, name, config }) {
  const lines = [MANAGED_MARKER, '# 由配置页写入；删掉这一段即可恢复上一层配置。', `- id: ${yamlScalar(id).replace(/'/g, '')}`, `  name: ${yamlScalar(name)}`, '  config:']
  for (const [key, value] of Object.entries(config)) {
    if (Array.isArray(value)) {
      if (value.length === 0) {
        lines.push(`    ${key}: []`)
        continue
      }
      lines.push(`    ${key}:`)
      for (const item of value) lines.push(`      - ${yamlScalar(item)}`)
      continue
    }
    if (value !== null && typeof value === 'object') {
      const nested = renderValue(value, 6)
      if (nested.length === 0) lines.push(`    ${key}: {}`)
      else lines.push(`    ${key}:`, ...nested)
      continue
    }
    lines.push(`    ${key}: ${yamlScalar(value)}`)
  }
  return `${lines.join('\n')}\n`
}

/**
 * 找出 profile patch 的路径。
 * @param services - { configEditor, profileContext }（均可为 undefined）。
 * @returns 绝对路径，找不到时返回 undefined。
 */
export function resolvePatchPath({ configEditor, profileContext } = {}) {
  const candidates = [configEditor?.documentPath, profileContext?.patchPath]
  if (typeof profileContext?.dir === 'string' && profileContext.dir !== '') candidates.push(path.join(profileContext.dir, 'cordis.patch.yml'))
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate !== '') return candidate
  }
  return undefined
}

/**
 * 把覆盖行写进 patch 文件（原子替换，保留其余内容）。
 * @param options - file、id、name、config。
 * @returns `{ path, replaced, bytes }`。
 */
export function writePatchRow({ file, id, name, config }) {
  if (typeof file !== 'string' || file === '') throw new Error('缺少 patch 文件路径')
  if (typeof name !== 'string' || name === '') throw new Error('缺少插件条目 name（无法定位要覆盖的行）')

  let before = ''
  let existed = true
  try {
    before = fs.readFileSync(file, 'utf8')
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    existed = false
  }

  const markerIndex = before.indexOf(MANAGED_MARKER)
  const replaced = markerIndex >= 0
  const trimmed = before.trim()
  let head
  if (replaced) head = before.slice(0, markerIndex)
  else if (trimmed === '' || trimmed === '[]') head = ''
  else head = `${before.replace(/\s*$/, '')}\n`

  const block = renderOverrideBlock({ id, name, config })
  const next = `${head}${block}`

  const tmp = `${file}.feishu-notify.tmp`
  fs.writeFileSync(tmp, next, 'utf8')
  fs.renameSync(tmp, file)
  return { path: file, replaced, bytes: Buffer.byteLength(next), created: existed === false }
}