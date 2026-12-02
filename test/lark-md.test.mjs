/**
 * Markdown 降级：飞书卡片 1.0 的 lark_md 只认行内样式，
 * 标题/代码块/表格/列表必须自己转，否则用户看到的是一屏源码。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { toLarkMd, toPlainText } from '../lib/lark-md.js'

test('标题降级为粗体', () => {
  assert.equal(toLarkMd('## 方向一'), '**方向一**')
  assert.equal(toLarkMd('# 小说'), '**小说**')
  assert.equal(toLarkMd('###### 六级标题'), '**六级标题**')
})

test('列表符号换成圆点，有序列表保留数字', () => {
  assert.equal(toLarkMd('- 第一\n* 第二\n+ 第三'), '• 第一\n• 第二\n• 第三')
  assert.equal(toLarkMd('1. 甲\n2) 乙'), '1. 甲\n2. 乙')
})

test('代码块加边框、围栏消失，块内不做行内转换', () => {
  const out = toLarkMd('```python\nx = 1 - 2\n# 注释\n```')
  assert.equal(out.includes('```'), false, '围栏不能留在卡片里')
  assert.match(out, /┃ 代码（python）/)
  assert.match(out, /┃ x = 1 - 2/)
  assert.match(out, /┃ # 注释/, '代码里的 # 不该被当成标题')
})

test('表格转成 ｜ 分隔，分隔行丢弃', () => {
  const out = toLarkMd('| 方向 | 卖点 |\n|---|:--:|\n| 悬疑 | 冷峻 |')
  assert.equal(out, '方向 ｜ 卖点\n悬疑 ｜ 冷峻')
})

test('行内代码 / 链接 / 图片 / HTML 标签', () => {
  assert.equal(toLarkMd('用 `clip()` 截断'), '用 clip() 截断')
  assert.equal(toLarkMd('见 [文档](https://x.dev/a)'), '见 文档（https://x.dev/a）')
  assert.equal(toLarkMd('![封面](https://x.dev/c.png)'), '封面')
  assert.equal(toLarkMd('第一行<br>第二行'), '第一行第二行')
})

test('已经正确的粗体不被破坏，__x__ 归一到 **x**', () => {
  assert.equal(toLarkMd('**重要**：别漏'), '**重要**：别漏')
  assert.equal(toLarkMd('__重要__'), '**重要**')
  assert.equal(toLarkMd('~~删掉~~'), '~~删掉~~', 'lark_md 支持删除线，保留')
})

test('引用与分隔线', () => {
  assert.equal(toLarkMd('> 引用一句'), '│ 引用一句')
  assert.equal(toLarkMd('---'), '────────')
})

test('压缩多余空行、去掉首尾空行', () => {
  assert.equal(toLarkMd('\n\n甲\n\n\n\n乙\n\n'), '甲\n\n乙')
})

test('纯文本模式去掉所有标记', () => {
  const out = toPlainText('## 标题\n- **粗体** 和 *斜体*\n`code`\n[链接](https://x.dev)')
  assert.equal(out, '标题\n• 粗体 和 斜体\ncode\n链接（https://x.dev）')
})

test('没有 Markdown 的普通回答原样保留', () => {
  const plain = '已生成《明日餐单.docx》，共 4 餐 12 道菜。'
  assert.equal(toLarkMd(plain), plain)
  assert.equal(toPlainText(plain), plain)
})

test('空输入与非法输入不炸', () => {
  assert.equal(toLarkMd(''), '')
  assert.equal(toLarkMd(undefined), '')
  assert.equal(toPlainText(null), '')
})