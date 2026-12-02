# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [0.30.2] — 未发布

> 飞书里看到的终于不是 Markdown 源码了。

### 修复

- **最终回答在卡片里显示成 Markdown 源码**（`##`、```、`| a | b |`、反引号原样出现）。
  根因是飞书卡片 1.0 的 `lark_md` **只渲染行内样式**（粗体/斜体/删除线/链接/@/换行），
  标题、代码块、表格、列表符号、图片、引用一律当字面量。而 agent 的回答天然是 Markdown。
- 新增 `lib/lark-md.js`：`toLarkMd()` / `toPlainText()`，在 `payload()` 里只对**最终回答**过一遍，
  卡片与纯文本两条路都修好：
  - `# 标题` → `**标题**`
  - `- 项` / `* 项` / `+ 项` → `• 项`（有序列表保留数字）
  - ``` 代码块 ``` → 每行前缀 `┃`，围栏消失；块内不做行内转换（代码里的 `#` 不会被当标题）
  - `| a | b |` → `a ｜ b`，表格分隔行丢弃
  - 行内代码去反引号；`[文字](url)` → `文字（url）`；`![alt](url)` → `alt`；HTML 标签去掉
  - 已经是 `**粗体**` 的不二次包裹，`__x__` 归一到 `**x**`，`~~删除~~` 保留
- 纯文本模式（`format: text`）走 `toPlainText()`，把标记全部去掉，而不是留 `**`。

### 测试

- 新增 `test/lark-md.test.mjs`（11 个用例：标题/列表/代码块/表格/行内/保真/引用/空行/纯文本/原样/空输入）。
- 全量 383 → 394，全绿。

## [0.30.1] — 未发布

> 装完插件之后那一步：**页面自己说清还差什么。**

### 新增

- **配置页「下一步」引导条**：顶部按状态显示一句话，配好即自动消失。
  - 还没启用任何渠道 → 「还差一步就能收到通知：把飞书群机器人的 Webhook 粘到「推送渠道 → 飞书」→ 发送测试消息 → 保存」，
    并注明"只想要通知到这里就结束；想在飞书里点允许/拒绝才需要建企业自建应用"。
  - 开关开了但没填地址 → 点名哪些渠道会在发送时被跳过。
- 之前页面顶部只有一行「未启用任何渠道」的小字，装完插件的人不知道下一步点哪儿。

## [0.30.0] — 未发布

> 只加一个诊断信号，不动通知路径：**插件还能不能收到宿主事件，页面上一眼可见。**

### 新增

- **出站活性（`health.outbound`）**：收到任意 `session/event` 就记 `lastEventAt`，
  配置页「链路状态」多一行 `📡 上次收到会话事件：x 分钟前`。
  - 探活只能证明「连得上飞书」，证明不了「宿主还在给事件」。DSH 升级后如果事件订阅变了，
    插件会安静地再也不发通知，而探活依然 🟢 —— 用户只会以为「最近真的没活儿」。
  - 判定边界（都有单测）：没事件且无会话在跑 → `idle`（不吓人）；**有会话在跑但一次事件都没收到**
    → `warn`；有会话在跑且超过 10 分钟没事件 → `warn`；长时间没事件但没有会话在跑 → 仍是 `ok`。
  - 记的是**任意**会话事件而不只是 `turn/end`：长任务跑 30 分钟不该被误判成"收不到事件"。
- `/api/state` 的 `health` 增加 `lastEventAt` 与 `outbound: { lastEventAt, runningSessions, summary }`。

### 测试

- 新增 5 个边界用例（`test/health.test.mjs`），覆盖 idle / warn / ok 四种组合。

### 文档

- **README 第一屏改成分叉**：先让读者选「A. 只要通知（2 步，3 分钟）」还是
  「B. 通知 + 在飞书里点按钮（5 步）」，并写死一句「群自定义机器人是单向的，点按钮必须走 B」。
  之前两种用法的门槛被顺着讲下来，大部分人会在"建自建应用"那步放弃。
- `docs/quickstart.md` 顶部加「先确认你要走哪条路」对照：A 只做 0–2 步 + 第 6 步填 Webhook，
  **跳过 3/4/5**（建应用、`.env`、SDK）。
- 配置页「飞书」渠道说明改为先给 2 步的单向路径，再给自建应用（`docs/config-reference.md` 已重新生成）。

## [0.29.1] — 2026-11-28

> 只改「怎么装」和元数据，不动插件行为。

### 新增

- **插件索引（「发现」页可装）**：`market/index.json`（DSH 索引 format 1）+ `market/icons/feishu.svg`。
  DSH 不内置索引源，用户加一条
  `https://cdn.jsdelivr.net/npm/dsh-feishu-lark-notify@latest/market/index.json` 就能在**发现**页点装，
  不用敲 `dsh plugin add`。
  - `scripts/gen-market.mjs`：从 `market/sources.json` + npm registry 生成，只列**未弃用**且声明了
    `dsh.bundle` 的版本（`0.0.0-stage` 没有 bundle、`0.28.1` 已弃用，都不列）。
  - `scripts/validate-market.mjs`：结构检查 + 调用 DSH 自带的 `@deepseek-ai/dsh-plugin-market-index`
    跑 `parseMarketIndex`，与「发现」页同一份规则；CI 里没有 DSH 时自动跳过语义层。
  - npm scripts：`market:gen` / `market:check`。
- **`engines.dsh`**：声明 `>=0.2.0-rc.2`。以前只有 `engines.node`，且没有 peer 依赖，等于任何 DSH 版本都放行；
  现在装到不兼容的宿主上会在安装阶段被明确拒绝。

### 文档

- 新增 [从「发现」页安装](docs/install-from-discover.md)，README 中英双版各加一节。
- `homepage` 指向 quickstart（npm 页面的 Homepage 直接落到安装步骤）。

## [0.29.0] — 2026-11-25

> 从这一版开始，飞书里几乎不用回电脑：卡片上能点按钮、能新建会话（自定标题与分组）、
> 能改名 / 分组 / 归档 / 恢复。文本命令保持向后兼容，老用法照旧。

### 新增功能

- **通知卡片底部按钮**：`重试` / `继续` / `历史对话` / `新开会话` / `归档`（每行最多 3 个，自动换行）。
  - `重试` 重放该会话上一条指令；`继续` 发一句「继续」；`归档` 把会话收进归档（可恢复，回执给出恢复用的 id）。
  - `历史对话` 另发一张选择卡，列出真实存在的会话；点哪个就切到哪个，蓝框跟着挪。
  - 同一条通知的同一个按钮只认一次（防止「重试」点两次真跑两次）。
  - 配置页新增开关「卡片底部带按钮」，关掉就是纯通知卡片。
- **新开会话改成表单卡**：可自定义**标题**、下拉**选分组**、还能**顺手新建分组**
  （只填名字就建在当前项目的同级目录，也接受绝对路径）。
- **会话管理命令**：`改名 新标题`、`分组 日常`、`归档`、`恢复 91f7`。
- **`帮助` 改成完整指令清单**（发指令 / 新建 / 会话管理 / 审批提问 / 卡片按钮）。

### 修复

- 重启后第一次发指令报「没有可用的根会话」→ 改为自动接手最近的会话，回执带上它的标题。
- 配置页「推送内容」细项保存后不生效（`content` / `actionGraceMs` 没有写回 YAML）。
- 卡片按钮在发送前被 `summarize()` 丢掉（`actions` 没带下去），飞书里看不到按钮。
- 「新开会话」在没有运行中会话时报 `no-model-anchor`（改为可从会话索引借模型与目录）。
- 分组选择卡的按钮漏了 `sessionId`，点下去同样落 `no-model-anchor`。
- 新建会话只设了 `cwd`、没挂工作区 → 侧栏显示在「未分组」（改为调 `attachSession`）。
- 新建后没有切换当前目标，第一句话跑进了旧会话；现在第一句话还会成为会话标题
  （不再被 DSH 的起名模型起成英文）。
- 选「新建分组」时强制绝对路径（填名字就报错）→ 改成填名字即可；目录不存在会先建出来。
- 超长回答会被飞书整条拒收 → 发送前按 24KB 硬上限截断，并标注「内容过长，已截断」。
- 配置页补 Host 头校验（挡 DNS rebinding）；`/api/state` 暴露 `cardButtons` 以免页面回显回弹。
- 「历史对话」会列出孤儿会话 / 空会话 → 只列工作区登记过且有内容的会话，
  没有标题的显示成「未命名 · xxxx」。

### 测试

- 329 → 378 个用例（`npm test` 全绿）。

## [0.20.1] — 2026-11-08

不想记标题时的退路：`@最近`。

### 变更

- **`@最近` 别名**：`@最近 内容`（也认 `@上一个` / `@上次` / `@刚才` / `@last` / `@recent`）指向
  **上次真的投递过指令的会话**；还没有历史时退回最近活跃的会话。
  如果真有一个会话就叫「最近」，标题优先，别名不会抢。

## [0.20.0] — 2026-11-08

文件回传：生成的 docx / 截图可以推到你飞书了；外加一键打包。

### Added

- **`scripts/send-file.mjs`（`npm run send-file`）**：把本地文件发到飞书。
  - `.png/.jpg/.jpeg/.webp/.gif/.bmp/.ico` 走图片消息（预览），其余走文件消息；
  - 先发说明文字再发文件；30 MB 上限；
  - 目标会话优先级 `--to` > `--to-last` > `env`；
  - `--dry` 只检查不发送。
- `lib/upload.js`：`uploadForFeishu()` / `sendFileToFeishu()`，复用同一个 `im:resource` 权限。
- **`npm run dist`**：一条命令出 `tgz` + 源码 `zip` + `SHA256SUMS.txt`，
  并提示是否还有未提交改动（`scripts/dist.mjs`）。

### Tests

- 273 tests (was 267)：扩展名分流、图片/文件上传、上传失败提示权限、
  空文件/超限/缺参数、文字+文件的发送顺序。

## [0.19.0] — 2026-11-08

多选题不用再记编号：飞书原生多选下拉 + 提交按钮。

### Changed

- 多选题（以及选项 > 5 的单选）卡片从「编号清单」改成 **`multi_select_static` + 提交按钮**，
  选完点「提交」即可，不用回复 `1 3`。
- 编号清单和文字回复**仍然保留**，作为退路（卡片底部提示同时说明两种方式）。
- 自检接口支持 `?multi=1` 发多选测试卡；配置页多了「发一张多选测试卡」按钮。

### Notes

- 飞书表单提交的选中项可能在 `action.form_value.choice`（或旧版字段），两种都认；
  提交时会把这部分原始载荷记进日志，便于现场排错。
- 空提交不会消费掉问题：回「先选一个再提交」，问题仍在等你。

### Tests

- 267 tests (was 262)：多选卡片结构、选项 > 5 也走表单、表单提交返回多项、
  空提交不消费、自检多选往返。

## [0.18.0] — 2026-11-07

可靠性三件套：链路看得见、发送会重试、失败摆在页面上。

### Added

- **链路健康**：`/api/state` 增加 `health`，页面在「接收指令」下显示一行状态：
  - 🟢 最近收到消息：3 分钟前（长连接真的在收事件）
  - 🟡 长连接已发起，但还没收到过消息
  - ⚪ 接收已关闭 / 长连接未启动（提示可能是 SDK 没装）
  - ⚠️ 最近一次失败（时间 + 来源 + 原文）
  以往只有「已发起连接」一条日志，断了、没连上都看不出来。
- **发送重试**：`fetchWithRetry` 对网络类错误重试一次（300ms），
  业务错误（权限、参数）不重放。接在 `deliver` / `sendRaw` 上。
- **失败归集**：通知发送、附件下载/保存、会话唤醒、长连接启动的失败都会记进
  `health.lastFailure`，页面直接显示，不用翻日志。

### Tests

- 262 tests (was 256)：初始健康状态、收到消息后记录时间、失败上报、
  网络错误重试成功、业务错误不重试、`sendRaw` 抖动后仍发出。

## [0.17.0] — 2026-11-07

按标题投递：`@前端日报 帮我看下`，不用先发「列表」要编号。

### Added

- **`@标题` 路由**：飞书里写 `@会话标题 内容` 直接交给那个会话。
  - 标题里可以有空格（按已知标题做**最长前缀匹配**，「前端日报」不会被「日报」抢走）；
  - 匹配顺序 精确 → 开头 → 包含；
  - 匹配到多个 → 列出候选让你写完整，**不替你猜**；
  - 没匹配到 → 提示发「列表」；
  - 只 `@` 了标题没写内容 → 提示补内容；
  - 目标休眠时同样走唤醒（带模型）。
- 「帮助」里加上了 `@标题` 的用法。

### Docs

- 补上之前漏写的两块：**「帮助」命令**、**日志 5 MB 滚动**（此前文档 0 命中）。
- 多任务路由一节改成「@标题 / 列表编号 / 帮助」三段，顺序与提示一致。

### Tests

- 256 tests (was 251)：最长前缀匹配、标题里带空格、未知标题、空内容、
  精确/前缀/包含的匹配顺序、接线（投递到正确会话、不投递到别人）。

## [0.16.1] — 2026-11-07

图片存成 `.png`，实际却是 JPEG —— 扩展名和真实格式对不上，读图工具直接拒读。

### Fixed

- 飞书会把图片**重新编码成 JPEG** 再返回，之前没有原名时兜底写死 `.png`，
  于是日志和提示里给出的路径是 `xxx.png` 而内容是 JPEG。
- 现在按响应的 `Content-Type` 决定扩展名（jpeg/png/webp/gif/bmp/pdf/zip/txt/csv/json，
  其余按 `bin`），有原名且带扩展名时仍保留原名。

### Tests

- 251 tests (was 249)：JPEG 存成 `.jpg`、PNG 仍是 `.png`。

## [0.16.0] — 2026-11-07

飞书里发图片 / 文件，也能交给会话了。

### Added

- **附件接收**：图片、文件（以及语音/视频消息）会下载到
  `~/.dsh/dsh-feishu-notify.inbox/`，然后把**本地路径**作为一条消息交给会话，
  例如「用户从飞书发来一张图片（86 KB），已保存到：…」。
- 文件名带时间戳 + 原名（危险字符替换），没有原名时用扩展名兜底；上限 50 MB。
- 富文本（`post`）消息会把文字段拼成普通指令，不再被当成空消息丢弃。
- 下载失败会把飞书的 `code` / `msg` 原样带回：缺 `im:resource` 权限时明确提示
  「应用缺少「获取消息中的资源」权限」，不会静默失败。

### Notes

- 附件**不受「必须带前缀」限制**（图片没地方写前缀），但仍受白名单约束。
- 落盘目录在 `~/.dsh` 下，不会往你的项目里丢文件。

### Tests

- 249 tests (was 243)：图片/文件/富文本解析、下载落盘与路径透传、
  文件名保留、下载失败（缺权限）。

## [0.15.0] — 2026-11-07

两件事：飞书里能问「帮助」，日志不再无限长大。

### Added

- **「帮助」命令**：飞书里发 `帮助`（也认 `help` / `?` / `？` / `用法` / `说明`）
  就回一份照着能用的说明——发指令、列表编号、审批按钮、问答单选多选、限流提示。
  不用再靠记。
- **日志滚动**：`notify.log` 超过 **5 MB** 自动改名为 `notify.log.1`（只保留一份历史），
  新文件从空开始。以前是只增不减，跑久了会一直吃磁盘。

### Changed

- 日志写入改走 `lib/logfile.js` 的 `appendLogLine()`；写失败仍然静默忽略，不影响通知。

### Tests

- 243 tests (was 236)：帮助解析与文案、帮助路由回执、日志滚动（正常追加 / 超限滚动 /
  只留一份 / 空路径与不可写目录）。

## [0.14.4] — 2026-11-06

唤醒休眠会话后一跑就报 `prompt variable "{{model}}" has no value`。

### Fixed

- 根因：`agents.resume({ resumeSessionId })` 没带 `agentOptions`，恢复出来的会话
  **模型选择为空**，prompt 组装时 `{{model}}` 取不到值 → 整轮失败。
- 现在从会话索引读 `modelSelection.lastUsed`（`{ provider, model, reasoningEffort }`）
  并作为 `agentOptions` 传给 `resume`；该会话没记录时，退回用当前运行中会话的模型。
- 连模型都没有的会话会**直接拦下**并说明原因，不再等它在跑完一圈后报错。

### Tests

- 236 tests：模型读取（含前缀归一化、空记录、缺文件）。

## [0.14.3] — 2026-11-06

指定休眠会话时能真的唤醒了。

### Fixed

- 之前用 `agents.resume(id)` / `agents.open(id)` 去唤醒——签名是错的，全部抛错被吞掉，
  于是永远回「唤醒不了」。宿主正确用法是：

  ```js
  const handle = await ctx.agents.resume({ resumeSessionId: id })
  const agent = ctx.agents.get(id)     // 唤醒后再取
  ```

  现在按这个来，并**保留 AgentHandle**（不保留会被宿主回收）。
- 唤醒失败的**具体原因**会直接回到飞书里（例如 `session is already active: …`），
  不再是含糊的「唤醒不了」，方便判断是配置问题还是会话问题。

### Tests

- 235 tests：现有路由用例继续通过（唤醒路径需真机验证）。

## [0.14.2] — 2026-11-06

`列表` 还是只有 1 条；顺带把归档的会话认清并排除。

### Fixed

- **真因**：`rosterSessions()` 用 `processPath()` 当项目目录去过滤会话，
  而它并不是工作目录，于是「本项目」一个都匹配不上、历史部分归零，只剩运行中的那 1 条。
  现在不再按路径猜，改为读 `workspace.json`。
- **归档过滤**：`~/.dsh/storages/workspace.json` 的 `global.archivedSessionIds`
  才是「已归档」的权威清单（id 带不带 `session-` 前缀都有，归一化后比对）。
  `列表` 与配置页下拉都不再显示归档会话（本机 35 → 12）。
- 清单每行带上所属**工作区名**（如「· 灵畿」），多项目一眼能分开。

### Tests

- 235 tests (was 233)：归档清单前缀归一化 + 过滤、工作区分组与按路径/会话反查。

## [0.14.1] — 2026-11-06

`列表` 之前只有 1 条，因为只看了「正在运行」的 agent。

### Fixed

- 清单改成「**运行中的在前** + 本项目最近 12 个会话」，休眠的标「（未运行，会尝试唤醒）」。
  原因：宿主只为正在跑的会话建 agent，界面里开着的其它会话在会话索引里。
- 指定休眠会话时先试着唤醒（`agents.get` → `resume` / `open` / `load` 依次尝试）；
  唤醒不了才回「先在 DSH 里打开它」，不会静默失败。

### Tests

- 233 tests：路由与清单渲染跟随新的状态标注。

## [0.14.0] — 2026-11-06

多任务：在飞书里把一句话交给**指定的那个会话**。

### Added

- 飞书里发 **「列表」**（也认 `ls` / `session` 等）会收到一份编号清单，只列**正在运行**的会话：

  ```
  当前正在运行的会话（回复「编号 + 内容」即可指定）：
  1. dsh接入飞书或邮箱通知（running）
  2. 排查自动压缩失效问题（idle）

  例：`2 帮我看下构建日志`
  ```

- 发 **「2 帮我看下日志」** 或 **「#2 帮我看下日志」** → 只交给第 2 个会话，并回执
  「✅ 已交给「排查自动压缩失效问题」：…」。没写编号的普通消息仍走上面选定的默认会话。
- 编号绑定**发清单那一刻**的顺序，清单 10 分钟内有效；过期或越界会提示「先发『列表』」，
  不会默默投错人。
- 配置页「指令交给哪个会话」旁加了 **刷新会话列表** 按钮，并写清了这套用法。

### Tests

- 233 tests (was 228)：路由解析（编号/井号/中文顿号/越界）、清单渲染、快照过期、
  接线（发清单 → 点数 → 只投给指定会话 → 普通消息不受影响）。

## [0.13.2] — 2026-11-05

「指令交给哪个会话」现在能列出**项目里所有历史对话**，不只是当前在跑的那个。

### Fixed

- 之前只调 `agents.roots()`，那只包含**正在运行**的会话，所以下拉里永远只有一条。
  现在额外读会话索引 `<DSH_HOME>/storages/session_projcache/sessions/session-*.json`，
  标题直接取 `record.rows.title.val`（模型的会话标题），退一步取第一句用户消息。
- 默认按**当前项目目录**过滤（`fs.processPath()` / `cwd`）；一个都筛不出来时退回全量，
  避免下拉空着。最多 50 条，按最近更新排序。
- 正在运行的会话带状态（`running` 等），选项 `title` 里给出完整 id 与目录。

### Tests

- 224 tests (was 221)：索引解析、标题/首句回退、按项目过滤、排序、坏文件跳过、limit。

## [0.13.1] — 2026-11-05

「指令交给哪个会话」的下拉不再回显 `session-xxxx`。

### Changed

- 会话下拉显示**中文标题**，来源按优先级：
  1. 宿主的标题投影（`sessionProjections` 的 `title` 单元，就是 GUI 里那个会话标题）；
  2. 取不到就用「这个会话的第一句用户消息」（比 id 有意义）；
  3. 都没有才显示「未命名会话 #末 4 位」。
  完整 session id 收进选项的 `title` 悬停提示。
- 下面的提示文案同步改成用名字（「当前会自动交给最近一个会话：接入飞书通知」）。

### Tests

- 221 tests (was 220)：标题投影优先、第一句用户消息兜底。

## [0.13.0] — 2026-11-05

三件事：会话显示名字、超时补一条提示、提问改双通道。

### Added

- **会话显示名字**：单聊在飞书接口里没有名字，改为读 `im/v1/chats/:chat_id/members`
  拿成员名（机器人自己不在列表里），页面上直接显示「钟意」而不是 `oc_9232…`；
  拿不到名字才退回显示 id，完整 id 收进鼠标悬停提示。
- **超时补一条提示**：审批/问题过期交还 GUI 时，额外发一条纯文本
  「⏳ 这条已经过期，请到电脑上的 DSH 界面处理」，避免卡片看起来还能点。
- **提问双通道（`interactive.dualQuestions`，默认开）**：电脑上的弹窗照常出现，
  飞书卡片同时发，**谁先答谁生效**：
  - 电脑先答 → 返回电脑答案，飞书那边补一条「💻 已经在电脑上回答了，这张卡片作废」；
  - 飞书先答 → 返回飞书答案，并调 `ctx.userQuestions.answer(agent, callId, …)` 把答案
    同步回宿主，电脑弹窗随之关闭。

### Known limitation

- **审批只能单通道**：宿主没有「按 id 落定审批」的接口（只有 `approval/request` 瀑布），
  所以插件接管后 GUI 不会再弹同一个审批。想要「电脑优先」，把 `interactive.enabled` 关掉，
  飞书只发提醒。

### Tests

- 220 tests (was 218)：双通道两种先后顺序、超时提示、会话名回退。

## [0.12.1] — 2026-11-05

配置页可以**只显示飞书**，其余渠道先藏起来（功能都在，只是不摆出来）。

### Added

- `ui.focusChannels: [feishu]` —— 配置页只渲染列出的渠道；`[]`（默认）恢复显示全部八个。
  只影响页面呈现，不影响代码、配置与发送。
- 环境变量 `DSH_NOTIFY_UI_FOCUS_CHANNELS` 也能设置。
- 页面在只显示部分渠道时，会注明「其余渠道已实现但暂时隐藏，把 `ui.focusChannels` 设为 `[]` 恢复」。

### Changed

- 文档把「当前重点：飞书」写在最前面，其余渠道标注为后续开发。

### Tests

- 217 tests (was 214)：`resolveUi` 归一化、`/api/state` 的渠道过滤、
  `ui` 配置的保存与 env 接管。

## [0.12.0] — 2026-11-05

`ask_user_question` 的多选项也能在飞书里选了。

### Added

- **交互问答**：接管宿主瀑布 `user-questions/request`
  （`(this, request, next) => Promise<AskUserQuestionAnswer>`），把题目和选项发到飞书，
  用户点选中即返回 `{ answers: [{ id, selected }] }`，agent 继续。
  - 单选且选项 ≤ 5 → **一个选项一个按钮**；
  - 多选（`multiSelect`）或选项 > 5 → 卡片列**编号清单**，回复 `1 3` / `1,3` 选多个；
  - 回复的不是编号 → 当作 **`custom`** 自定义回答；
  - 超时（默认 60 秒）/ 发送失败 / 中途被中止 → `next()` 交还 GUI；
  - 一次问多个问题时直接交还 GUI，避免答案错位。
- `lib/questions.js`：回复解析（编号 / 标签 / 多选 / 自定义）、待答登记、卡片与结果卡，纯逻辑。
- `POST /api/question-test` + 配置页「发一张测试问题卡」按钮：发真卡片、等你选、回显结论。
- 配置页会把待答问题（`pendingQuestions`）一并显示。

### Fixed

- 瀑布参数识别失败时不再拿空对象硬跑（原来会白等满一次 60 秒超时），直接 `next()`。

### Notes

- 多选在卡片按钮上做不到（按钮天然单选），所以走文字；这不是妥协，是飞书卡片的限制。
- 按钮回调同样需要飞书后台订阅 `card.action.trigger`；没订阅时用文字回复。

### Tests

- 214 tests (was 201)：回复解析的多形态、待答登记与超时、卡片分档（按钮 / 编号清单）、
  瀑布接线（文字 / 按钮 / 自定义 / 多问题回落）、自检接口往返。

## [0.11.3] — 2026-11-05

实测按钮链路时发现一次审批会收到**两条消息**，修掉。

### Fixed

- 交互审批接管后，不再额外发那张纯提醒卡（`🔐 等待你确认`）。原来 `approval/asked`
  的提醒卡和新的按钮卡片会同时发出，用户会以为是重复推送。
  关闭交互审批时行为不变，纯提醒照旧。

### Verified on a real tenant

- 卡片送达 → 点按钮 → 1~4 秒内 `[ws] 卡片动作 -> {"type":"success",…}` → agent 继续
- 文字回复「允许」同样生效（1 秒内）
- 超时 60 秒回落 GUI
- 前提：飞书后台必须额外订阅 `card.action.trigger`，否则点按钮返回 `200671`
  （已写进 `docs/quickstart.md` 第 6 步与 `docs/troubleshooting.md`）

### Tests

- 201 tests (was 199)：交互卡片接管后不发重复提醒卡、关闭时仍发提醒卡。

## [0.11.2] — 2026-11-05

### Added

- 配置页页脚显示自己的**完整地址**（`location.origin + location.pathname`），点一下全选可复制。
  DSH 每次重启端口都会变，省得每次都要去查。

## [0.11.1] — 2026-11-05

修掉一个让「直接批准」完全不生效的 bug，并加了不用等真实审批的自检接口。

### Fixed

- **审批卡片从不出现。** `approval/request` 瀑布的监听器参数形状不是固定的：cordis 的
  `waterfall()` 会把可选 `this` 一起传下来，于是监听器实际收到的是
  `(scopedThis, request, next)`，而 0.11.0 按 `(request, next)` 取值——`next` 拿到的是
  request 对象，一调用就抛错被宿主吞掉，最终由 GUI 接管。症状：飞书只收到旧的
  「提醒」卡片，没有按钮。
  现在按类型识别参数（`agent` + `id`/`toolName`/`callId` 才是 request，函数才是 `next`），
  整段识别过程也包在 try 里，任何异常都回落 `next()`；并新增一行
  `审批：收到 approval/request（参数 …，request=ok）` 便于排查。

### Added

- **`POST /api/approval-test`** + 配置页「发一张测试审批卡」按钮：不依赖 DSH 是否真的在问审批，
  直接发一张真卡片、等你点、把结论（`allowed-once` / `rejected` / `timeout`）回显。
  自检时即使审批策略是 `never` 也能验证「卡片 → 点击 → 结论」整条链路。

### Tests

- 199 tests (was 196)：带 `this` 的参数形状、参数识别抛错时的回落、自检接口的完整往返。

## [0.11.0] — 2026-11-05

在飞书里**直接批准**，不用切回电脑。

### Added

- **交互审批（`interactive`）**：DSH 每次触发工具审批时，插件把它扣下来，发一张带
  「✅ 允许一次 / ❌ 拒绝」按钮的飞书卡片；点一下就返回 `allowed-once` / `rejected`，
  agent 立即继续。点完卡片会就地变成结果卡（谁批的、批了什么）。
  - 文字兜底：也能直接回「允许」/「拒绝」（支持「允许 2」指定第几个待决项）；
  - 超时（默认 60 秒）自动 `next()` 交回 GUI，**绝不会**把 agent 卡住；
  - 卡片发送失败、turn 被中止，同样立刻回落；
  - 卡片回调支持两条路：`cardTransport: ws`（长连接，默认，无需公网）或 `webhook`（复用回调地址）；
  - 只有 `allowFromUsers`（留空则用 `inbound.allowedUserIds`）里的人点按钮才生效，
    其他人会收到「你没有权限操作这条审批」。
- `lib/interactions.js`：待决登记（按 id / 序号）、回复解析、卡片与结果卡拼装，纯逻辑无 I/O。
- `channels/feishu.sendRaw()`：发送任意消息体（审批卡片不再经过 `summarize()`）。
- 配置页新增「在飞书里直接批准」卡片：开关、等待秒数、允许名单、回调通道，并显示当前待决数量。

### Security

- 默认**关闭**。打开等于把「在这台机器上执行命令」的权限交给飞书侧，所以只允许白名单里的人操作，
  卡片上会写明要执行的工具名与原因。

### Tests

- 196 tests (was 185)：回复解析、权限判定、待决登记与超时、卡片结构、
  宿主瀑布 → 发卡 → 文字/按钮 → outcome 的端到端接线、发送失败回落、
  以及用假 SDK 验证长连接注册了 `card.action.trigger`。

## [0.10.4] — 2026-11-05

打包出来能给别人用了——实测 `dsh plugin add <tgz>` 时踩到一个坑并修掉。

### Fixed

- **`optionalDependencies` 会让 `dsh plugin add` 报失败（其实装成功了）。**
  实测：带 `@larksuiteoapi/node-sdk` 可选依赖时，pnpm 装完包后因 build-scripts
  审批返回非 0，`dsh plugin` 于是报 `plugin command failed`，但 `node_modules` 里
  文件是全的——用户会以为没装上。去掉可选依赖后同一命令 `688ms` 干净成功。
  长连接需要 SDK 时改为显式安装（`loadSdk()` 会给出可照抄的命令）。

### Added

- 发布产物：`dist/*.tgz`（npm 包，105 KB）、`dist/*-source.zip`（源码快照）、
  `dist/SHA256SUMS.txt`。`dist/` 已加入 `.gitignore`。

### Notes

- `dsh plugin add` 只负责把包装进 profile 的 `node_modules`，**不会**自动写
  `cordis.patch.yml`；挂载仍需 GUI 插件页或手工 insert 一条（`dsh.bundle.patch`
  由插件管理器消费）。

## [0.10.3] — 2026-11-05

文档补齐，并且**用测试锁住不让它过期**。

### Added

- **`docs/config-reference.md`** —— 全部渠道字段、全局字段、`inbound` 字段、`turn/end` 事件枚举、
  全部 `DSH_NOTIFY_*` 变量、HTTP 端点表。由 `scripts/gen-docs.mjs` 从 `lib/config.js`
  与 `lib/env.js` **生成**，字段或变量一改就要重新生成。
- **`test/docs.test.mjs`** —— 断言文档与代码逐字一致、每个字段都有中文说明、
  `.env.example` 覆盖全部环境变量、文档里的相对链接都是活链。文档过期 = 测试失败。
- **`docs/README.md`** —— 文档索引，按「我想干什么」分流。
- **`CONTRIBUTING.md`** —— 目录结构、加渠道六步、测试约定、改 UI 的坑（内联脚本不能写 `${}`）。
- **`SECURITY.md`** —— 攻击面与默认全关的安全模型、必须做到的五件事、报告方式。
- `npm run docs` —— 重新生成配置参考。

### Changed

- 两个 README 顶部改为徽章 + 文档导航；安装章节补 `git clone` 与 Gitee 仓库地址。
- `.env.example` 补全此前缺失的 8 个变量（7 个渠道 `_ENABLED` 与 `INBOUND_REQUIRE_PREFIX`），
  现在与 `ENV_BINDINGS` 完全一致。
- `docs/troubleshooting.md` 修正过期的「`maxChars` 最小 40」；`docs/channels.md` 补
  `includeDetails` 与「只发私聊」的做法。
- `package.json` 的 `files` 增加 `CONTRIBUTING.md`、`SECURITY.md`、`scripts/gen-docs.mjs`。
- 文档与测试里的示例路径从作者本机的真实目录换成中性的 `D:\projects\日常`；
  `CONTRIBUTING.md` 增加「发布前自检」三条命令（扫真实 id、扫本机路径、扫被跟踪的 `.env`/日志）。

### Tests

- 175 tests (was 171)。

## [0.10.2] — 2026-11-05

Onboarding for anyone who just clones the repository.

### Added

- **`docs/quickstart.md`** — 从零配置：环境 → 挂 profile → 飞书后台建应用与权限 →
  写 `.env` → 页面点选 → 验证 → 错误对照表 → 不该提交什么。两个 README 顶部都已链接。
- `@larksuiteoapi/node-sdk` is now an **optional dependency**, so `npm i` in the plugin
  directory makes long-connection mode work; npm failure does not break push-only use.

### Fixed

- `loadSdk()` used to look only at `tools/sdk/` — which is gitignored, so a fresh clone hit
  `找不到飞书 SDK` even after `npm i`. It now tries the explicit entry, `tools/sdk`, the
  plugin's own `node_modules`, and finally plain package-name resolution; the error message
  lists every path it tried plus the two install commands.
- `package.json` description had a mojibake em dash left over from a PowerShell rewrite.

### Tests

- 171 tests (was 168): SDK candidate ordering/dedup, first-existing-path resolution, and the
  install-hint error message.

## [0.10.1] — 2026-11-05

The inbound rate limit is configurable, including "no limit".

### Changed

- `inbound.maxPerMinute: 0` now means **unlimited** (it used to be clamped to 1).
  The settings page spells it out (`每分钟上限（0 = 不限制）`) and the field accepts
  0–600 instead of 1–120.
- Values above 120 are accepted up to a hard cap of **600** per minute per chat
  (previously silently clamped at 120).
- Empty / `null` values still fall back to the default of 6 — they are not
  mistaken for `Number(null) === 0`, which would have meant "unlimited".
- The plugin logs the effective limit at startup: `限流：每个会话每分钟 6 条`
  or `限流：不限制（inbound.maxPerMinute = 0）`.

### Notes

- The limiter is per chat id, 60-second sliding window, and gates **inbound
  commands only** — never outbound notifications.
- Changing the number in the settings page takes effect on save (the plugin is
  re-mounted by HMR), so 0–600 needs no restart.

### Tests

- 168 tests (was 167): unlimited (`0`, negative, `undefined`), the 600 cap, and
  the empty / `null` fallback.

## [0.10.0] — 2026-11-05

The settings page now covers the whole Feishu setup: **which chat** (group or DM),
**how** replies come back, and **how much** of the answer to send.

### Added

- **Chat picker (group / DM).** The Feishu card no longer asks you to paste
  `chat_id`s. A new 「飞书会话」 card lists chats as removable chips and fills a
  dropdown with two groups — 单聊 and 群聊 — plus a manual `chat_id` field for
  anything the API cannot see. Sources:
  - `GET /open-apis/im/v1/chats` for the groups the bot is in;
  - `GET /open-apis/im/v1/chats/:chat_id` to resolve the mode of a chat that is
    configured but never talked to the bot (Feishu never lists a bot's DMs);
  - an on-disk catalogue (`~/.dsh/dsh-feishu-notify.chats.json`) of every chat
    that has messaged the bot, which is the only way a DM ever shows up.
- **`GET /api/chats`** — returns the merged catalogue; `?refresh=1` bypasses the
  60-second cache. Permission failures come back as a readable hint
  (`im:chat:readonly`) instead of a bare `code=99991672`.
- **`POST /api/chat-test`** — send a card to one specific chat without saving
  the configuration first ("给选中的发测试").
- **Receive mode is a three-way choice**: 只发通知 / 长连接 / 公网 URL 回调.
  The old checkbox + dropdown pair is gone; the long-connection option explains
  why it needs no public address, and the callback option names the exact URL.
- **Content detail switch (`includeDetails`).** Off = drop duration, tool count,
  clock time and the `session · cwd` footer, keeping only project, prompt,
  result and the answer. The answer-length field is now a picker
  (完整展开 / 4000 / 1500 / 600 / 200 字) and defaults to 完整展开.
- `DSH_NOTIFY_INCLUDE_DETAILS` in the `.env` layer.

### Fixed

- **Saving from the page no longer erases settings.** `rawFrom()` used to write
  back only the fields the form knew about, so every save dropped `inbound`,
  `logFile` and `uiPrefix` from the YAML. All of them (plus `includeDetails`)
  are now preserved.
- Missing `feishu-notify` / `subagent-model-selection-settings` entries in a
  profile patch could silently disable the plugin; both are restored and the
  YAML is validated with a parser.

### Tests

- 165 tests (was 148): chat-kind detection, catalogue dedupe/merge, paging and
  permission errors for `im/v1/chats`, single-chat lookup, the chat picker and
  `chat-test` routes, and the trimmed-content summary.

## [0.9.0] — 2026-11-05

- `inbound.requirePrefix: false` — direct mode: anything the whitelisted chat
  says becomes the command (no `#dsh` needed).
- `maxChars` defaults to `0` (no truncation, hard cap raised to 20 000 chars),
  so long answers arrive complete.
- The acknowledgement message echoes the full command (up to 600 chars).

## [0.8.0] — 2026-11-05

- Inbound is configurable from the page (enable, dry-run, prefix, target
  session, rate limit, whitelists) instead of hand-edited YAML.
- Feishu card restyled: one line for `⏱ duration · tools`, a divider before the
  answer, footer with time / session / cwd.

## [0.7.0] — 2026-11-05

- One identity for both directions: with `useAppBot: true` the application bot
  sends through `im/v1/messages`, so notifications and `@`-mentions no longer
  look like two different bots.
- Injected user messages are built locally (`crypto.randomUUID()`), removing the
  `@deepseek-ai/dsh-llm` import that failed for `file://` installs.

## [0.6.0] — 2026-11-05

- Receive `@bot` events over a **long connection** (`WSClient`), no public URL,
  no tunnel.

## [0.5.3] — 2026-11-04

Fix for the real console failure: `返回数据不是合法的JSON格式`.

### Fixed

- **Signature enforcement was too eager.** With an Encrypt Key configured locally
  but encryption not yet active on Feishu's side, the challenge arrives *unencrypted
  and unsigned*; the handler rejected it with a plain-text `invalid signature`, and
  Feishu only reports “response is not valid JSON”. Signature checking now applies
  when the body is encrypted **or** when a signature header is present; an unsigned
  plain request is accepted (still gated by the verification token and whitelist) and
  logged as `本次请求未加密也未签名`.
- Every callback response — 400/401/404/405 and the catch-all — is now JSON, because
  Feishu treats a non-JSON body as a generic failure and hides the real reason.

### Tests

- 144 tests (was 141): unsigned plain challenge accepted, encrypted-without-signature
  rejected as JSON, and error responses asserted to be `application/json`.

## [0.5.2] — 2026-11-04

Feishu's real console payloads, handled more forgivingly.

### Changed

- The verification token is now checked **before** answering a `challenge`, so a
  wrong `Verification Token` is caught during URL configuration instead of silently
  accepting the subscription (`parseCallbackPayload` now carries `token` on
  challenges too).
- Signature checking accepts two candidate formulas — `sha256(timestamp+nonce+key+body)`
  and `sha256(timestamp+nonce+body)` — so a mismatch in how the key is folded in does
  not lock us out of the endpoint.
- Signature failures now log the first 8 hex chars of both values plus the
  timestamp, and decrypt/JSON failures log a hint pointing at the Encrypt Key.

### Tests

- 141 tests (was 138): token enforced on challenges, and the key-less signature
  variant accepted.

## [0.5.1] — 2026-11-04

Tunnel hardening and the tooling to stand one up without exposing the settings page.

### Added

- `scripts/public-gateway.mjs`: a tiny loopback reverse proxy that forwards **only**
  `/plugins/feishu-notify/callback` to DSH and answers 404 for everything else, so a
  public tunnel cannot reach the settings page.
- `scripts/install-cloudflared.mjs`: downloads the single-file binary via `fetch`
  (this machine's PowerShell HTTPS is broken, and github.com itself times out here).
- `scripts/probe-gateway.mjs`: verifies both halves — callback reachable, settings
  page blocked — through a local or public base URL.

### Fixed

- The settings page now rejects any request carrying `x-forwarded-for`,
  `cf-connecting-ip` or `x-real-ip`. A tunnel makes the peer address look like
  127.0.0.1, so the loopback check alone no longer proved "local".
- 138 tests (was 137).

## [0.5.0] — 2026-11-04

Optional inbound: drive DSH by `@`-mentioning the bot in Feishu. **Off by default.**

### Added

- `lib/inbound.js`: Feishu event-subscription protocol — `challenge` URL verification,
  `sha256(timestamp + nonce + encryptKey + body)` signature check, AES-256-CBC
  decryption of `{"encrypt":…}` bodies, `im.message.receive_v1` parsing (with
  `@_user_N` placeholder stripping), command-prefix extraction, chat/user
  whitelisting and a per-chat sliding-window rate limiter. Node built-ins only.
- `POST /plugins/feishu-notify/callback`: the public endpoint a tunnel forwards to.
  Returns 404 unless inbound is enabled; 401 on a bad signature or verification
  token; accepts only whitelisted chats/users; ignores messages without the prefix.
- Prompt injection into a live session via `createUserMessage()` + `agent.followup()`
  (lazy `@deepseek-ai/dsh-llm` import), targeting `inbound.sessionId` or the most
  recent root agent.
- Optional acknowledgement through the configured Feishu webhook.
- `inbound.*` config with safe defaults: `enabled: false`, `dryRun: true`, empty
  whitelists (deny all), prefix `#dsh`, 6 messages/minute.
- Env bindings for the app credentials and every inbound switch, plus
  [docs/inbound.md](docs/inbound.md) describing the threat model and setup.

### Tests

- 137 tests (was 116): signature/decrypt round-trip, payload parsing, whitelist,
  rate limiter, and route-level behaviour (404 when disabled, challenge, dry-run,
  rejected chat/user, 401 on bad signature, encrypted event acceptance).

## [0.4.1] — 2026-11-04

### Fixed

- `compatSnapshot is not defined` in the boot log: moving the settings page into
  `mountSettingsPage()` in 0.3.3 also moved that helper out of reach, so the
  startup self-check line was lost (live log evidence). The helper now lives at
  `apply` scope again, shared by the boot log and `/api/state`.
- 0.4.0's test run had been polluted by the developer's real
  `~/.dsh/dsh-feishu-notify.env`; tests now isolate `DSH_HOME` and clear
  `DSH_NOTIFY_*` on load (this is what turned 21 cases red).

## [0.4.0] — 2026-11-04

Secrets move out of the profile patch into `.env`.

### Added

- `lib/env.js`: reads `DSH_NOTIFY_*` variables from `process.env` and from `.env`
  files (`DSH_NOTIFY_ENV_FILE`, `~/.dsh/dsh-feishu-notify.env`, `~/.dsh/.env`,
  `<cwd>/.env`), with a documented precedence chain. It never mutates
  `process.env`.
- Environment values override `cordis.patch.yml`; the settings page locks those
  fields, shows a `.env` badge, and the save path strips them so **secrets are
  never written back to YAML**.
- Providing an address via env (`..._WEBHOOKS` / `..._BOT_TOKEN` / `..._HOST`)
  enables that channel automatically; `..._ENABLED=false` opts out.
- `GET /api/env-template` returns a generated template (kept in sync with the
  binding table), and the settings page has a “环境变量（.env）” card listing the
  files it looked at and the active variable *names* only.
- `scripts/migrate-to-env.mjs`: moves the current webhook/secret into
  `~/.dsh/dsh-feishu-notify.env`, blanks them in the patch, dry-run by default.
- `.env.example`, `.gitignore` now ignores `.env` but keeps `.env.example`.

### Tests

- 116 tests (was 100): env parser, precedence, coercion, auto-enable, template
  completeness, settings-page script syntax, and “save strips env-owned fields”.

## [0.3.3] — 2026-11-04

### Fixed

- **The settings page could 404 after a restart.** `webServer` is not guaranteed to
  be registered before this plugin mounts; the one-shot `ctx.get('webServer')` guard
  then bailed out permanently (observed live: `services.webServer: false`,
  `webServer 不可用：仅提供通知功能，没有配置页`, `GET /plugins/feishu-notify → 404`).
  The page now mounts through `ctx.inject(['webServer'], …)`, so it appears whenever
  the service shows up; a host without `inject` still falls back to the old check.
- New regression test for the deferred mount path.

## [0.3.2] — 2026-11-04

No more false “needs you” alarms.

### Fixed

- Approval pings are now scheduled behind a grace window (`actionGraceMs`, default
  1200 ms) and **cancelled** when `approval/decided` for the same id arrives first.
  Approvals that the GUI (or policy) resolves instantly no longer produce a
  “🔐 等待你确认” card after the fact.
- Question pings get the same treatment: `ask_user_question` notification is
  cancelled if the tool's result (`tool/result` with that `callId`) lands inside
  the grace window, i.e. you already answered.
- `scripts/e2e-live.mjs` no longer synthesises an `approval/asked` event. A test
  script that fabricates “waiting for you” messages is exactly the kind of noise
  this plugin should not produce; it now only sends a real turn-completion card.

### Added

- `actionGraceMs` config (0–10000 ms, `0` = send immediately) documented in both
  READMEs, plus a troubleshooting entry for “got a needs-you card but nothing is
  pending”.
- 5 more tests (100 total): fast-decided approval, slow approval still notifies,
  late `decided` does not duplicate, fast-answered question is cancelled, and the
  grace-window bounds.

## [0.3.1] — 2026-11-04

Documentation pass: the caveats that were only discussed in chat are now written down.

### Added

- README (zh + en): a full “Notes and limits” section covering scope, per-platform
  gotchas (keyword whitelists, rate limits), privacy/secret handling, and the
  restart/ESM-cache rules for development and upgrades.
- `docs/channels.md`: a “three common traps” section up front — keyword whitelists
  (`19024` / `310000`), rate limits per platform, and what content leaves the machine.
- `docs/troubleshooting.md`: a symptom → cause → fix table for
  “enabled but unconfigured”, keyword mismatch, signature mismatch, HTTP 429,
  timeouts and SMTP auth failures, plus a “what each config field does” list.
- Inline notes: `titlePrefix` is documented in `lib/config.js` and in the shipped
  `cordis.patch.yml` as the keyword-whitelist workaround; `lib/index.js`,
  `channels/feishu.js`, `channels/dingtalk.js` and `channels/wecom.js` state the
  no-retry/no-queue/no-throttle policy and each platform's security modes.

### Removed

- A duplicated “群里收不到消息” section in `docs/troubleshooting.md` (merged into the
  new table).

## [0.3.0] — 2026-11-04

Multi-channel delivery with independent per-channel switches.

### Added

- **8 channels**: Feishu, WeCom (企业微信), DingTalk (钉钉, signed), Slack (blocks),
  Discord (embeds), Telegram (multi chat id), email over SMTP, and a generic
  webhook that posts neutral JSON.
- `channels.<id>.enabled` gives every channel its own switch; enabling one never
  affects the others, and a channel that is enabled but has no target is skipped
  with a log line instead of failing the dispatch.
- Built-in zero-dependency SMTP client (direct TLS, STARTTLS, `AUTH LOGIN`,
  UTF-8 `text/plain`, RFC 2047 subjects).
- The settings page now renders one card per channel from the server-provided
  channel descriptors, with per-channel docs links and a “test this channel”
  selector.
- `POST /api/test` accepts `channel` to test a single channel.

### Changed

- Config shape is now `channels.<id>.*`. Top-level `webhook` / `secret` from
  0.1–0.2 are still read as the Feishu channel, so existing profiles keep working.
- Secrets are still never sent to the browser: channel views expose only
  `xxxSet` booleans.
- Feishu card/text rendering moved into `lib/channels/feishu.js`; `lib/notify.js`
  is now channel-neutral.

### Tests

- 94 tests (was 77), including a fake SMTP server, per-channel payload checks,
  dispatch enable/disable/unconfigured/`only` behaviour, and the fallback YAML
  writer with nested channel config.

## [0.2.0] — 2026-11-04

Notifications for events that need the user, not just finished turns.

### Added

- **`🔐 等待你确认`** on `approval/asked`: tool-approval / sandbox-escalation requests
  now push a card with the tool name and the reason, so you can act without staring
  at the window. Deduplicated per approval id.
- **`❓ 等待你回答`** when the agent calls `ask_user_question`: the card carries the
  question text (first question, or “N 个问题待回答”).
- **`⛔ 目标受阻`** when a goal enters `blocked` (opt-in via `notifyGoalBlocked`),
  with the block reason.
- New config fields `notifyApprovals` / `notifyUserQuestions` / `notifyGoalBlocked`
  plus three toggles in the settings page. Action pings ignore `minDurationMs` and
  the subagent filter — a subagent approval still needs a human.
- 12 more tests (77 total).

## [0.1.1] — 2026-11-04

Hosted-API hardening, so a DSH upgrade degrades loudly instead of silently.

### Added

- **Config-save fallback**: when `configEditor` is missing or its `edit()` signature
  changes, the settings page now writes the override row straight into the profile
  `cordis.patch.yml` (atomic replace, managed block, user comments untouched) instead
  of failing.
- **Compat self-check**: on mount the plugin logs (and serves in `/api/state`) which
  optional services are present, the Node version, the event it listens to, the
  chosen save mode and the patch path — one line is enough to diagnose an upgrade.
- `describe()` now also accepts `reason.type`, so a future payload rename keeps
  notifications flowing instead of failing silently.
- 14 more tests (65 total) covering the fallback writer, save-mode reporting,
  future-shaped `turn/end` payloads and sessions without metadata.

### Fixed

- Test helpers now drop keep-alive sockets before closing the mock webhook, so the
  suite cannot hang on Windows.

## [0.1.0] — 2026-11-04

First public release.

### Added

- Feishu (Lark) group-bot notification on session `turn/end`, with per-outcome
  styling for `completed`, `error`, `blocked`, `aborted`, `max-tokens`,
  `interrupted` and `forked`.
- Interactive card and plain-text message formats: project, task, duration,
  tool-call count, final-answer excerpt, session id and working directory.
- Built-in web settings page (`/plugins/feishu-notify`): webhook editing, event
  selection, live test card, send log, token-protected writes on loopback only.
- Persistence through DSH `configEditor`, so saves land in the profile patch and
  hot-reload without restarting the app.
- HMAC-SHA256 request signing for bots with 签名校验 enabled.
- Root-session filtering (subagent turns are skipped by default),
  `minDurationMs` throttling and per-request timeout.
- Standard DSH bundle packaging (`dsh.bundle.patch`) so the plugin can be
  installed from npm or a `link:`/`file:` path.
- 51 unit and integration tests on `node:test`, including a loopback mock
  webhook; no network or credentials required.