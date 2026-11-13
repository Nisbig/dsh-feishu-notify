/**
 * 多任务路由的解析与清单。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseRoute, parseAtCommand, parseControl, parseCreate, looksLikeCreate, matchByLabel, formatSessionList, formatStatus, formatCreated, formatHelp, resolveRoute, createSessionRoster } from '../lib/session-router.js'

test('解析：列表命令与「编号 + 内容」', () => {
  assert.deepEqual(parseRoute('列表'), { kind: 'list' })
  assert.deepEqual(parseRoute('  LS '), { kind: 'list' })
  assert.deepEqual(parseRoute('会话'), { kind: 'list' })
  assert.deepEqual(parseRoute('2 帮我看下日志'), { kind: 'route', index: 2, text: '帮我看下日志' })
  assert.deepEqual(parseRoute('#3 跑一下测试'), { kind: 'route', index: 3, text: '跑一下测试' })
  assert.deepEqual(parseRoute('1、整理周报'), { kind: 'route', index: 1, text: '整理周报' })
  // 不是路由
  assert.equal(parseRoute('帮我看下日志'), undefined)
  assert.equal(parseRoute('2026 年的计划'), undefined, '没有分隔符的数字不当编号')
  assert.equal(parseRoute('0 不行'), undefined, '编号从 1 开始')
  assert.equal(parseRoute('2 '), undefined, '只有编号没有内容')
  assert.equal(parseRoute(''), undefined)
})

test('清单渲染：编号 + 标题 + 状态，空清单有提示', () => {
  const text = formatSessionList([
    { id: 'session-aaaa1111', label: '接入飞书通知', status: 'running' },
    { id: 'session-bbbb2222', label: '', status: '' },
  ])
  assert.match(text, /1\. 接入飞书通知（running）/)
  assert.match(text, /2\. bb2222/, '没标题时用 id 末 6 位兜底')
  assert.match(text, /编号 \+ 内容/)

  assert.match(formatSessionList([]), /没有正在运行的会话/)
})

test('编号取会话：越界返回 undefined', () => {
  const sessions = [{ id: 'a' }, { id: 'b' }]
  assert.equal(resolveRoute(sessions, 1).id, 'a')
  assert.equal(resolveRoute(sessions, 2).id, 'b')
  assert.equal(resolveRoute(sessions, 3), undefined)
  assert.equal(resolveRoute(sessions, 0), undefined)
})

test('清单快照：10 分钟有效，过期后必须重新发「列表」', () => {
  let clock = 1_000_000
  const roster = createSessionRoster({ ttlMs: 60_000, now: () => clock })
  assert.equal(roster.current(), undefined, '还没发过清单')
  assert.equal(roster.remember([{ id: 'a' }, { id: 'b' }]), 2)
  assert.equal(roster.pick(2).id, 'b')

  clock += 59_000
  assert.equal(roster.pick(1).id, 'a', '还没过期')

  clock += 2_000
  assert.equal(roster.pick(1), undefined, '过期后编号失效')

  roster.remember([{ id: 'c' }])
  assert.equal(roster.pick(1).id, 'c', '重新发清单就换了新顺序')
  roster.clear()
  assert.equal(roster.current(), undefined)
})
test('解析：帮助命令', () => {
  for (const text of ['帮助', 'help', '/help', '?', '？', '用法', '说明']) {
    assert.deepEqual(parseRoute(text), { kind: 'help' }, text)
  }
  assert.deepEqual(parseRoute(' HELP '), { kind: 'help' })
})

test('帮助文案：把四件事都讲清楚', () => {
  const text = formatHelp({ maxPerMinute: 6, prefix: '#dsh' })
  assert.match(text, /列表/)
  assert.match(text, /编号/)
  assert.match(text, /允许/)
  assert.match(text, /自定义回答/)
  assert.match(text, /#dsh 列表/)
  assert.match(text, /每分钟最多 6 条/)

  const bare = formatHelp({})
  assert.doesNotMatch(bare, /限流/, '未配置限流就不提')
  assert.doesNotMatch(bare, /前缀/)
})
test('@ 路由：按标题最长匹配，标题里带空格也认', () => {
  const labels = ['日报', '前端日报', '排查自动压缩失效问题']
  assert.deepEqual(parseAtCommand('@前端日报 帮我看下', labels), { label: '前端日报', text: '帮我看下', matched: true })
  assert.deepEqual(parseAtCommand('@日报 出今天的', labels), { label: '日报', text: '出今天的', matched: true })
  assert.deepEqual(parseAtCommand('@排查自动压缩失效问题 继续', labels).label, '排查自动压缩失效问题')
  assert.equal(parseAtCommand('@日报', labels).text, '')
  // 不认识的标题也算 @ 路由，由调用方回候选
  assert.equal(parseAtCommand('@没这个 干活', labels).matched, false)
  assert.equal(parseAtCommand('@没这个 干活', labels).label, '没这个')
  // 不是 @ 开头
  assert.equal(parseAtCommand('2 干活', labels), undefined)
  assert.equal(parseAtCommand('@ 有空', labels), undefined)
  assert.equal(parseAtCommand('', labels), undefined)
})

test('@ 路由：标题匹配精确 → 前缀 → 包含', () => {
  const sessions = [
    { id: 'a', label: '前端日报' },
    { id: 'b', label: '日报归档' },
    { id: 'c', label: '' },
  ]
  assert.deepEqual(matchByLabel(sessions, '前端日报').map((x) => x.id), ['a'])
  assert.deepEqual(matchByLabel(sessions, '前端').map((x) => x.id), ['a'])
  assert.deepEqual(matchByLabel(sessions, '日报').map((x) => x.id).sort(), ['a', 'b'])
  assert.deepEqual(matchByLabel(sessions, '不存在'), [])
  assert.deepEqual(matchByLabel(sessions, ''), [])
})
test('@最近 / last 被识别成别名，而不是标题', () => {
  for (const word of ['最近', '上一个', '上次', 'last', 'RECENT']) {
    const parsed = parseAtCommand(`@${word} 干活`, ['前端日报'])
    assert.equal(parsed.alias, 'recent', word)
    assert.equal(parsed.text, '干活')
    assert.equal(parsed.matched, true)
  }
  // 真有一个叫「最近」的会话时，标题优先
  const named = parseAtCommand('@最近 干活', ['最近'])
  assert.equal(named.alias, undefined)
  assert.equal(named.label, '最近')
})
test('控制命令解析：停止 / 状态', () => {
  for (const word of ['停止', '停', '中断', 'stop', 'CANCEL', 'abort']) {
    assert.deepEqual(parseControl(word), { kind: 'stop' }, word)
  }
  for (const word of ['状态', '进度', 'status']) {
    assert.deepEqual(parseControl(word), { kind: 'status' }, word)
  }
  assert.equal(parseControl('帮我停止构建'), undefined, '句子里出现不算控制命令')
  assert.equal(parseControl(''), undefined)
})

test('状态文案：列出会话、标出默认与最近、带最近投递时间', () => {
  const text = formatStatus([
    { id: 'a', label: '前端日报', status: 'running', live: true },
    { id: 'b', label: '排查问题', status: '', live: false },
  ], { currentId: 'a', lastRoutedId: 'a', lastRoutedAt: Date.now() - 60_000 })
  assert.match(text, /2 个|1 个在运行/)
  assert.match(text, /1\. 前端日报 — running（默认、最近收到指令）/)
  assert.match(text, /2\. 排查问题 — 未运行/)
  assert.match(text, /最近一次投递：1 分钟前/)
  assert.match(formatStatus([]), /没有可用的会话/)
})
test('新建命令解析：标题 / 指令 / 空', () => {
  assert.deepEqual(parseCreate('新建'), { group: '', title: '', text: '' })
  assert.deepEqual(parseCreate('新建 前端日报'), { group: '', title: '前端日报', text: '' })
  assert.deepEqual(parseCreate('新建 前端日报 帮我看下构建'), { group: '', title: '前端日报', text: '帮我看下构建' })
  assert.deepEqual(parseCreate('new demo run tests'), { group: '', title: 'demo', text: 'run tests' })
  assert.deepEqual(parseCreate('开个 实验 先随便跑跑'), { group: '', title: '实验', text: '先随便跑跑' })
  // 不是新建命令
  assert.equal(parseCreate('帮我新建一个文件'), undefined)
  assert.equal(parseCreate('新建x'), undefined)
  assert.equal(parseCreate(''), undefined)
})

test('新建回执：有标题/无标题、投递与否', () => {
  const withTitle = formatCreated({ title: '前端日报', id: 'session-abcd1234', sent: true })
  assert.match(withTitle, /已创建「前端日报」（#1234）/)
  assert.match(withTitle, /第一条指令已投进去/)
  assert.match(withTitle, /@前端日报 内容/)

  const bare = formatCreated({ id: 'session-abcd1234', sent: false })
  assert.match(bare, /已创建新会话/)
  assert.match(bare, /等你发第一条指令/)
})
test('新建@分组：解析出分组，且不影响原来的写法', () => {
  assert.deepEqual(parseCreate('新建@灵畿 测试 你好'), { group: '灵畿', title: '测试', text: '你好' })
  assert.deepEqual(parseCreate('新建@灵畿 测试'), { group: '灵畿', title: '测试', text: '' })
  assert.deepEqual(parseCreate('新建 @灵畿 测试 你好'), { group: '灵畿', title: '测试', text: '你好' })
  assert.deepEqual(parseCreate('新建＠灵畿 测试'), { group: '灵畿', title: '测试', text: '' })
  assert.deepEqual(parseCreate('新建@灵畿'), { group: '灵畿', title: '', text: '' })
})

test('looksLikeCreate：像新建但写错的能识别出来', () => {
  assert.equal(looksLikeCreate('新建'), true)
  assert.equal(looksLikeCreate('新建@灵畿 测试'), true)
  assert.equal(looksLikeCreate('新建x'), false)
  assert.equal(looksLikeCreate('帮我新建一个文件'), false)
  assert.equal(looksLikeCreate('你好'), false)
})