# dsh-feishu-notify

DSH（DeepSeek Harness）每轮对话结束时，向**飞书群自定义机器人**推送任务完成提示；自带网页配置页，不用手改 YAML。

[English](README.md) · MIT · Node ≥ 20 · 零运行时依赖

```
✅ 任务完成 · 日常
项目：日常
任务：把本周餐单整理成 docx 并发到群里
结果：任务完成
耗时 1m42s · 工具 7 次 · 2026-11-04 17:20:11
────────────
最终回答
已生成《明日餐单.docx》，共 4 餐 12 道菜，文件在工作区根目录。
session session-xxxx · D:\projects\日常
```

## 特性

- **八个渠道，各自独立开关**：飞书、企业微信、钉钉（自动加签）、Slack、Discord、Telegram、邮件（内置 SMTP）、通用 Webhook。开一个不影响另一个，只开开关没填地址只会被跳过。
- **自带配置页** `/plugins/feishu-notify`：每个渠道一张卡片，填地址、一键发测试消息、看发送日志。保存走 DSH 的 `configEditor`，写进 profile patch 并由 HMR 即时生效，**不用重启**。
- **不止“成功”一种结果**：`completed` / `error` / `blocked` / `aborted` / `max-tokens` / `interrupted` / `forked`，各有图标、文案与卡片配色。
- **需要你处理时也会提醒**：工具调用等授权（`🔐 等待你确认`）、Agent 用 `ask_user_question` 提问（`❓ 等待你回答`，卡片里直接带问题正文）、目标受阻（`⛔ 目标受阻`，需手动开启）。这三类不受「最短耗时」限制，也不因子 agent 过滤而漏掉。
- **卡片或纯文本**：项目、任务、耗时、工具调用次数、最终回答摘要、session id。
- **支持加签**：开了「签名校验」的机器人走 HMAC-SHA256 签名。
- **不刷屏**：默认不通知子 agent 的轮次；`minDurationMs` 可丢弃过短的轮次。
- **不炸主流程**：webhook 挂了只写日志，绝不抛回事件循环。

## 安装

### 走插件管理器（推荐）

```powershell
dsh plugin --profile <profile> add dsh-feishu-notify
```

包内自带 `dsh.bundle.patch`，会把自己的条目（`id: feishu-notify`）插进 profile。

### 从源码仓库安装

```powershell
dsh plugin --profile <profile> add link:D:\path\to\dsh-feishu-notify
```

### 手工 patch（不装包管理器）

在 `~/.dsh/profiles/<profile>/cordis.patch.yml` 末尾追加：

```yaml
- insert:
    - id: feishu-notify
      name: 'D:\path\to\dsh-feishu-notify\lib\index.js'
```

`name` 支持绝对路径、file URL 或包名。

## 配置

在运行中的 GUI 里打开：

```
http://127.0.0.1:<dsh 端口>/plugins/feishu-notify
```

页面里每个渠道是一张独立卡片：**勾选开关 → 填地址/凭据 → 点「发送测试消息」→ 保存**。
开关只影响自己那个渠道；只开开关不填地址会被跳过（日志显示 `已启用但未配置`），不会影响别的渠道。

各平台怎么拿地址/凭据，见 [docs/channels.md](docs/channels.md)（飞书 / 企业微信 / 钉钉 / Slack / Discord / Telegram / 邮件 / 通用 Webhook）。

没有挂载 `config-editor` 的 profile（例如 headless）里，这个页面退化成只读状态面板。

### 渠道配置

每个渠道都支持 `enabled` 独立开关：

| 渠道 | 字段 | 说明 |
|---|---|---|
| `feishu` | `webhooks[]`、`secret` | 飞书群自定义机器人；`secret` 用于签名校验 |
| `wecom` | `webhooks[]` | 企业微信群机器人（markdown） |
| `dingtalk` | `webhooks[]`、`secret` | 钉钉自定义机器人（自动加签） |
| `slack` | `webhooks[]` | Slack Incoming Webhook（blocks + 彩色附件） |
| `discord` | `webhooks[]` | Discord Webhook（embed） |
| `telegram` | `botToken`、`chatIds[]` | Bot API sendMessage，可发多个 chat |
| `email` | `host`、`port`、`secure`、`user`、`pass`、`to[]` | 内置 SMTP 客户端；`pass` 填授权码 |
| `webhook` | `webhooks[]`、`secret` | 通用 JSON POST；`secret` 作为 `X-Feishu-Notify-Secret` 头 |

```yaml
channels:
  feishu: { enabled: true, webhooks: ['https://open.feishu.cn/open-apis/bot/v2/hook/xxx'], secret: '' }
  dingtalk: { enabled: true, webhooks: ['https://oapi.dingtalk.com/robot/send?access_token=xxx'], secret: 'SECxxx' }
  email: { enabled: true, host: smtp.qq.com, port: 465, secure: true, user: you@qq.com, pass: 授权码, to: [you@example.com] }
```

> 旧版（0.1/0.2）的顶层 `webhook` + `secret` 仍会被当作飞书渠道读取，已有配置不用改。

### 通用配置项

| 字段 | 默认值 | 说明 |
|---|---|---|
| `events` | `[completed, error, blocked]` | 哪些 `turn/end` 原因要通知 |
| `notifyApprovals` | `true` | 工具授权请求时推 `🔐 等待你确认` |
| `notifyUserQuestions` | `true` | Agent 调用 `ask_user_question` 时推 `❓ 等待你回答`（附问题正文） |
| `notifyGoalBlocked` | `false` | 目标进入 `blocked` 时推 `⛔ 目标受阻` |
| `notifySubagents` | `false` | 是否也通知子 agent |
| `minDurationMs` | `0` | 短于该毫秒数的轮次不通知 |
| `format` | `card` | `card` 富文本 / `text` 纯文本（各渠道按自己的能力映射） |
| `maxChars` | `400` | 卡片里最终回答的截断长度 |
| `titlePrefix` | `DSH` | 没有项目名时的标题前缀 |
| `timeoutMs` | `8000` | 单次请求超时 |
| `uiPrefix` | `/plugins/feishu-notify` | 配置页路由前缀 |
| `logFile` | `''` | 可选日志文件；页面始终显示内存中的最近 200 条 |

## 实现要点

- 监听 cordis `session/event`，只处理 `turn/end`；`reason.kind` 决定样式。
- 轮内信息来自 `turn/start`、`user/message`、`assistant/message`、`tool/call`、`working-directory/change`（缺失时回退 `session.header.cwd`）。
- 根会话判定用 `ctx.get('agents').roots()`；未开启 `notifySubagents` 时只通知根会话。
- 投递用 `fetch` + `AbortController` 超时；飞书返回 `code !== 0` 一律按失败处理。
- 配置页注册在 `ctx.get('webServer')` 的 prefix 路由上；写操作要求「页面令牌 + 回环地址」双条件。
- 保存调用 `ctx.get('configEditor').edit(entry, …)`：先校验完整配置，保留 YAML 注释与 `!!js`，再经 HMR 应用。

## 开发

```powershell
npm test          # node --test：配置、消息、插件行为、配置页 API
```

目录：

```
lib/index.js         宿主插件：turn/end 监听、投递、HTTP 路由
lib/notify.js        消息渲染与飞书投递（纯函数，可单测）
lib/config.js        默认值、归一化、可编辑字段白名单
lib/settings-page.js 自包含的配置页 HTML/CSS/JS
cordis.patch.yml     bundle patch（插入插件条目）
test/                node:test 套件 + mock webhook 工具
```

集成测试用本机回环 HTTP 服务器冒充飞书端点，**不需要联网、不需要凭据**。

## 升级兼容性

DSH 升级会替换掉宿主内部实现，下面列出插件依赖的几处，以及失效时的表现：

| 依赖的宿主 API | 升级后失效的表现 | 插件的应对 |
|---|---|---|
| `session/event` 的 `turn/end` 载荷 | 静默不再通知（最坏情况） | 同时接受 `reason.kind` 与 `reason.type`，未知原因按兜底样式处理 |
| `session.header.cwd` | 卡片缺「项目」 | 三级兜底，最后退回 `fs.processPath()` |
| `agents.get/roots` | 子 agent 过滤误判 | 服务缺失时按「根会话」处理，不阻挡通知 |
| `webServer.register` | 配置页 404 | 注册失败只记日志，推送不受影响 |
| `configEditor.edit` | 「保存」失效 | **兜底**：直接原子写 `cordis.patch.yml`，页面照常能存 |

每次挂载都会写一行自检日志，升级后一条就能定位：

```
compat: {"plugin":"0.1.1","node":"v24.21.0","listens":"session/event → turn/end",
         "services":{"webServer":true,"configEditor":true,"profileContext":true,...},
         "saveMode":"config-editor","patchPath":"C:\\Users\\...\\cordis.patch.yml"}
```

配置页「保存」卡片下方同样显示这行摘要（保存方式 + 缺了哪些可选服务）。
`saveMode` 为 `patch-file` 表示已经在走兜底路径——功能可用，但建议升级后回来看看。

## 已知限制

- 只覆盖 `turn/end`；会话删除、进程崩溃不在范围内。
- 飞书自定义机器人限速 5 条/秒；goal 模式每轮生成一条卡片。
- 卡片会带最终回答前 `maxChars` 字和工作区路径。
- 若在已有 patch 行里改插件的 `name`，HMR 会继续用旧模块：先删掉该行保存，再加回来（或重启 DSH）。
- 配置页的防护只有「回环地址 + 页面令牌」，不要把 DSH 端口暴露到不可信网络。

## 许可证

MIT