# 故障排查 / Troubleshooting

## 先跑体检，再来查表

```powershell
npm run doctor            # 只读检查
npm run doctor -- --send  # 额外真发一条，确认能发出去
```

它会逐项告诉你：凭据有没有、能不能换 token、机器人是谁、目标会话可达吗、长连接 SDK 装了吗、
发送能不能成功，并把 `99991672` / `230002` / `200671` 这类码翻译成「去开放平台补什么」。
**大多数问题看完体检结果就不用往下翻了。**

配置页上那行「链路状态」也能直接判断：🟢 最近收到消息 / 🔎 探活正常 / 🔴 探活失败 / ⚠️ 最近一次失败原文。

## 收不到消息 / 发不出去

| 现象（日志里的原文） | 原因 | 处理 |
|---|---|---|
| `xxx 已启用但未配置，跳过` | 开关开了但没填地址/凭据 | 补地址；或把开关关掉 |
| `飞书 code=19024` | 机器人开了「自定义关键词」，正文里没有 | 把 `titlePrefix` 改成该关键词，或改用「加签」 |
| `钉钉 code=310000` | 关键词或加签校验失败 | 关键词模式改 `titlePrefix`；加签模式检查 `secret` |
| `code=19021` / `310000`（签名类） | 密钥不对，或本机时间偏差过大 | 重新复制密钥；校准系统时间 |
| HTTP 429 / `130101` / `45009` | 触发平台频率限制 | 调大 `minDurationMs`，或减少渠道；插件不做重试 |
| `The operation was aborted` | 网络不通或超时 | 调大 `timeoutMs`（默认 8000） |
| Telegram `400 chat not found` | Chat ID 不对，或 bot 没进群 | 先给 bot 发一条消息再取 ID |
| 邮件 `535 auth failed` | 用了登录密码而不是授权码 | 到邮箱后台开 SMTP 并生成授权码 |
| 完全没有日志行 | 这轮没结束，或事件不在白名单里 | 检查 `events` 是否勾了对应结果 |
| 点审批卡片按钮，飞书弹 `code=200671` | 应用没有订阅**卡片交互回调**——卡片能收到、按钮点不动 | 事件与回调里加 `card.action.trigger`（卡片回传交互），订阅方式选长连接，然后**创建版本并发布**。判断依据：插件日志里没有 `[ws] 卡片动作` 这一行 |
| 审批卡片发出去了，但一直 `timeout` | 同上（按钮/回复都没到你），或超过 `interactive.timeoutMs` | 先试「在飞书里回复『允许』」——这条走消息订阅，配好 `im.message.receive_v1` 就能用 |

## 配置项说明

- `titlePrefix`：标题前缀，也是**关键词模式的落点**（见上表）。它只在标题里出现一次，别设成空。
- `format`：`card` 走各平台的富文本（飞书卡片 / 企业微信 markdown / Slack blocks / Discord embed），`text` 一律纯文本。某个平台富文本报错时，先切 `text` 验证连通性。
- `maxChars`：最终回答截断长度，影响外发内容量。
- `minDurationMs`：短轮次不通知，用来压 goal 模式每轮一条的噪音。
- `notifySubagents`：只影响「轮次结束」类通知；审批/提问提醒不受它控制。

## 升级 DSH 之后先看这一行

每次挂载都会写一行自检日志：

```
compat: {"plugin":"0.1.1","node":"v24.21.0","listens":"session/event → turn/end","services":{...},"saveMode":"config-editor","patchPath":"..."}
```

- `services.configEditor: false` → 「保存」走兜底写文件（`saveMode: patch-file`），功能仍可用。
- `services.webServer: false` → 配置页不会出现，通知仍正常。
- `saveMode: none` → 两条保存路径都不可用，只能手改 YAML。
- 连这行日志都没有 → 插件没被挂载，先检查 `cordis.patch.yml` 里的条目是否还在。

## 配置页打不开（404）

- 确认已安装并启用：`cordis.patch.yml` 里有 `id: feishu-notify` 的条目。
- **最常见：条目被保存操作整体覆盖掉了。** 插件在 profile 里需要**两段**——
  `insert:` 里的挂载行（负责让它加载）+ 顶层同 id 的配置行（负责选项）。少了挂载行，
  代码和配置都还在，但插件就是不加载：

  ```yaml
  - insert:
      - id: feishu-notify
        name: 'dsh-feishu-lark-notify'     # 或 file:///…/lib/index.js

  - id: feishu-notify
    name: 'dsh-feishu-lark-notify'
    config:
      channels: { feishu: { … } }
  ```

  检查命令：`grep -n 'feishu-notify' ~/.dsh/profiles/<profile>/cordis.patch.yml`，
  数一下 `insert:` 下面有没有出现一次。恢复：从同目录的
  `cordis.patch.yml.bak-<时间戳>` 里把这两段贴回来，再重启。

  插件在保存后会**自检**这一点：如果发现条目结构不完整，页面不会自动刷新，而是直接
  用红字告诉你缺哪一段（并写进「最近一次失败」）。
- 确认 profile 挂载了 web 宿主（`webServer`）。headless / 纯 CLI profile 不提供 HTTP 服务，属于预期行为。
- 查看插件日志是否写了 `配置页: /plugins/feishu-notify（仅本机）`；若写了 `注册配置页失败: duplicate prefix route`，说明上一次注册没释放，重启 DSH。
- 用了自定义 `uiPrefix` 时路径会变（例如 `/plugins/notify`）。

> 端口每次重启 DSH 都会变，404 也可能是你开着旧标签页。用当前 GUI 的地址加
> `/plugins/feishu-notify`，或直接问助手拿最新端口。

## 页面能打开，但「保存并生效」报错

| 报错 | 原因 | 处理 |
|---|---|---|
| `当前 profile 没有挂载 config-editor` | profile 未组合 `@deepseek-ai/dsh-config-editor` | 手工编辑 `cordis.patch.yml`，或给 profile 加上该插件 |
| `找不到本插件在当前 profile 的条目` | 条目的 `id` 不是 `feishu-notify` 且包名不含 `feishu-notify` | 把条目 `id` 改回 `feishu-notify` |
| `令牌无效，请刷新页面` | 插件被 HMR 重载后令牌变了 | 刷新页面再保存 |
| `Configuration for "feishu-notify" is overridden by a home patch or command-line overlay` | 更高优先级的 patch（`~/.dsh/cordis.patch.yml` 或 `--patch`）也在配置这个条目 | 去掉上层覆盖，或改到那层配置 |

## 收到了「需要你处理」，但其实没事

先看卡片正文和 host 日志，三种情况：

| 现象 | 原因 | 处理 |
|---|---|---|
| 🔐 卡片正文写着“端到端测试”“测试”之类字样 | 是 `scripts/e2e-live.mjs` 早期版本伪造的审批事件（该分支已删除） | 忽略；用当前脚本重测不会再有 |
| 🔐 卡片指向的审批，你其实在 GUI 里秒点过了 | 0.3.1 之前没有宽限期，`asked` 一到就发 | 升级到 0.3.2+，默认 `actionGraceMs: 1200`：宽限期内已 `decided` 就不发 |
| ❓ 卡片的问题你早就答完了 | 同上，提问也没有宽限期 | 0.3.2+ 宽限期内出现 `tool/result`（该 callId）就取消推送 |
| ⛔「目标受阻」但目标明明在跑 | 你开了 `notifyGoalBlocked`，而 goal 进入过 `blocked` 状态 | 关掉该开关，或检查是不是轮次上限/手动暂停 |

如果卡片里的 session id 不是你的会话，说明有别的会话（或子 agent）触发的——审批/提问提醒刻意不受 `notifySubagents` 限制。

想彻底不发这类提醒：配置页把「需要你处理的提醒」三个开关都取消勾选，保存即可（只保留轮次结束的通知）。

## 子 agent 也在发 / 反而不发

- 默认只通知根会话（`ctx.get('agents').roots()`）。
- 想连子 agent 一起通知：把 `notifySubagents` 设为 `true`。
- 反过来，如果根会话被误判成子 agent（`agents.get(session.id)` 找不到对应 agent），插件会跳过；此时日志里没有 `sent` 行。

## 改了插件代码，但行为没变

Node 的 ESM 模块缓存按文件 URL 生效，**同一个路径改内容后重新挂载仍会拿到旧模块**。实测结论：

- 只改 `cordis.patch.yml` 的 `config`：HMR 立即生效。
- 改插件的 `name`（指向另一个文件/目录）：HMR 继续用旧模块，**必须先把该行删掉保存、再加回来**。
- 改同一个文件的**源码内容**：删行再重加也没用，必须**重启 DSH**。

想在不重启的前提下验证新代码，可以把 `lib` 复制成另一个目录（例如 `lib-verify`）再指向它——URL 变了就会加载新模块。

## 卡片里的「最终回答」太长 / 涉及隐私

- 配置页「最终回答的长度」改成 4000 / 1500 / 600 / 200 字（`maxChars` 默认 `0`，即完整不截断，硬上限 20000）。
- 关掉 `includeDetails`：只留项目、任务、结果、回答，省掉耗时、工具次数、时间与 `session · 目录`。
- 或把 `format` 改成 `text`，只发纯文本（仍包含任务描述与耗时）。
- 不想让这台机器上的内容外发，直接把渠道开关关掉即可。

## 我想彻底停用

- 只停推送：把 `webhook` 清空（配置页里删掉地址并保存）。
- 连插件一起卸：`dsh plugin --profile <profile> remove dsh-feishu-lark-notify`，或从 patch 里删掉该条目。