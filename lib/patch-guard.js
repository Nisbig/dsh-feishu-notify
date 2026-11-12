/**
 * 保存后的自检：确认「插件自己的条目还在 patch 里」。
 *
 * 踩过的坑：配置页保存会重写 `cordis.patch.yml`，一旦写的方式是整体覆盖，
 * 本插件的**挂载条目**（`insert:` 里的那一行）就会一起消失——表现是插件突然
 * 不再加载（配置页 404、飞书完全没反应），而代码和配置文件都看着正常。
 *
 * 这里只做「读 + 判断」，把结论交给调用方决定是报错还是还原。
 *
 * @module dsh-feishu-notify/patch-guard
 */
import fs from 'node:fs'

/** 本插件在 profile 里的固定 id。 */
export const ENTRY_ID = 'feishu-notify'

/**
 * 检查 patch 文件里本插件的结构是否完整。
 * @param file - `cordis.patch.yml` 路径。
 * @param id - 条目 id，默认 `feishu-notify`。
 * @returns `{ ok, mounts, configs, reason }`
 *   - `mounts`：`insert:` 里挂载了几次（正常应为 1）
 *   - `configs`：顶层同 id 的配置覆盖行数（正常应为 1）
 *   - `ok`：两者都 ≥ 1
 */
export function inspectPatch(file, id = ENTRY_ID) {
  const empty = { ok: false, mounts: 0, configs: 0, reason: '读不到 patch 文件' }
  let text
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch {
    return empty
  }
  const lines = text.split(/\r?\n/)
  let mounts = 0
  let configs = 0
  let inInsert = false
  let insertIndent = 0

  for (const line of lines) {
    if (line.trim() === '' || line.trim().startsWith('#')) continue
    const indent = line.length - line.trimStart().length

    // 进入 / 离开 insert 块（insert 里的 id 是挂载，缩进更深）
    if (/^-\s*insert:\s*$/.test(line)) {
      inInsert = true
      insertIndent = indent
      continue
    }
    if (inInsert && indent <= insertIndent && /^-\s*/.test(line)) {
      inInsert = false
    }

    const match = line.match(/^\s*-?\s*id:\s*['"]?([\w.-]+)['"]?\s*$/)
    if (match === null || match[1] !== id) continue
    if (inInsert) mounts += 1
    else if (/^\s*-\s*id:/.test(line)) configs += 1
  }

  const ok = mounts >= 1 && configs >= 1
  const reason = ok
    ? ''
    : mounts === 0 && configs === 0
      ? '插件的挂载与配置条目都不见了（保存时被整体覆盖）'
      : mounts === 0
        ? '插件的挂载条目（insert 里的 id）不见了，插件将不再加载'
        : '插件的配置条目不见了'
  return { ok, mounts, configs, reason }
}

/**
 * 保存后自检：给不完整的 patch 准备一句能直接给用户看的话。
 * @param file - patch 路径。
 * @param options - id / backup（可选：备份文件路径，用于提示怎么恢复）。
 * @returns `{ ok, message }`
 */
export function verifyAfterSave(file, { id = ENTRY_ID, backup } = {}) {
  const state = inspectPatch(file, id)
  if (state.ok) return { ok: true, message: '' }
  const suffix = typeof backup === 'string' && backup !== '' ? `\n可以从备份恢复：${backup}` : ''
  return {
    ok: false,
    message: `⚠️ 配置已保存，但 ${id} 的条目结构不完整：${state.reason}${suffix}\n` +
      '请在 profile 的 cordis.patch.yml 末尾补回，否则重启后插件不会加载。',
    state,
  }
}