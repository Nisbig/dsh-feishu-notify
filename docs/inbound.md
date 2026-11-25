# 接收飞书回调（@机器人下发指令）— 设计与安全边界

> 状态：**已实现但默认关闭**。`inbound.enabled: false`，白名单为空时拒绝一切请求。
> 打开之前请先读完本文的安全章节。

> 相关：[在飞书里直接批准](#在飞书里直接批准交互审批) —— 把工具审批变成带按钮的卡片，点一下就生效。

## 在飞书里直接批准（交互审批）

除了「下发指令」，DSH 还能把**工具审批**搬到飞书：

```
宿主广播 approval/request（瀑布）
      │  插件扣住这次请求，发一张卡片
      ▼
🔐 等待你批准  工具：pwsh  原因：需要写入工作区
[ ✅ 允许一次 ] [ ❌ 拒绝 ]
      │  点按钮 → card.action.trigger（长连接或回调地址）→ 或直接回「允许」
      ▼
返回 'allowed-once' / 'rejected' → agent 继续
```

- **不是 hack**：用的是宿主给的正式扩展点——`approval/request` 瀑布（监听器可扣住请求并返回
  `ApprovalOutcome`），以及 `ctx.userQuestions`（提问）。调 `next()` 表示交还给 GUI。
- **不会卡住**：超时（默认 60 秒）、卡片发送失败、turn 被中止，都会 `next()` 回落。
- **默认关闭**：`interactive.enabled: false`。打开等于把执行权限交给飞书侧，所以只允许
  `interactive.allowFromUsers`（留空回退 `inbound.allowedUserIds`）里的人操作。
- **回调通道**：`cardTransport: ws`（长连接，默认，无需公网）或 `webhook`（复用
  `/plugins/feishu-notify/callback`）。用 `webhook` 时即使 `inbound.enabled` 是 false，端点也会为
  卡片动作放行。

## 为什么需要另起一套

现在用的是**群自定义机器人 webhook**：单向、只能发。它**不可能**收到任何回调。
要接收事件必须建一个**企业自建应用**（`app_id` + `app_secret`），并在开放平台配置：

| 项 | 值 |
|---|---|
| 事件订阅地址 | `https://<你的隧道域名>/plugins/feishu-notify/callback` |
| 订阅事件 | `im.message.receive_v1`（接收消息，即群里 @机器人） |
| 权限 | `im:message`（读消息）、`im:message:send_as_bot`（可选，用于回执） |
| Encrypt Key | 填进 `.env` 的 `DSH_NOTIFY_FEISHU_ENCRYPT_KEY` |
| Verification Token | 填进 `.env` 的 `DSH_NOTIFY_FEISHU_VERIFY_TOKEN` |

DSH 只监听 `127.0.0.1`，所以还需要一条**公网隧道**（cloudflared / ngrok / frp 任选其一）把
`https://.../plugins/feishu-notify/callback` 映射到本机的 DSH 端口。

## 数据流

```
群里 @DSH机器人 #dsh 跑一下测试
        │
        ▼  飞书 POST（可能加密）
https://<隧道>/plugins/feishu-notify/callback
        │  1. URL 校验（首次配置）：回 challenge
        │  2. 验签：sha256(timestamp + nonce + encryptKey + body)
        │  3. 解密：AES-256-CBC(Encrypt Key)，取 event
        │  4. 白名单：chat_id / sender open_id 必须在允许列表
        │  5. 指令前缀：#dsh 之后才是要执行的文本
        │  6. 限流：同一 chat 每分钟最多 N 条
        ▼
Agent.followup(createUserMessage(...))  →  目标会话开跑
```

## 两种接收方式

配置页「飞书会话」卡片的第②块就是这三个选项，**选哪个都可以，不用手改 YAML**：

| 配置页选项 | 配置值 | 需要公网地址 | 飞书后台选 | 适用 |
|---|---|---|---|---|
| 长连接 | `enabled: true`、`mode: ws` | **不需要** | 事件与回调 → 订阅方式 → **使用长连接接收事件** | 本机/内网/NAT 后面；插件主动连飞书（**推荐**） |
| 公网 URL 回调 | `enabled: true`、`mode: webhook` | 需要（隧道 + 网关） | 发送至开发者服务器 + 请求地址 | 有稳定公网域名时 |
| 只发通知 | `enabled: false` | 不需要 | 不用配 | 只想收任务完成提示，不双向对话 |

长连接模式用官方 `@larksuiteoapi/node-sdk` 的 `WSClient` + `EventDispatcher`，SDK 负责解密与验签：

```powershell
pnpm --dir tools/sdk add @larksuiteoapi/node-sdk --registry https://registry.npmmirror.com
node scripts/probe-ws.mjs      # 用 .env 的凭据连 20 秒，打印连接状态
```

日志出现 `连接状态: {"state":"connected"}` 即握手成功；之后在群里 @ 机器人就能收到事件。

> 实测（2026-11）：本机 `github.com` 不可达、serveo 免费版 10 分钟过期、localtunnel 对 POST 返回
> 408/502 且客户端会静默退出——公网回调这条路在本机不稳定，改用长连接后一次握手成功。

## 怎么把回调地址暴露出去（仅 webhook 模式需要）

DSH 只监听回环地址，所以必须有隧道。**不要直接把 DSH 端口挂出去**——配置页能改全部配置。
正确做法是让隧道只指向一个「只放行回调路径」的网关：

```powershell
# 1) 本机网关：只转发 /plugins/feishu-notify/callback，其余 404
node scripts/public-gateway.mjs --port 8787 --target <DSH 端口>

# 2) 隧道（四选一，按“地址是否稳定”排序）
#  A. localtunnel：零二进制、可固定子域名（推荐先用这个；子域被占用时会换成随机）
pnpm --dir tools/lt add localtunnel
node tools/lt/node_modules/localtunnel/bin/lt.js --port 8787 --subdomain <固定名字>
#     → https://<固定名字>.loca.lt

#  B. cloudflared：最稳，但需要能访问 github.com 下载 exe；quick tunnel 每次重启换域名
node scripts/install-cloudflared.mjs
tools/cloudflared.exe tunnel --url http://127.0.0.1:8787

#  C. serveo：零安装，但**免费版转发约 10 分钟就过期**，不适合直连事件订阅
ssh -o StrictHostKeyChecking=no -R 80:127.0.0.1:8787 serveo.net
node scripts/tunnel-watch.mjs --port 8787     # 自动重连版（地址会变）

#  D. ngrok：需要账号 authtoken，免费版每次重启换域名
ngrok http 8787
```

> 实测结论（2026-11）：这台机器 `github.com` 不可达（cloudflared 下不下来），serveo 免费版
> 转发约 10 分钟过期，因此选了 **localtunnel + 固定子域名**。

隧道会打印一个 `https://xxxx` 地址，把它拼上路径填进飞书事件订阅：

```
https://xxxx/plugins/feishu-notify/callback
```

验证（三件事都对才算通）：

```powershell
node scripts/probe-gateway.mjs https://xxxx
#   callback(challenge) → 200 {"challenge":"probe"}   （说明插件已启用并可接收）
#   blocked? /plugins/feishu-notify → 404 not found    （网关挡住了配置页）
#   blocked? /                     → 404 not found
```

注意：

- 隧道 URL 是公开的，Encrypt Key 必须配，否则任何人都能伪造请求；白名单也必须配。
- 免费隧道随时可能断（serveo/localtunnel），断了要重新填事件订阅地址。
- 本插件**不负责**守护隧道进程；长期使用建议用 cloudflared 命名隧道 + 服务化。

## 安全模型（默认全关）

| 开关 | 默认 | 含义 |
|---|---|---|
| `inbound.enabled` | `false` | 总闸；关掉时回调端点直接 404 |
| `inbound.dryRun` | `true` | 只校验 + 记日志 + 回执，**不真的执行** |
| `inbound.allowedChatIds` | `[]` | 空 = 全部拒绝；在配置页「飞书会话 → ③ 允许哪些会话下指令」里点选（单聊、群聊都能选，也可以「与推送目标一致」） |
| `inbound.allowedUserIds` | `[]` | 空 = 不限制发送者；建议填自己的 `open_id` |
| `inbound.commandPrefix` | `#dsh` | 必须以它开头，避免群里闲聊触发；`requirePrefix: false` 则整条消息都算指令（直发模式） |
| `inbound.maxPerMinute` | `6` | 每个会话独立的 60 秒滑动窗口；**`0` = 不限制**，最大 600。配置页里直接改，保存即时生效 |
| `inbound.sessionId` | `''` | 指定目标会话；空 = 最近一个根会话 |

**必须清楚的风险**：一旦 `dryRun: false` 且白名单配好，**该群里任何被允许的人都能让这台机器上的
DSH 执行任务**——包括读写文件、跑命令、联网。所以：

1. 一定要 `allowedUserIds`（只允许自己），不要只靠群。
2. 一定要用 `dryRun` 先跑通，看日志确认解析出的指令符合预期，再关掉。
3. 隧道域名等于公开入口，Encrypt Key / Verification Token 必须配置，否则任何人都能伪造请求。
4. 建议单独建一个只有自己的群，把机器人拉进去。

## 卡片按钮与指令清单

通知卡片底部带五个按钮（`cardButtons: false` 可关掉），回调与审批按钮共用同一条
`card.action.trigger` 通道，**长连接就够，不需要公网**：

| 按钮 | 做什么 | 备注 |
|---|---|---|
| `重试` | 重放该会话上一条用户指令 | 同一条通知只认一次 |
| `继续` | 给该会话发一句「继续」 | 同上 |
| `历史对话` | 另发一张选择卡（不覆盖原通知） | 只列**工作区登记过且有内容**的会话，点哪个切哪个 |
| `新开会话` | 弹表单卡：自定义标题 + 选分组 + 顺手新建分组 | 提交成功后替换成结果卡，防重复提交 |
| `归档` | 把该会话收进归档（可恢复） | 静默执行，只回一条 toast |

按钮权限落在「允许操作的人」（`interactive.allowFromUsers`，留空回退
`inbound.allowedUserIds`）：**名单为空时拒绝**，不是放行。

命令侧（与按钮能力对齐）：

```
改名 新标题      改当前会话标题（自动起名成英文时用来救回来）
分组 日常        把当前会话挂到指定分组（workspaceRegistry.attachSession）
归档             把当前会话收进归档（可恢复，回执给出恢复用的 id 后 4 位）
恢复 91f7        从归档里捞回来（按 id 后几位 / 标题前缀；不带参数恢复最近一个）
帮助             打印上面所有指令的完整清单
```

## 已知边界

- 只处理 `im.message.receive_v1` 里的文本、图片、文件与富文本（附件会下载到
  `~/.dsh/dsh-feishu-notify.inbox/` 并把路径交给会话）。
- **飞书没有「列出机器人全部单聊」的接口**，所以私聊会话只能靠入站消息记下来（存在
  `~/.dsh/dsh-feishu-notify.chats.json`，只有 chat_id / 名字 / 类型）；已经写进配置的会话会用
  `im/v1/chats/:chat_id` 查一次类型，查不到就先显示「已配置」。
- 群名字、发送者昵称都需要额外 API 才拿得到，目前只用 id。
- 回执走已有的 webhook 机器人（如果配了），不调 `im/v1/messages`，因此不需要额外发消息权限。
- 目标会话是「最近一个根会话」时，如果 GUI 里有多个会话，可能不是你想的那个；建议显式配 `sessionId`。
- 隧道进程需要常驻；本插件不负责启动/守护它（见下面的命令）。