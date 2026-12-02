/**
 * Markdown → 飞书卡片 `lark_md` 能渲染的样子。
 *
 * 为什么需要它：飞书卡片 1.0 的 `lark_md` **只渲染行内样式**（`**粗体**`、`*斜体*`、
 * `~~删除~~`、链接、@、表情、换行）。标题 `#`、代码块 ```、表格、列表符号、图片、
 * 引用全都不认 —— 原样显示成源码。而 agent 的最终回答天然是 Markdown，
 * 于是用户在飞书里看到的就是一屏 `##` 和反引号。
 *
 * 这里只做「降级」，不改语义：
 *   `# 标题`      → `**标题**`
 *   `- 项`        → `• 项`
 *   ``` 代码 ```   → 每行前缀 `┃`（视觉上框住，且不会被当成正文）
 *   `| a | b |`   → `a ｜ b`（表格分隔行丢弃）
 *   `` `x` ``     → `x`（反引号在 lark_md 里是字面量）
 *   `[文字](url)` → `文字（url）`
 *   `![alt](url)` → `alt`
 *   `<br>` 等标签  → 去掉
 * 已经是 `**粗体**` 的不会被二次包裹。
 *
 * 想「真渲染」标题/代码块/表格，只能上飞书**卡片 2.0**（schema 2.0 的 markdown 组件），
 * 那是破坏性迁移，不在这个函数的职责里。
 */

const FENCE = /^\s*(```|~~~)(.*)$/
const HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/
const HR = /^\s*([-*_])\1{2,}\s*$/
const TABLE_SEP = /^\s*\|?[\s:|-]+\|?\s*$/
const TABLE_ROW = /^\s*\|(.+)\|\s*$/
const BULLET = /^(\s*)[-*+]\s+(.*)$/
const ORDERED = /^(\s*)(\d+)[.)]\s+(.*)$/
const QUOTE = /^\s*>\s?(.*)$/
const HTML_TAG = /<[^>]{1,120}>/g

/** 行内降级：rich = 保留 lark_md 支持的粗体/斜体/删除线；plain = 全部去掉。 */
function inline(text, mode) {
  let out = text
  // 图片：保留 alt 作为说明
  out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)[^)]*\)/g, (_m, alt) => (String(alt).trim() === '' ? '🖼 图片' : String(alt).trim()))
  // 链接：lark_md 支持 [文字](url)，但长 URL 会把卡片撑花，统一转成「文字（url）」
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)[^)]*\)/g, (_m, label, url) => `${label}（${url}）`)
  // 行内代码：反引号在 lark_md 里是字面量
  out = out.replace(/`([^`\n]+)`/g, '$1')
  if (mode === 'plain') {
    // 先粗体/删除线，再斜体（顺序不能反，否则 **x** 会被斜体规则拆开）
    out = out.replace(/\*\*([^*\n]+)\*\*/g, '$1').replace(/__([^_\n]+)__/g, '$1')
    out = out.replace(/~~([^~\n]+)~~/g, '$1')
    out = out.replace(/(^|[^\w*])\*([^*\n]+)\*(?=[^\w*]|$)/g, '$1$2')
    out = out.replace(/(^|[^\w_])_([^_\n]+)_(?=[^\w_]|$)/g, '$1$2')
  } else {
    // lark_md 只认 ** 和 ~~；把 __x__ 统一成 **x**
    out = out.replace(/__([^_\n]+)__/g, '**$1**')
  }
  return out.replace(HTML_TAG, '')
}

/**
 * 把一段 Markdown 转成 lark_md。
 * @param input - 原始 Markdown 文本（agent 的最终回答）。
 * @returns 可在飞书卡片 `lark_md` 里正常显示的文本。
 */
export function toLarkMd(input) {
  return convert(input, 'rich')
}

/**
 * 同上的纯文本版本（用于 `style: 'text'` 的普通消息）。
 * @param input - 原始 Markdown 文本。
 * @returns 去掉全部标记的纯文本。
 */
export function toPlainText(input) {
  return convert(input, 'plain')
}

function convert(input, mode) {
  if (typeof input !== 'string' || input === '') return ''
  const source = input.replace(/\r\n?/g, '\n').split('\n')
  const out = []
  let fence = null // { lang }

  for (const rawLine of source) {
    const fenceMatch = FENCE.exec(rawLine)
    if (fenceMatch !== null) {
      if (fence === null) {
        fence = { lang: String(fenceMatch[2] ?? '').trim() }
        if (mode === 'rich') out.push(fence.lang === '' ? '┃' : `┃ 代码（${fence.lang}）`)
      } else {
        fence = null
        if (mode === 'rich') out.push('┃')
      }
      continue
    }
    if (fence !== null) {
      // 代码块内不做任何行内转换，只加边框，避免把代码里的 `-` `*` 当成列表
      out.push(mode === 'rich' ? (rawLine.trim() === '' ? '┃' : `┃ ${rawLine}`) : rawLine)
      continue
    }

    if (rawLine.trim() === '') {
      out.push('')
      continue
    }

    const heading = HEADING.exec(rawLine)
    if (heading !== null) {
      out.push(mode === 'rich' ? `**${inline(heading[2].trim(), mode)}**` : inline(heading[2].trim(), mode))
      continue
    }

    if (HR.test(rawLine)) {
      out.push('────────')
      continue
    }

    if (TABLE_SEP.test(rawLine) && rawLine.includes('-')) {
      continue // 表格分隔行（|---|:--:|）丢弃
    }
    const tableRow = TABLE_ROW.exec(rawLine)
    if (tableRow !== null) {
      const cells = `|${tableRow[1]}|`
        .split('|')
        .slice(1, -1)
        .map((cell) => inline(cell.trim(), mode))
        .filter((cell) => cell !== '')
      if (cells.length > 0) out.push(cells.join(' ｜ '))
      continue
    }

    const bullet = BULLET.exec(rawLine)
    if (bullet !== null) {
      out.push(`${bullet[1]}• ${inline(bullet[2], mode)}`)
      continue
    }

    const ordered = ORDERED.exec(rawLine)
    if (ordered !== null) {
      out.push(`${ordered[1]}${ordered[2]}. ${inline(ordered[3], mode)}`)
      continue
    }

    const quote = QUOTE.exec(rawLine)
    if (quote !== null) {
      out.push(mode === 'rich' ? `│ ${inline(quote[1], mode)}` : inline(quote[1], mode))
      continue
    }

    out.push(inline(rawLine, mode))
  }

  // 压掉多余空行、去掉行尾空白、去掉首尾空行
  const compact = []
  for (const line of out) {
    const trimmed = line.replace(/[ \t]+$/g, '')
    if (trimmed === '' && (compact.length === 0 || compact[compact.length - 1] === '')) continue
    compact.push(trimmed)
  }
  while (compact.length > 0 && compact[compact.length - 1] === '') compact.pop()
  return compact.join('\n')
}