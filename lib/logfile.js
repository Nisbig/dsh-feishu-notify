/**
 * 日志文件：按大小滚动，避免 `notify.log` 无限增长。
 *
 * 规则很简单：追加前看一眼大小，超过上限就把当前文件改名为 `<file>.1`
 * （覆盖上一份 `.1`），新文件从空开始。只保留一份历史，够排查用，
 * 也不会把磁盘吃满。
 *
 * @module dsh-feishu-notify/logfile
 */
import fs from 'node:fs'

/** 默认上限：5 MB。 */
export const DEFAULT_MAX_BYTES = 5 * 1024 * 1024

/**
 * 追加一行日志，必要时先滚动。
 * @param options - file / line / maxBytes / keep（保留几份历史，默认 1）。
 * @returns `{ ok, rotated }`；写失败时 `ok: false`，调用方忽略即可。
 */
export function appendLogLine({ file, line, maxBytes = DEFAULT_MAX_BYTES, keep = 1 } = {}) {
  if (typeof file !== 'string' || file === '') return { ok: false, rotated: false }
  const text = String(line ?? '')
  if (text === '') return { ok: true, rotated: false }
  const limit = Number.isFinite(maxBytes) && maxBytes > 0 ? maxBytes : DEFAULT_MAX_BYTES
  let rotated = false
  try {
    const size = fs.existsSync(file) ? fs.statSync(file).size : 0
    if (size > 0 && size + text.length + 1 > limit) {
      // 从最旧的一份开始腾位置：通知.log.2 -> .3 … 或者直接删掉多余的
      for (let index = keep; index >= 1; index -= 1) {
        const target = index === 1 ? `${file}.1` : `${file}.${index}`
        const source = index === 1 ? file : `${file}.${index - 1}`
        if (!fs.existsSync(source)) continue
        if (index === keep && fs.existsSync(target)) fs.rmSync(target, { force: true })
        fs.renameSync(source, target)
      }
      rotated = true
    }
    fs.appendFileSync(file, `${text}\n`)
    return { ok: true, rotated }
  } catch {
    return { ok: false, rotated: false }
  }
}
