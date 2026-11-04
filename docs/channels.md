# 各渠道怎么拿到地址 / 凭据

每个渠道都是**独立开关 + 独立配置**：只开开关不填地址会被跳过（日志里显示 `已启用但未配置`），
不会影响其它渠道。配置页里每一块都有自己的「文档 ↗」链接。

## 先说三条通用的坑

**1. 关键词白名单（飞书 / 钉钉 / 企业微信都有）**
机器人安全设置里如果选了「自定义关键词」，消息正文必须**包含该关键词**才能发出（飞书返回 `19024`，钉钉返回 `310000`，企业微信直接拒收）。
最省事的做法：把插件配置里的 `titlePrefix` 改成你的关键词——它总会出现在标题里
（例如关键词是 `DSH`，标题就是 `✅ 任务完成 · 你的项目名`，只含项目名时不含 `DSH`，所以建议关键词选项目名或固定词并确认标题里出现）。

> 更稳的办法是直接用「加签」（飞书、钉钉都支持），不依赖正文内容。企业微信只支持关键词/IP 白名单。

**2. 频率限制**
插件**不做重试、不做队列、不做限速**，发送失败只记一行日志（`xxx failed -> 目标: 原因`）。

| 平台 | 常见上限 | 超限表现 |
|---|---|---|
| 飞书 | 单机器人约 5 条/秒 | `130101` 频率限制 |
| 钉钉 | 约 20 条/分钟 | `130101` |
| 企业微信 | 约 20 条/分钟 | 返回 `45009` 或类似频率错误 |
| Slack | 每个 webhook 约 1 条/秒 | HTTP 429 |
| Discord | 每 webhook 约 5 条/5 秒 | HTTP 429 |
| Telegram | 单 bot 约 30 条/秒（群组更低） | `429 Too Many Requests` |

觉得吵就设 `minDurationMs`（例如 30000 只报 30 秒以上的轮次）；goal 模式多轮会每轮一条。

**3. 消息内容会外发**
每条消息带最终回答（`maxChars` 默认 `0` = 全文）、工作区绝对路径和 session id。介意就在配置页把「最终回答的长度」调小，
或关掉 `includeDetails` 只留摘要，或把 `format` 改成 `text`。

> 飞书想「只发私聊、不发群」的话，用应用机器人模式（`useAppBot: true` + `receiveChatIds` 选单聊），
> 详见 [quickstart](quickstart.md) 与 [inbound](inbound.md)。

## 飞书 / Lark

1. 群 → 设置 → 群机器人 → 添加机器人 → **自定义机器人**。
2. 复制 webhook：`https://open.feishu.cn/open-apis/bot/v2/hook/xxxx`。
3. 若勾了「签名校验」，把密钥填到「签名密钥」。

加签算法：`Base64(HMAC_SHA256(key = timestamp + "\n" + secret, msg = ""))`，随 `timestamp` 一起放进请求体。

## 企业微信

1. 群 → 右上角「…」→ 消息推送/群机器人 → 添加机器人。
2. 复制 webhook：`https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=xxxx`。
3. 企业微信机器人支持 markdown；本插件在 `card` 模式下用 markdown，`text` 模式下用纯文本。

成功判据：返回 `errcode === 0`。

## 钉钉

1. 群 → 群设置 → 智能群助手 → 添加机器人 → **自定义**。
2. 安全设置里可以选「加签」，把 `SEC...` 密钥填到「加签密钥」；也可以选「自定义关键词」，此时消息里必须含关键词。
3. 复制 webhook：`https://oapi.dingtalk.com/robot/send?access_token=xxxx`。

加签算法：`sign = urlencode(Base64(HMAC_SHA256(key = secret, msg = timestamp + "\n" + secret)))`，
`timestamp` 为毫秒；插件会自动把 `timestamp` 与 `sign` 拼到 URL 上。

## Slack

1. 打开 <https://api.slack.com/apps> → 你的 App（或新建）→ **Incoming Webhooks** → 打开开关。
2. **Add New Webhook to Workspace** → 选频道 → 复制 `https://hooks.slack.com/services/...`。

`card` 模式用 blocks + 彩色附件，`text` 模式只发一行纯文本。成功判据：HTTP 2xx 且响应为 `ok`。

## Discord

1. 服务器设置 → 集成 → 网页钩子 → 新建网页钩子 → 选频道。
2. 复制网页钩子 URL：`https://discord.com/api/webhooks/xxx/yyy`。

`card` 模式用 embed（带颜色），`text` 模式用纯文本。Webhook 不需要 bot token。

## Telegram

1. 找 [@BotFather](https://t.me/BotFather) 发 `/newbot`，拿到 **Bot Token**（形如 `123456:ABC-DEF...`）。
2. 把 bot 拉进目标群/频道，或直接私聊它。
3. 填 **Chat ID**：私聊是数字 id（可用 [@userinfobot](https://t.me/userinfobot) 查），
   频道可用 `@channelname`。

一个渠道可以填多个 Chat ID，插件会逐个发。成功判据：返回 `ok: true`。

## 邮件（SMTP）

| 服务 | 服务器 | 端口 | 说明 |
|---|---|---|---|
| QQ 邮箱 | `smtp.qq.com` | 465（TLS） | 密码填**授权码**，不是登录密码 |
| 163 邮箱 | `smtp.163.com` | 465（TLS） | 同上 |
| Gmail | `smtp.gmail.com` | 465 或 587 | 需要「应用专用密码」 |
| 自建 | 你的 MX | 25/587/465 | 587 会走 STARTTLS |

- 端口 465 时勾选「直连 TLS」；587 时不要勾（插件会自动 STARTTLS）。
- 收件人可填多个，用逗号分隔。
- 插件内置极简 SMTP 客户端（AUTH LOGIN + text/plain UTF-8），不依赖 nodemailer。

## 通用 Webhook

把中性字段 POST 到你自己的服务：

```json
{
  "title": "✅ 任务完成 · 日常",
  "text": "✅ 任务完成 · 日常\n项目：日常\n任务：…\n结果：任务完成\n耗时 1m42s · 工具 7 次 · 2026-11-04 17:20:11",
  "kind": "turn",
  "body": "最终回答（card 模式下附带）",
  "footer": "session session-xxxx · D:\\projects\\日常"
}
```

填了「密钥」时，请求会带上 `X-Feishu-Notify-Secret` 头，方便你做来源校验。

## 各平台返回码速查

| 现象 | 含义 | 处理 |
|---|---|---|
| 飞书 `code=19001` | webhook token 无效 | 重新复制地址 |
| 飞书 `code=19021` | 签名不匹配 | 密钥不对或时间偏差过大 |
| 飞书 `code=19024` | 关键词不匹配 | 机器人开了关键词白名单 |
| 企业微信 `errcode=93000` | webhook 无效 | 重新复制地址 |
| 钉钉 `errcode=310000` | 签名/关键词校验失败 | 检查密钥或关键词 |
| 钉钉 `errcode=130101` | 频率限制 | 20 条/分钟 |
| Slack `invalid_payload` | blocks 结构不对 | 升级插件或改用 `text` 模式 |
| Telegram `400 chat not found` | Chat ID 不对 | 先给 bot 发一条消息再试 |