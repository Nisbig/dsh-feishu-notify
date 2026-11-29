<!-- 本文件由 scripts/gen-docs.mjs 自动生成，请勿手改。改完代码运行 `npm run docs`。 -->

# 配置项参考

三种落地方式，优先级从高到低：

1. **环境变量**（`process.env`，或 `.env` 文件里的 `DSH_NOTIFY_*`）——会接管同名字段，配置页里显示 `.env` 徽标并锁定，保存时**不会**写回 YAML；
2. **配置页**（`/plugins/feishu-notify`）——保存进 profile 的 `cordis.patch.yml`，HMR 即时生效；
3. **手工改** `~/.dsh/profiles/<profile>/cordis.patch.yml` 里 `id: feishu-notify` 的 `config`。

每个渠道都有独立的 `enabled` 开关；开了开关但没填地址的渠道会被跳过（日志 `已启用但未配置`），不影响其他渠道。

## 渠道

### `feishu` · 飞书 / Lark

平台文档：https://open.feishu.cn/document/client-docs/bot-v3/add-custom-bot

| 字段 | 类型 | 默认值 | 说明 | 环境变量 |
|---|---|---|---|---|
| `enabled` | 布尔 | `false` | 启用该渠道 | `DSH_NOTIFY_FEISHU_ENABLED` |
| `webhooks` | 列表 | `[]` | Webhook 地址（发消息）（例：`https://open.feishu.cn/open-apis/bot/v2/hook/xxxx`） | `DSH_NOTIFY_FEISHU_WEBHOOKS` |
| `secret` | 密钥 | `''` | 签名密钥（例：`开了「签名校验」才需要`） | `DSH_NOTIFY_FEISHU_SECRET` |
| `appId` | 字符串 | `''` | 自建应用 App ID（收消息）（例：`cli_xxxx，留空则不接收回调`） | `DSH_NOTIFY_FEISHU_APP_ID` |
| `appSecret` | 密钥 | `''` | 自建应用 App Secret（例：`仅当你需要接收回调时填`） | `DSH_NOTIFY_FEISHU_APP_SECRET` |
| `encryptKey` | 密钥 | `''` | Encrypt Key（例：`事件订阅的加密密钥`） | `DSH_NOTIFY_FEISHU_ENCRYPT_KEY` |
| `verifyToken` | 密钥 | `''` | Verification Token（例：`事件订阅的校验 Token`） | `DSH_NOTIFY_FEISHU_VERIFY_TOKEN` |
| `useAppBot` | 布尔 | `false` | 用应用机器人发消息（统一身份，推荐） | `DSH_NOTIFY_FEISHU_USE_APP_BOT` |
| `receiveChatIds` | 会话列表 | `[]` | 通知发到这些会话（群 / 单聊）（例：`oc_xxxx（在下面「飞书会话」里选）`） | `DSH_NOTIFY_FEISHU_RECEIVE_CHATS` |

> 只想收通知：用「群自定义机器人」的 webhook 就够（2 步、单向、3 分钟，不用建应用）。想在飞书里点「允许/拒绝」、收 @机器人 指令、收发文件：再建「企业自建应用」并填下面的 App ID/Secret（详见 docs/inbound.md）。关键词白名单会校验正文（否则 code=19024），把标题前缀设成该关键词即可。

### `wecom` · 企业微信

平台文档：https://developer.work.weixin.qq.com/document/path/91770

| 字段 | 类型 | 默认值 | 说明 | 环境变量 |
|---|---|---|---|---|
| `enabled` | 布尔 | `false` | 启用该渠道 | `DSH_NOTIFY_WECOM_ENABLED` |
| `webhooks` | 列表 | `[]` | 群机器人地址（例：`https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=xxxx`） | `DSH_NOTIFY_WECOM_WEBHOOKS` |

> 只支持「关键词」或「IP 白名单」，没有加签；开了关键词就把标题前缀设成关键词。约 20 条/分钟，插件不做重试。

### `dingtalk` · 钉钉

平台文档：https://open.dingtalk.com/document/robots/custom-robot-access

| 字段 | 类型 | 默认值 | 说明 | 环境变量 |
|---|---|---|---|---|
| `enabled` | 布尔 | `false` | 启用该渠道 | `DSH_NOTIFY_DINGTALK_ENABLED` |
| `webhooks` | 列表 | `[]` | 机器人地址（例：`https://oapi.dingtalk.com/robot/send?access_token=xxxx`） | `DSH_NOTIFY_DINGTALK_WEBHOOKS` |
| `secret` | 密钥 | `''` | 加签密钥（例：`机器人「加签」选项里的 SEC 开头密钥`） | `DSH_NOTIFY_DINGTALK_SECRET` |

> 安全设置三选一：加签（填密钥）、自定义关键词（把标题前缀设成关键词）、IP 白名单。关键词不匹配返回 errcode=310000。

### `slack` · Slack

平台文档：https://api.slack.com/messaging/webhooks

| 字段 | 类型 | 默认值 | 说明 | 环境变量 |
|---|---|---|---|---|
| `enabled` | 布尔 | `false` | 启用该渠道 | `DSH_NOTIFY_SLACK_ENABLED` |
| `webhooks` | 列表 | `[]` | Incoming Webhook 地址（例：`https://hooks.slack.com/services/xxx/yyy/zzz`） | `DSH_NOTIFY_SLACK_WEBHOOKS` |

### `discord` · Discord

平台文档：https://support.discord.com/hc/en-us/articles/228383668

| 字段 | 类型 | 默认值 | 说明 | 环境变量 |
|---|---|---|---|---|
| `enabled` | 布尔 | `false` | 启用该渠道 | `DSH_NOTIFY_DISCORD_ENABLED` |
| `webhooks` | 列表 | `[]` | Webhook 地址（例：`https://discord.com/api/webhooks/xxx/yyy`） | `DSH_NOTIFY_DISCORD_WEBHOOKS` |

### `telegram` · Telegram

平台文档：https://core.telegram.org/bots/api#sendmessage

| 字段 | 类型 | 默认值 | 说明 | 环境变量 |
|---|---|---|---|---|
| `enabled` | 布尔 | `false` | 启用该渠道 | `DSH_NOTIFY_TELEGRAM_ENABLED` |
| `botToken` | 密钥 | `''` | Bot Token（例：`123456:ABC-DEF...`） | `DSH_NOTIFY_TELEGRAM_BOT_TOKEN` |
| `chatIds` | 列表 | `[]` | Chat ID（例：`填 @channelname 或数字 chat id`） | `DSH_NOTIFY_TELEGRAM_CHAT_IDS` |

### `email` · 邮件 (SMTP)

平台文档：https://datatracker.ietf.org/doc/html/rfc5321

| 字段 | 类型 | 默认值 | 说明 | 环境变量 |
|---|---|---|---|---|
| `enabled` | 布尔 | `false` | 启用该渠道 | `DSH_NOTIFY_EMAIL_ENABLED` |
| `host` | 字符串 | `''` | SMTP 服务器（例：`smtp.qq.com`） | `DSH_NOTIFY_EMAIL_HOST` |
| `port` | 数字 | `465` | 端口（例：`465`） | `DSH_NOTIFY_EMAIL_PORT` |
| `secure` | 布尔 | `true` | 直连 TLS（465） | `DSH_NOTIFY_EMAIL_SECURE` |
| `user` | 字符串 | `''` | 账号（例：`you@qq.com`） | `DSH_NOTIFY_EMAIL_USER` |
| `pass` | 密钥 | `''` | 授权码（例：`不是登录密码`） | `DSH_NOTIFY_EMAIL_PASS` |
| `to` | 列表 | `[]` | 收件人（例：`you@example.com, team@example.com`） | `DSH_NOTIFY_EMAIL_TO` |

> 密码填邮箱的「授权码」而不是登录密码；465 勾选直连 TLS，587 不要勾（自动 STARTTLS）。

### `webhook` · 通用 Webhook

| 字段 | 类型 | 默认值 | 说明 | 环境变量 |
|---|---|---|---|---|
| `enabled` | 布尔 | `false` | 启用该渠道 | `DSH_NOTIFY_WEBHOOK_ENABLED` |
| `webhooks` | 列表 | `[]` | POST 地址（例：`https://your-endpoint/notify`） | `DSH_NOTIFY_WEBHOOK_WEBHOOKS` |
| `secret` | 密钥 | `''` | X-Feishu-Notify-Secret 头（例：`可选，会作为请求头发送`） | `DSH_NOTIFY_WEBHOOK_SECRET` |

## 全局行为

| 字段 | 默认值 | 说明 | 环境变量 |
|---|---|---|---|
| `events` | `[completed, error, blocked]` | 哪些 `turn/end` 原因要推送（见下方枚举） | `DSH_NOTIFY_EVENTS` |
| `notifyApprovals` | `true` | 工具授权请求时推一条 `🔐 等待你确认` |  |
| `notifyUserQuestions` | `true` | Agent 调 `ask_user_question` 时推 `❓ 等待你回答` |  |
| `notifyGoalBlocked` | `false` | 目标进入 `blocked` 时推 `⛔ 目标受阻` |  |
| `notifySubagents` | `false` | 是否也通知子 agent 的轮次 |  |
| `cardButtons` | `true` | 通知卡片底部是否带按钮（重试 / 继续 / 历史对话 / 新开会话）；关掉 = 纯通知卡片 |  |
| `minDurationMs` | `0` | 短于该毫秒数的轮次不推送 | `DSH_NOTIFY_MIN_DURATION_MS` |
| `actionGraceMs` | `1200` | 「需要你处理」的宽限期：这么快就有结果就不再打扰 | `DSH_NOTIFY_ACTION_GRACE_MS` |
| `format` | `card` | `card` 富文本 / `text` 纯文本 | `DSH_NOTIFY_FORMAT` |
| `includeDetails` | `true` | `false` = 精简正文（省掉耗时 / 工具次数 / 时间 / 目录） | `DSH_NOTIFY_INCLUDE_DETAILS` |
| `maxChars` | `0` | 最终回答长度，`0` = 完整不截断（硬上限 20000） | `DSH_NOTIFY_MAX_CHARS` |
| `titlePrefix` | `DSH` | 标题前缀；平台开了「自定义关键词」时设成那个词 | `DSH_NOTIFY_TITLE_PREFIX` |
| `timeoutMs` | `8000` | 单次请求超时（毫秒） |  |
| `uiPrefix` | `/plugins/feishu-notify` | 配置页路由前缀 |  |
| `logFile` | `''` | 可选日志文件；页面始终保留最近 200 条 |  |

### `turn/end` 事件枚举

`completed` / `error` / `blocked` / `aborted` / `max-tokens` / `interrupted` / `forked`

`completed` / `error` / `blocked` 是默认三个；`aborted` / `interrupted` 通常是你主动中断，一般不用勾。

## 接收指令（`inbound`）

| 字段 | 默认值 | 说明 | 环境变量 |
|---|---|---|---|
| `enabled` | `false` | 总闸；关掉时回调端点直接 404 | `DSH_NOTIFY_INBOUND_ENABLED` |
| `mode` | `webhook` | `ws` 长连接（无需公网）/ `webhook` 公网地址回调 | `DSH_NOTIFY_INBOUND_MODE` |
| `dryRun` | `true` | 只校验 + 记日志 + 回执，不真的执行 | `DSH_NOTIFY_INBOUND_DRY_RUN` |
| `requirePrefix` | `true` | `false` = 直发模式：白名单会话说什么都当指令 | `DSH_NOTIFY_INBOUND_REQUIRE_PREFIX` |
| `allowedChatIds` | `[]` | 允许下指令的会话；空 = 拒绝一切 | `DSH_NOTIFY_INBOUND_ALLOWED_CHATS` |
| `allowedUserIds` | `[]` | 允许下指令的用户 `open_id`；空 = 不限发送者 | `DSH_NOTIFY_INBOUND_ALLOWED_USERS` |
| `commandPrefix` | `#dsh` | 指令前缀，默认 `#dsh` | `DSH_NOTIFY_INBOUND_PREFIX` |
| `maxPerMinute` | `6` | 每个会话独立的 60 秒窗口；`0` = 不限制，最大 600 | `DSH_NOTIFY_INBOUND_MAX_PER_MINUTE` |
| `sessionId` | `''` | 指令交给哪个会话；空 = 最近一个根会话 | `DSH_NOTIFY_INBOUND_SESSION_ID` |
| `stickyTarget` | `true` | 普通消息发给「上次显式指定的会话」（`@标题` / 编号 / 新建）；关掉则退回「最近的根会话」 | `DSH_NOTIFY_INBOUND_STICKY` |
| `requireMentionInGroups` | `true` | 群里要 @ 机器人才响应（私聊永远不需要）；关掉则群里任何消息都处理 | `DSH_NOTIFY_INBOUND_REQUIRE_MENTION` |

## 在飞书里直接批准（`interactive`）

打开后，工具审批不再只是「提醒你」，而是发一张带 **允许一次 / 拒绝** 按钮的交互卡片；
点按钮（或回复「允许 / 拒绝」）就地生效，不用切回电脑。超时自动交回 GUI。

| 字段 | 默认值 | 说明 | 环境变量 |
|---|---|---|---|
| `enabled` | `false` | 总闸；打开后工具审批会发成带按钮的卡片（等于把执行权限交给飞书侧） | `DSH_NOTIFY_INTERACTIVE_ENABLED` |
| `timeoutMs` | `60000` | 等多久；超时自动交回 GUI，不会卡住 agent（5 秒 ~ 10 分钟） | `DSH_NOTIFY_INTERACTIVE_TIMEOUT_MS` |
| `allowFromUsers` | `[]` | 允许点按钮 / 回复的人 `open_id`；空 = 回退到 `inbound.allowedUserIds` | `DSH_NOTIFY_INTERACTIVE_ALLOW_USERS` |
| `cardTransport` | `ws` | 卡片回调来源：`ws` 长连接（默认，无需公网）/ `webhook` 复用回调地址 | `DSH_NOTIFY_INTERACTIVE_CARD_TRANSPORT` |
| `dualQuestions` | `true` | 提问是否双通道：电脑弹窗照常出现，飞书卡片也发，谁先答谁生效（审批没有对应接口，只能单通道） |  |

> 安全前提：**只应在本机可信任的会话里打开**，并把 `allowFromUsers`（或 `inbound.allowedUserIds`）设成你自己的 `open_id`。
> 卡片按钮的回调走长连接，因此即使 `inbound.enabled` 为 false，只要 `interactive.enabled` 为 true 也会连一次长连接。

## 配置页显示范围（`ui`）

只影响**页面呈现**，不影响功能。想让配置页暂时只露出飞书，就把它设成 `[feishu]`。

| 字段 | 默认值 | 说明 | 环境变量 |
|---|---|---|---|
| `focusChannels` | `[]` | 配置页只显示这些渠道（`[]` = 全部显示）。功能都在，只是不摆出来 | `DSH_NOTIFY_UI_FOCUS_CHANNELS` |

```yaml
ui:
  focusChannels: [feishu]   # 只显示飞书；改成 [] 恢复显示全部八个渠道
```

## 推送内容结构（`content`）

每一项单独开关；想发得更瘦就把用不上的关掉。`includeDetails` 是粗档位，这里是细调。

| 字段 | 默认 | 说明 |
|---|---|---|
| `project` | `true` | 标题里的项目名 |
| `prompt` | `true` | 你这次的任务描述 |
| `answer` | `true` | 最终回答正文（长度受 `maxChars` 限制） |
| `tools` | `true` | 本轮工具调用次数 |
| `duration` | `true` | 本轮耗时 |
| `time` | `true` | 结束时间 |
| `session` | `true` | 页脚里的 session id 与工作目录 |
| `reasoning` | `false` | **思考过程**（reasoning / thinking）。默认关闭：又长又没信息量 |

```yaml
content:
  reasoning: false   # 不发思考过程（默认）
  tools: false       # 嫌啰嗦就关掉
  session: false
```

## 环境变量全表

全部以 `DSH_NOTIFY_` 开头。读取顺序（前者覆盖后者）：`process.env` → `DSH_NOTIFY_ENV_FILE` → `~/.dsh/dsh-feishu-notify.env` → `~/.dsh/.env` → `<cwd>/.env`。

| 变量 | 作用位置 | 类型 |
|---|---|---|
| `DSH_NOTIFY_FEISHU_ENABLED` | `channels.feishu.enabled` | bool |
| `DSH_NOTIFY_FEISHU_WEBHOOKS` | `channels.feishu.webhooks` | 列表 |
| `DSH_NOTIFY_FEISHU_SECRET` | `channels.feishu.secret` | string |
| `DSH_NOTIFY_FEISHU_APP_ID` | `channels.feishu.appId` | string |
| `DSH_NOTIFY_FEISHU_APP_SECRET` | `channels.feishu.appSecret` | string |
| `DSH_NOTIFY_FEISHU_ENCRYPT_KEY` | `channels.feishu.encryptKey` | string |
| `DSH_NOTIFY_FEISHU_VERIFY_TOKEN` | `channels.feishu.verifyToken` | string |
| `DSH_NOTIFY_FEISHU_USE_APP_BOT` | `channels.feishu.useAppBot` | bool |
| `DSH_NOTIFY_FEISHU_RECEIVE_CHATS` | `channels.feishu.receiveChatIds` | 列表 |
| `DSH_NOTIFY_WECOM_ENABLED` | `channels.wecom.enabled` | bool |
| `DSH_NOTIFY_WECOM_WEBHOOKS` | `channels.wecom.webhooks` | 列表 |
| `DSH_NOTIFY_DINGTALK_ENABLED` | `channels.dingtalk.enabled` | bool |
| `DSH_NOTIFY_DINGTALK_WEBHOOKS` | `channels.dingtalk.webhooks` | 列表 |
| `DSH_NOTIFY_DINGTALK_SECRET` | `channels.dingtalk.secret` | string |
| `DSH_NOTIFY_SLACK_ENABLED` | `channels.slack.enabled` | bool |
| `DSH_NOTIFY_SLACK_WEBHOOKS` | `channels.slack.webhooks` | 列表 |
| `DSH_NOTIFY_DISCORD_ENABLED` | `channels.discord.enabled` | bool |
| `DSH_NOTIFY_DISCORD_WEBHOOKS` | `channels.discord.webhooks` | 列表 |
| `DSH_NOTIFY_TELEGRAM_ENABLED` | `channels.telegram.enabled` | bool |
| `DSH_NOTIFY_TELEGRAM_BOT_TOKEN` | `channels.telegram.botToken` | string |
| `DSH_NOTIFY_TELEGRAM_CHAT_IDS` | `channels.telegram.chatIds` | 列表 |
| `DSH_NOTIFY_EMAIL_ENABLED` | `channels.email.enabled` | bool |
| `DSH_NOTIFY_EMAIL_HOST` | `channels.email.host` | string |
| `DSH_NOTIFY_EMAIL_PORT` | `channels.email.port` | 数字 |
| `DSH_NOTIFY_EMAIL_SECURE` | `channels.email.secure` | bool |
| `DSH_NOTIFY_EMAIL_USER` | `channels.email.user` | string |
| `DSH_NOTIFY_EMAIL_PASS` | `channels.email.pass` | string |
| `DSH_NOTIFY_EMAIL_TO` | `channels.email.to` | 列表 |
| `DSH_NOTIFY_WEBHOOK_ENABLED` | `channels.webhook.enabled` | bool |
| `DSH_NOTIFY_WEBHOOK_WEBHOOKS` | `channels.webhook.webhooks` | 列表 |
| `DSH_NOTIFY_WEBHOOK_SECRET` | `channels.webhook.secret` | string |
| `DSH_NOTIFY_EVENTS` | `events` | 列表 |
| `DSH_NOTIFY_FORMAT` | `format` | string |
| `DSH_NOTIFY_TITLE_PREFIX` | `titlePrefix` | string |
| `DSH_NOTIFY_MIN_DURATION_MS` | `minDurationMs` | 数字 |
| `DSH_NOTIFY_ACTION_GRACE_MS` | `actionGraceMs` | 数字 |
| `DSH_NOTIFY_MAX_CHARS` | `maxChars` | 数字 |
| `DSH_NOTIFY_INCLUDE_DETAILS` | `includeDetails` | bool |
| `DSH_NOTIFY_INBOUND_ENABLED` | `inbound.enabled` | bool |
| `DSH_NOTIFY_INBOUND_MODE` | `inbound.mode` | string |
| `DSH_NOTIFY_INBOUND_DRY_RUN` | `inbound.dryRun` | bool |
| `DSH_NOTIFY_INBOUND_REQUIRE_PREFIX` | `inbound.requirePrefix` | bool |
| `DSH_NOTIFY_INBOUND_ALLOWED_CHATS` | `inbound.allowedChatIds` | 列表 |
| `DSH_NOTIFY_INBOUND_ALLOWED_USERS` | `inbound.allowedUserIds` | 列表 |
| `DSH_NOTIFY_INBOUND_PREFIX` | `inbound.commandPrefix` | string |
| `DSH_NOTIFY_INBOUND_MAX_PER_MINUTE` | `inbound.maxPerMinute` | 数字 |
| `DSH_NOTIFY_INBOUND_SESSION_ID` | `inbound.sessionId` | string |
| `DSH_NOTIFY_INBOUND_REQUIRE_MENTION` | `inbound.requireMentionInGroups` | bool |
| `DSH_NOTIFY_INBOUND_STICKY` | `inbound.stickyTarget` | bool |
| `DSH_NOTIFY_INTERACTIVE_ENABLED` | `interactive.enabled` | bool |
| `DSH_NOTIFY_INTERACTIVE_TIMEOUT_MS` | `interactive.timeoutMs` | 数字 |
| `DSH_NOTIFY_INTERACTIVE_ALLOW_USERS` | `interactive.allowFromUsers` | 列表 |
| `DSH_NOTIFY_INTERACTIVE_CARD_TRANSPORT` | `interactive.cardTransport` | string |
| `DSH_NOTIFY_UI_FOCUS_CHANNELS` | `undefined` | 列表 |

> 「写了地址就等于启用」：只填 `..._WEBHOOKS` / `..._BOT_TOKEN` / `..._HOST` 时会自动把该渠道的 `enabled` 打开；想显式关闭就写 `<渠道>_ENABLED=false`。

## HTTP 端点

| 方法 | 路径 | 用途 |
|---|---|---|
| GET | `/plugins/feishu-notify` | 配置页（仅回环地址可访问） |
| GET | `/plugins/feishu-notify/api/state` | 当前生效配置（密钥只返回「是否已设置」） |
| GET | `/plugins/feishu-notify/api/chats` | 会话目录；`?refresh=1` 绕过 60 秒缓存 |
| GET | `/plugins/feishu-notify/api/log` | 最近 200 条发送日志 |
| GET | `/plugins/feishu-notify/api/env-template` | 下载 `.env` 模板 |
| POST | `/plugins/feishu-notify/api/save` | 保存配置（需 `x-feishu-notify-token`） |
| POST | `/plugins/feishu-notify/api/test` | 给已启用渠道发测试消息 |
| POST | `/plugins/feishu-notify/api/chat-test` | 只给某一个会话发测试（`{ chatId }`） |
| POST | `/plugins/feishu-notify/api/approval-test` | 发一张真实审批卡片并等你点击，返回 `allowed-once` / `rejected` / `timeout`（自检） |
| POST | `/plugins/feishu-notify/api/question-test` | 发一张真实选择题卡片并等你选，返回选中项或 `timeout`（自检） |
| POST | `/plugins/feishu-notify/callback` | 飞书事件回调（仅 `inbound.enabled` 时启用） |
