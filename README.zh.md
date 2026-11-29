# dsh-feishu-notify

DSH（DeepSeek Harness）每轮对话结束时，向**飞书**推送任务完成提示；也支持企业微信、钉钉、Slack、Discord、Telegram、邮件和任意 Webhook。自带网页配置页，不用手改 YAML。

[![Gitee](https://img.shields.io/badge/Gitee-zy230252%2Fdsh--feishu--notify-c71d23)](https://gitee.com/zy230252/dsh-feishu-notify)
[![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![node](https://img.shields.io/badge/node-%E2%89%A520-339933)](#)
[![tests](https://img.shields.io/badge/tests-node%20--test-2eb67d)](test)

[English](README.md) · **中文** · [文档索引](docs/README.md) · [配置项参考](docs/config-reference.md) · [从零配置](docs/quickstart.md) · [贡献指南](CONTRIBUTING.md)

## 先选一条路：两种用法的门槛差很多

| | **A. 只要通知** | **B. 通知 + 在飞书里点按钮** |
|---|---|---|
| 能做到 | 每轮跑完 / 出错，飞书收到一张卡片 | 再加上：点「✅ 允许一次」让 agent 继续、答选择题、按标题投递指令、收发图片文件 |
| 要几步 | **2 步**：群里加自定义机器人拿 Webhook → 粘进配置页 | **5 步**：另外建飞书「自建应用」、开 3 个权限、发布版本、写 `.env` |
| 用时 | 3 分钟 | 15–30 分钟（都在开放平台里点） |
| 要不要公网 | 不要 | 不要（用长连接） |

> ⚠️ **群自定义机器人是单向的**：它只能发，收不到你的回复。
> 所以「在飞书里点允许」**必须**走 B。只想要通知的话，A 就够了 —— 别去建应用。

**只想收通知 → 往下看「A. 只要通知」 ｜ 想要点按钮 → [B：从零建自建应用](docs/quickstart.md)**

> **当前开发重点：飞书。** 企业微信 / 钉钉 / Slack / Discord / Telegram / 邮件 / 通用 Webhook 的代码都在、
> 也有测试，但**文档与配置页优先按飞书讲**。想让配置页只露出飞书：
>
> ```yaml
> ui:
>   focusChannels: [feishu]   # 改成 [] 恢复显示全部八个渠道
> ```
>
> 只影响页面呈现，不影响功能。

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

## 30 秒上手

```powershell
dsh plugin --profile desktop add dsh-feishu-lark-notify   # 装（包名就叫这个）
npm run doctor --prefix <插件目录>                          # 体检：配错了会直接说缺什么
```

在 profile 里加一条挂载（`name` 写包名），然后打开 `/plugins/feishu-notify` 点选会话即可：

```yaml
- insert:
    - id: feishu-notify
      name: 'dsh-feishu-lark-notify'
```

### A. 只要通知：2 步

1. 飞书群 → 群设置 → 群机器人 → 添加机器人 → **自定义机器人** → 复制 Webhook 地址
2. 打开 `http://127.0.0.1:<dsh 端口>/plugins/feishu-notify` → 「飞书」卡片 → 粘贴 Webhook → **发送测试消息** → 保存

收到测试消息就是成了，之后每轮结束自动推卡片。**不需要**建应用、不需要 `.env`、不需要装 SDK。

### B. 通知 + 双向：5 步

建自建应用 → 开权限 → 发布版本 → 写 `.env` → 选会话，全在 [从零配置](docs/quickstart.md) 里（第 3–5 步就是这条路的额外部分）。

## 特性

- **八个渠道，各自独立开关**：飞书、企业微信、钉钉（自动加签）、Slack、Discord、Telegram、邮件（内置 SMTP）、通用 Webhook。开一个不影响另一个，只开开关没填地址只会被跳过。
- **自带配置页** `/plugins/feishu-notify`：每个渠道一张卡片，填地址、一键发测试消息、看发送日志。保存走 DSH 的 `configEditor`，写进 profile patch 并由 HMR 即时生效，**不用重启**。
- **群聊 / 单聊都是点选的**：飞书卡片里不再需要手抄 `chat_id`。「飞书会话」卡片把会话列成可删的标签，下拉里分「单聊」「群聊」两组；机器人还没聊过的会话会去查一次详情自动认出类型，查不到就手动粘 id。还能只给某一个会话发测试。
- **接收方式三选**：只发通知 / 长连接（无需公网）/ 公网 URL 回调。选哪个、为什么、回调地址是哪一个，页面上直接写清楚。
- **内容可繁可简**：「完整展开」还是「省略到 N 字」，以及要不要带耗时、工具次数、目录，都是页面上的开关，改完即时生效。
- **在飞书里直接批准**：工具审批不再只是提醒——发一张带「✅ 允许一次 / ❌ 拒绝」按钮的卡片，点一下就继续，不用切回电脑。也能直接回「允许 / 拒绝」，超时自动交回电脑处理。
- **不止“成功”一种结果**：`completed` / `error` / `blocked` / `aborted` / `max-tokens` / `interrupted` / `forked`，各有图标、文案与卡片配色。
- **需要你处理时也会提醒**：工具调用等授权（`🔐 等待你确认`）、Agent 用 `ask_user_question` 提问（`❓ 等待你回答`，卡片里直接带问题正文）、目标受阻（`⛔ 目标受阻`，需手动开启）。这三类不受「最短耗时」限制，也不因子 agent 过滤而漏掉。
- **卡片或纯文本**：项目、任务、耗时、工具调用次数、最终回答摘要、session id。
- **支持加签**：开了「签名校验」的机器人走 HMAC-SHA256 签名。
- **不刷屏**：默认不通知子 agent 的轮次；`minDurationMs` 可丢弃过短的轮次。
- **可选：接收指令，双向控制**（默认关闭）：长连接收消息（无需公网），支持 `列表` + 编号、`@标题`、`@最近` 把指令交给指定会话；`停止` 中断当前轮、`状态` 看各会话在跑还是空闲。白名单、前缀、限流、`dryRun` 四道闸默认全关。详见 [docs/inbound.md](docs/inbound.md)。
- **通知卡片上直接操作**：每条通知底部带 `重试` / `继续` / `历史对话` / `新开会话` / `归档` 五个按钮——不用回电脑就能重跑上一条、让会话接着干、切换目标会话、新开一个会话，或者把不用的会话收进归档。同一个按钮在一条通知上只认一次（防误触重复执行）。
- **会话维护也能在飞书里做**：`改名 新标题`、`分组 日常`（挂到指定分组）、`归档` / `恢复 91f7`（归档可逆）。
- **新建会话支持自定义标题与分组**：点「新开会话」弹出的表单里填标题、下拉选分组，也能**顺手新建一个分组**（只填名字就会建在当前项目的同级目录下）。
- **附件双向**：飞书发来的图片/文件下载到本地并把路径交给会话；反过来 `npm run send-file` 把你的产物推回飞书。
- **一键体检**：`npm run doctor` 逐项检查配置、权限、会话可达、能否发送，缺什么直接说，不用猜错误码。
- **链路看得见**：配置页显示「最近收到消息」「探活正常/失败」「最近一次失败原文」；每 3 分钟主动探一次，断线不再静默。
- **推来的内容可裁剪**：思考过程默认**不推**；任务/回答/项目名/工具次数/耗时/时间/session 八项逐项开关。
- **坏链路不拖累主流程**：发送失败自动重试一次；长连接断了有探活兜底；通知挂了也只写日志，绝不抛回事件循环。

## 安装

**不管用哪种方式装，最后都必须让 profile 里出现一条 `id: feishu-notify` 的条目**——
`dsh plugin add` 只负责把文件装进 `node_modules`，不会自动挂载。挂载用 GUI 的插件页，或手工加条目（见下）。

### 从 npm 安装（最省事）

```powershell
dsh plugin --profile desktop add dsh-feishu-lark-notify
```

包名是 **`dsh-feishu-lark-notify`**（npm 上 `dsh-feishu-notify` 已被别人占用）。
装完在 profile 里加一条 `id: feishu-notify` 的挂载，`name` 写包名：

```yaml
- insert:
    - id: feishu-notify
      name: 'dsh-feishu-lark-notify'
```

包自带的 `cordis.patch.yml` 只包含**飞书这一路**的默认配置（其余渠道不再写成空壳）。

### 从「发现」页安装（插件索引）

同一个包，不用敲命令。DSH 不内置任何索引源，所以先加这一个：

1. **插件 → 实验性插件 → 自定义插件索引** → 打开开关，旁边会出现**发现**标签。
2. **发现 → 添加索引源** → 粘贴：

   ```
   https://nisbig.github.io/dsh-feishu-notify/index.json
   ```

3. 点**安装**；确认框里必须显示 `dsh-feishu-lark-notify@<版本>`。

这一步只替代「装」，配置和本文其余部分完全一样。
（这条地址万一不通，同一份索引也随 npm 包发布：
`https://cdn.jsdelivr.net/npm/dsh-feishu-lark-notify@latest/market/index.json`。）
索引怎么生成、怎么校验：[从发现页安装](docs/install-from-discover.md)。

### 拿到 `.tgz` 包（离线 / 内网）

```powershell
dsh plugin --profile desktop add D:\下载\dsh-feishu-lark-notify-0.21.0.tgz
```

装完在 DSH 的插件页启用，或按下面「手工 patch」加一条。

### 拿到源码 zip / 有仓库权限

```powershell
# 有仓库权限时
git clone https://gitee.com/zy230252/dsh-feishu-notify.git D:\tools\dsh-feishu-notify
# 或者直接解压 zip 到 D:\tools\dsh-feishu-notify
```

源码零运行时依赖，直接可用（长连接模式需另装飞书 SDK，见 [quickstart](docs/quickstart.md) 第 5 步）。

### 手工 patch（不装包管理器）

在 `~/.dsh/profiles/<profile>/cordis.patch.yml` 末尾追加：

```yaml
- insert:
    - id: feishu-notify
      name: 'D:\path\to\dsh-feishu-notify\lib\index.js'
```

`name` 支持绝对路径、file URL 或包名。

> 三个常见坑（详见 [docs/quickstart.md](docs/quickstart.md)）：
> `name` 必须指向 **`lib/index.js` 文件**，不是目录；路径含中文/空格时用 file URL（空格写 `%20`）；
> 同一 profile 里只能有一条 `id: feishu-notify`，改完要重启 DSH。

## 配置

在运行中的 GUI 里打开：

```
http://127.0.0.1:<dsh 端口>/plugins/feishu-notify
```

页面里每个渠道是一张独立卡片：**勾选开关 → 填地址/凭据 → 点「发送测试消息」→ 保存**。
开关只影响自己那个渠道；只开开关不填地址会被跳过（日志显示 `已启用但未配置`），不会影响别的渠道。

各平台怎么拿地址/凭据，见 [docs/channels.md](docs/channels.md)（飞书 / 企业微信 / 钉钉 / Slack / Discord / Telegram / 邮件 / 通用 Webhook）。

没有挂载 `config-editor` 的 profile（例如 headless）里，这个页面退化成只读状态面板。

### 飞书会话与接收方式

「飞书会话」卡片管两件事：**消息发到哪**、**回复从哪来**。

**① 通知发到哪个会话（`receiveChatIds`）** —— 点选，不用记 id：

| 列表里的来源 | 怎么来的 |
|---|---|
| 单聊 | 机器人收到的私聊消息里记下来的（飞书**没有**「列出机器人全部私聊」的接口），或查 `im/v1/chats/:chat_id` 得到的类型 |
| 群聊 | `GET /open-apis/im/v1/chats` 返回的「机器人所在的群」 |
| 已配置 | 已经写在 `receiveChatIds` / `allowedChatIds` 里、但还没聊过的会话（查不到详情时的兜底显示） |

聊天目录存在 `~/.dsh/dsh-feishu-notify.chats.json`（只有 chat_id、名字和类型，没有消息内容）。
想让某个私聊能被识别，先在飞书里给它发一句话即可；也可以把 `chat_id` 直接粘进输入框回车添加。
选中的会话后面有「给选中的发测试」，会真的发一条卡片过去——不用先保存配置。

> 机器人被移出群后再往那个群发，飞书会返回 `230002 Bot/User can NOT be out of the chat`，日志里能看到具体是哪个 chat_id。

**② 接收方式（飞书 → DSH）**

| 选项 | 含义 |
|---|---|
| 只发通知 | `inbound.enabled: false`。机器人不处理任何收到的消息，也不占用长连接 |
| 长连接 | `mode: ws`。插件主动连飞书（`WSClient`），**不需要公网地址、不用开隧道**，推荐 |
| 公网 URL 回调 | `mode: webhook`。飞书把事件 POST 到 `/plugins/feishu-notify/callback`，需要公网地址 + Encrypt Key / Verification Token |

**③ 白名单（`allowedChatIds`）** —— 用同一套点选。「与推送目标一致」一键同步。留空 = 拒绝所有指令；白名单只影响「接收」，不影响「推送」。

**限流（`maxPerMinute`）** —— 每个会话独立、60 秒滑动窗口，默认 **6 条/分钟**。页面上可直接改 1–600，填 **`0` 就是不限制**；保存即时生效，不用重启。它只管「飞书 → DSH」的指令，不影响通知往外发。

**群聊里要 @ 机器人** —— 默认开启（`requireMentionInGroups: true`）。群里只有 @ 了机器人的消息才处理，
@ 别人的消息直接忽略，**不会抢话也不会回执**；私聊永远不需要 @。
机器人自己的 `open_id` 是启动时调 `bot/v3/info` 拿的（只取一次）；拿不到时退化成「有 @ 就处理」。

### 多任务：把一句指令交给指定会话

DSH 里同时开着一堆会话时，飞书里发一句话默认只交给「当前那个」。想指定，三种办法：

**① 按标题（最省事，推荐）**

```
@前端日报 帮我看下构建日志
```

标题可以直接写，**不用先要编号**。匹配顺序：精确 → 开头 → 包含；标题里带空格也认
（按已知标题做最长前缀匹配，所以「前端日报」不会被「日报」抢走）。

- 没匹配到 → 回「没找到叫「xxx」的会话」，并提示发「列表」
- 匹配到多个 → 把候选列出来让你写完整，**不会替你猜**
- 不想记标题 → `@最近 内容`（也认 `@上一个` / `@上次` / `@last`）交给**上次那个**会话
- 只 `@` 了标题没写内容 → 提示补上内容

### 粘性目标：不用每次都带编号

一旦你用 @标题 或编号指定过目标，**之后不带任何前缀的普通消息继续发给它**：

`
@前端日报 帮我跑下构建     → 记住「前端日报」
再跑一下测试                → 还是「前端日报」，不用再写一遍
2 换个会话做事              → 切到编号 2，并粘住它
放开                        → 解除粘性，回到「配置页选定 / 最近根会话」
`

| 说明 | 细节 |
|---|---|
| 依据 | 上次真的投递成功的会话（lastRoutedSessionId） |
| 失效 | 那个会话被关掉/回收后自动退回，不会投进死目标 |
| 关闭 | inbound.stickyTarget: false（或环境变量 DSH_NOTIFY_INBOUND_STICKY=false） |

### 控制：停止 / 状态

飞书不只是能「下指令」，也能**插手**：

```
状态               → 各会话在跑还是空闲，默认哪个、最近收到指令的是哪个
停止               → 中断「最近一次收到指令」那个会话的当前轮
@前端日报 停止      → 只停那一个
@最近 停止          → 停上次那个
```

停止走的是宿主的 `agent.cancel({ kind: 'user' })`，和你在界面上按停止等价；
只对**正在运行**的会话有效（不会为了一句「停止」把休眠会话唤醒）。

### 会话维护：改名 / 分组 / 归档 / 恢复

```
改名 周报归档      → 改当前会话的标题（自动起名成英文时用它救回来）
分组 日常          → 把当前会话挂到「日常」这个分组（侧栏不再显示「未分组」）
归档               → 把当前会话收进归档（可恢复，回执给出恢复用的 id 后 4 位）
归档 91f7          → 指定某个会话归档
恢复 91f7          → 从归档里捞回来（按 id 后几位或标题前缀；不带参数恢复最近一个）
```

| 命令 | 说明 |
|---|---|
| `改名 新标题` | 走宿主的 `sessionTitle.rename()`，改完立刻生效；`重命名` / `rename` 也认 |
| `分组 日常` | 分组就是工作区。DSH 的分组是**显式成员关系**（`workspace.json` 的 `sessionIds`），所以这里调 `workspaceRegistry` 的 `attachSession()`；只设目录是不够的 |
| `归档` / `恢复` | 对应 GUI 右键的「归档 / 取消归档」，**可逆**；归档时如果会话正在跑会自动停 |

> 插件**不做物理删除**：DSH 没有把 `session/delete` 暴露给插件，真要删文件只能手工处理，不可恢复。

### 通知卡片上的按钮

每轮对话结束推的那张卡片，底部有五个按钮（每行最多 3 个，自动换行）：

| 按钮 | 做什么 |
|---|---|
| `重试` | 把该会话**上一条**用户指令重新投进去 |
| `继续` | 给该会话发一句「继续」，让它接着干 |
| `历史对话` | **另发一张**选择卡（不覆盖原通知），列出侧栏里真实存在的会话；点哪个就切到哪个，蓝框跟着挪 |
| `新开会话` | 弹一张表单卡：填标题、选分组、可顺手新建分组 |
| `归档` | 把该会话收进归档（可恢复） |

- 按钮只对「**允许操作的人**」生效（`interactive.allowFromUsers`，留空回退 `inbound.allowedUserIds`）；名单为空时**拒绝**而不是放行。
- 同一条通知的同一个按钮**只认一次**——点第二次会提示"已经点过了"，避免「重试」被重复执行。
- 回复走 `card.action.trigger`，**长连接就够**，不需要公网地址。
- 嫌按钮碍事：配置页「通知内容与规则」里取消勾选「卡片底部带按钮」（对应 `cardButtons: false`），就是纯通知卡片。
- 按钮回调依赖接收通道：`inbound.enabled` 和 `interactive.enabled` 都关掉时不会挂按钮。

### 新建会话

飞书里也能**开新会话**，不用跑回电脑。两种方式：

**方式一：点通知卡片上的「新开会话」**（推荐）

弹出的表单卡里：

| 字段 | 说明 |
|---|---|
| 会话标题 | 可留空（留空 = 用你发进去的第一句话当标题） |
| 分组 | 下拉选：不分组 / 已有的工作区 / **＋ 新建分组** |
| 新分组名 | 只有选「＋ 新建分组」时才需要填。**填名字即可**（如 `周报`），会自动建在当前项目的同级目录下（`D:\DSHdata\个人项目` → `D:\DSHdata\周报`）；也可以填绝对路径 |

提交后表单会变成「✅ 会话已创建」的结果卡（所以点不了第二次），新会话立刻成为当前目标，你接着发的**第一句话会直接进去，并成为它的标题**。

**方式二：发文本命令**

```
新建                     → 开一个新会话
新建 前端日报             → 开一个，并记下标题「前端日报」
新建 实验台 跑一下冒烟     → 建完直接把第一条指令投进去
新建@灵畿 测试 你好        → 建在「灵畿」这个工作区的目录里（自动归到该组）
```

回执：`🆕 已创建「实验台」（#a1b2），第一条指令已投进去`，之后可以直接 `@实验台 内容`。

| 说明 | 细节 |
|---|---|
| 模型 | 借用**当前运行中的会话**的模型配置；一个都没有时从会话索引里找最近有记录的会话借 |
| 目录 | 默认用**当前会话的项目目录**（这样会归到同一个工作区）；`@分组` 则用该工作区的目录 |
| 分组 | 分组就是工作区，按**标题 / 目录名 / 完整路径**匹配；找不到会回现有分组清单 |
| 新建分组 | 卡片表单里可以：填名字自动建目录，或调 `workspaceRegistry.create(path)`；文本命令不支持新建分组 |
| 归组 | 建完会调 `workspaceRegistry` 的 `attachSession()`——DSH 的分组是显式成员关系，只设目录侧栏仍会显示「未分组」 |
| 标题 | 真的写进会话（`sessionTitle.rename`）；卡片建的空会话会拿**第一句话**当标题 |
| 会话 id | 插件自己生成 `session-<uuid>`，避免宿主自增 id 撞车 |
| 前提 | 宿主支持 `agents.create()`；老版本会直接回「不支持新建会话」 |
| 写错时 | 以 `新建` 开头但解析不出 → 回用法，**不会**当成普通指令投给别的会话 |

**② 发「列表」拿编号**

```
列表
```

机器人回（只列**未归档**的会话，运行中的排最前）：

```
可指定的会话（回复「编号 + 内容」即可指定）：
1. dsh接入飞书或邮箱通知（running · 日常）
2. 排查自动压缩失效问题（未运行，会尝试唤醒 · 灵畿）
3. 报错状态码与返回信息定义（未运行，会尝试唤醒 · 灵畿）

例：`2 帮我看下构建日志`
```

**③ 带编号发指令**

```
2 帮我看下构建日志
```

回执：`✅ 已交给「排查自动压缩失效问题」：帮我看下构建日志`

也认 `#2 …`、`1、…`。

**④ 发「帮助」看全部用法**

```
帮助
```

回一份照着能用的说明（发指令 / @标题 / 列表编号 / 审批按钮 / 问答选项 / 限流提示）。
`help`、`?`、`？`、`用法`、`说明` 都认。

### 日志

日志写在 `logFile`（默认 `notify.log`）里，**超过 5 MB 自动滚动**：当前文件改名为
`notify.log.1`（只保留一份历史），新文件从空开始。配置页的「日志」区域读的是内存里的
最近 300 行，不会因为滚动而丢。

### 链路状态（页面直接看，不用翻日志）

「接收指令」区域下面有一行状态：

| 显示 | 含义 |
|---|---|
| 🟢 最近收到消息：3 分钟前 | 长连接活着，而且真的在收事件 |
| 🟡 长连接已发起，但还没收到过消息 | 连上了但没流量；如果一直是这样，去飞书发一句试试 |
| ⚪ 接收已关闭（只发通知） | `inbound.enabled: false` |
| ⚪ 长连接未启动（检查 SDK 是否安装） | 多半是没装 `@larksuiteoapi/node-sdk` |
| ⚠️ 最近一次失败（5 分钟前）：通知发送（feishu）— … | 最近一次真实错误，带来源和原文 |
| 📡 上次收到会话事件：3 分钟前 | 宿主还在给插件喂事件（**证明通知这条路是通的**） |
| ⚠️ 有会话在跑，但已经 10 分钟没收到宿主事件 | 探活可能还是绿的，但事件已经进不来了 —— 这才是最该查的情况 |

以往只有「已发起连接」一条日志，断了、没连上都看不出来；现在以**收到事件的时间**为准，
页面一眼能判断链路是不是活的。

最后一行是 0.30.0 新加的**出站活性**：探活只能证明「连得上飞书」，证明不了「宿主还在给事件」。
DSH 升级后如果事件订阅方式变了，插件会安静地再也不发通知，而探活依然 🟢 —— 有了这一行，
「最近确实没任务」和「插件已经收不到事件」才分得开。

**发送失败会自动重试一次**（间隔 300ms），只对网络类错误重试——
`ECONNRESET` / `ETIMEDOUT` / `fetch failed` 这类；「没权限」「参数不对」不会重放。

| 情况 | 行为 |
|---|---|
| 不带编号 | 交给**上次你显式指定的会话**（粘性目标）；没有历史时退回配置页选定的 / 最近的根会话 |
| 编号指向**休眠**会话 | 自动唤醒（`agents.resume` + 该会话上次用的模型），唤醒后照常投递 |
| 唤醒失败 | 回执里带上**宿主的原始错误**，不会静默丢消息 |
| 距上次「列表」超过 10 分钟 | 编号失效，提示重新发「列表」——编号绑定的是发清单那一刻的顺序，过期重发比投错安全 |
| 编号越界 / 会话已关闭 | 明确提示，不会投给错误的人 |

> 会话列表来自磁盘索引（`~/.dsh/storages/session_projcache/sessions`），标题取模型生成的会话标题；
> 已归档的会话从 `~/.dsh/storages/workspace.json` 的 `archivedSessionIds` 读出并排除。

### 发图片 / 文件给会话

直接在飞书里发一张图或一个文件，插件会下载到本机，再把**路径**告诉会话：

```
📎 已收到一张图片并交给会话
```

会话收到的正文类似：

```
用户从飞书发来一张图片（86 KB），已保存到：C:\Users\你\.dsh\dsh-feishu-notify.inbox\2026-11-07T10-40-12-000Z-abc.png
需要的话用工具打开或分析它。
```

| 项 | 说明 |
|---|---|
| 保存位置 | `~/.dsh/dsh-feishu-notify.inbox/`（不往项目目录里丢东西） |
| 文件名 | 带时间戳 + 原名（去掉 `\ / : * ? " < > \|` 等危险字符）；没有原名就用扩展名兜底 |
| 大小上限 | 50 MB，超了直接拒绝并回复 |
| 富文本（post） | 把里面的文字段拼成一条普通指令，不当附件 |
| 需要的权限 | **获取消息中的资源**（`im:resource`）；缺权限时会回复「应用缺少…权限」，不会静默失败 |
| 白名单 | 与文字指令同一套；**附件不受「必须带前缀」限制**（图片没地方写前缀） |

### 把文件发到飞书（DSH → 飞书）

反方向也通了：生成 docx / 截图 / 报告后，用一条命令推到你飞书。

```bash
# 发给最近聊过的那个会话（最省事）
node scripts/send-file.mjs 报告.docx --to-last

# 带一句说明
node scripts/send-file.mjs 截图.png --to-last --text "这是今天的报表"

# 指定会话（可重复 --to）
node scripts/send-file.mjs 报告.docx --to oc_xxxxxxxx

# 只检查配置与文件，不真的发
node scripts/send-file.mjs 报告.docx --to-last --dry
```

也可以 `npm run send-file -- 报告.docx --to-last`。

| 项 | 说明 |
|---|---|
| 发什么 | `.png/.jpg/.jpeg/.webp/.gif/.bmp/.ico` 走**图片消息**（飞书里直接预览），其余走**文件消息** |
| 大小 | 上限 30 MB（飞书单文件限制） |
| 顺序 | 先发说明文字，再发文件；文字失败不影响文件 |
| 会话 | `--to` > `--to-last` > `.env` 里的 `DSH_NOTIFY_FEISHU_RECEIVE_CHATS` |
| 需要的权限 | 与下载同一个 **`im:resource`**（上传接口也用它） |
| 配置来源 | 与插件一致：环境变量 → `~/.dsh/dsh-feishu-notify.env` → `~/.dsh/.env` → `<cwd>/.env` |

> 会话可以直接调用它：你说「把这个报告发我飞书」，它会自己跑这条命令。

### 打包发布

```bash
npm run dist
```

一次产出 `dist/` 下三件套：`dsh-feishu-lark-notify-<版本>.tgz`（`dsh plugin add` 用）、
`<版本>-source.zip`（不想用 git 的人）、`SHA256SUMS.txt`（校验和）。

### 在飞书里直接批准

默认关闭。打开后，DSH 需要你授权的工具调用会变成一张飞书卡片：

```
🔐 等待你批准
工具：pwsh      原因：需要写入工作区
[ ✅ 允许一次 ]  [ ❌ 拒绝 ]
点按钮即可；也可以回复「允许」或「拒绝」。60 秒内有效，超时自动回到电脑上处理。
```

点完卡片就地变成结果卡（谁批的、批了什么），agent 立刻继续。三个细节：

| 行为 | 说明 |
|---|---|
| 文字兜底 | 回 `允许` / `拒绝` 就行；多个待决时用 `允许 2` 指定第几个 |
| 超时 | 默认 60 秒，超时 `next()` 交回 GUI——插件只做加速，不会把 agent 卡住 |
| 谁能点 | 只有 `interactive.allowFromUsers`（留空则用 `inbound.allowedUserIds`）里的人；其他人点会看到「你没有权限操作这条审批」 |

> ⚠️ 打开它等于把「在这台机器上执行命令」的权限交给飞书侧：**按钮能被谁点到，谁就能批准**。
> 请务必填自己的 `open_id`，并只在自己可控的会话里使用。回调默认走长连接（无需公网）；
> 如果你已经用公网回调，也可以把「按钮回调」选成 `webhook` 复用那个地址。

**同一个开关也管「选择题」**。`ask_user_question` 带选项时，飞书会收到：

```
❓ 等待你回答 · 发版
走哪条线？

[ staging ]  [ prod ]  [ canary ]

点按钮直接回答；也可以回复编号（1-3）或一段自定义文字。60 秒内有效。
```

| 情况 | 表现 |
|---|---|
| 单选、选项 ≤ 5 个 | 一个选项一个按钮，点哪个就是哪个 |
| 多选（`multiSelect`） | 卡片列编号清单，回复 `1 3`（或 `1,3`）选多个 |
| 选项 > 5 个 | 同样列编号清单，回复编号 |
| 回复的不是编号 | 当作**自定义回答**（`custom`），适合「都不对，我要 X」 |
| 一次问了多个问题 | 交还 GUI（避免答案错位） |

### 内容详略

| 字段 | 默认值 | 说明 |
|---|---|---|
| `maxChars` | `0` | `0` = 完整展开（不截断，上限 20000）；也可以选省略到 4000 / 1500 / 600 / 200 字 |
| `includeDetails` | `true` | 关掉 = 精简正文：只留项目、任务、结果、最终回答，省掉耗时、工具次数、时间与 `session · 目录` 页脚 |
| `format` | `card` | `card` 富文本 / `text` 纯文本 |

**思考过程默认不推送**。以前会把 `reasoning` / `thinking` 那一段推理文字一起塞进卡片，
又长又没信息量；现在采集阶段就过滤掉了（想看得自己开 `content.reasoning`）。

更细的开关在 `content` 下，每一项单独控制：

| 字段 | 默认 | 说明 |
|---|---|---|
| `content.prompt` | `true` | 你这次的任务描述 |
| `content.answer` | `true` | 最终回答正文（长度受 `maxChars`） |
| `content.project` | `true` | 标题里的项目名 |
| `content.tools` | `true` | 工具调用次数 |
| `content.duration` | `true` | 耗时 |
| `content.time` | `true` | 结束时间 |
| `content.session` | `true` | 页脚 `session` + 工作目录 |
| `content.reasoning` | **`false`** | 思考过程（推理原文），默认不发 |

配置页「通知内容与规则」里就是这 8 个勾选框，不用改 YAML。

### 用 `.env` 放密钥（推荐）

webhook、签名密钥、SMTP 密码这些不要留在 profile 的 `cordis.patch.yml` 里。放进 `.env`：

| 位置 | 说明 |
|---|---|
| `~/.dsh/dsh-feishu-notify.env` | 插件专用，推荐 |
| `~/.dsh/.env` | 和 DSH 共用（DSH 自己的 `process.loadEnvFile` 也读这里） |
| `DSH_NOTIFY_ENV_FILE=<路径>` | 显式指定一个文件 |
| `<cwd>/.env` | 最后兜底 |

优先级：`process.env` > `DSH_NOTIFY_ENV_FILE` > `~/.dsh/dsh-feishu-notify.env` > `~/.dsh/.env` > `<cwd>/.env`。
变量一律以 `DSH_NOTIFY_` 开头，完整清单见 [.env.example](.env.example)，或从配置页下载 `GET /api/env-template`。

```bash
# ~/.dsh/dsh-feishu-notify.env
DSH_NOTIFY_FEISHU_ENABLED=true
DSH_NOTIFY_FEISHU_WEBHOOKS=https://open.feishu.cn/open-apis/bot/v2/hook/xxxx
DSH_NOTIFY_FEISHU_SECRET=
DSH_NOTIFY_EMAIL_HOST=smtp.qq.com
DSH_NOTIFY_EMAIL_USER=you@qq.com
DSH_NOTIFY_EMAIL_PASS=授权码
DSH_NOTIFY_EMAIL_TO=you@example.com
```

三条行为要知道：

1. **写在 .env 里的字段会接管 YAML**：配置页把它们标成「.env」并锁定，保存时**不会**写回 YAML（所以密钥永远不会落进 patch）。
2. **写了地址就等于启用**：只填 `..._WEBHOOKS` 不必再写 `..._ENABLED=true`；想关掉就显式写 `..._ENABLED=false`。
3. **改完要重启 DSH**（模块和配置都在启动时读取）。配置页「环境变量（.env）」卡片会列出读到的文件与生效的变量名（只有名字，没有值）。

已有配置想一键搬家：

```powershell
node scripts/migrate-to-env.mjs            # 预演，打印会做什么
node scripts/migrate-to-env.mjs --write    # 写 .env 并清空 YAML 里的 webhook/secret
```

### 渠道配置

每个渠道都支持 `enabled` 独立开关：

| 渠道 | 字段 | 说明 |
|---|---|---|
| `feishu` | `webhooks[]`、`secret`、`appId`、`appSecret`、`useAppBot`、`receiveChatIds[]` | 群自定义机器人发消息；填了 `appId`/`appSecret` 并开 `useAppBot` 就改用**应用机器人**发到 `receiveChatIds`（群或单聊），与接收 @ 消息同一身份 |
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
| `actionGraceMs` | `1200` | 「需要你处理」的宽限期：审批 `asked` 后、提问 `tool/call` 后若这么快就有结果（`decided` / `tool/result`），就不推送——避免“其实已经处理完”的假警报。设 `0` 表示立即推送 |
| `notifySubagents` | `false` | 是否也通知子 agent |
| `minDurationMs` | `0` | 短于该毫秒数的轮次不通知 |
| `format` | `card` | `card` 富文本 / `text` 纯文本（各渠道按自己的能力映射） |
| `includeDetails` | `true` | 正文是否带耗时 / 工具次数 / 时间 / `session · 目录`；关掉 = 只留项目、任务、结果、回答 |
| `maxChars` | `0` | 最终回答的截断长度；`0` = 完整展开（硬上限 20000 字） |
| `cardButtons` | `true` | 通知卡片底部是否带按钮（重试 / 继续 / 历史对话 / 新开会话 / 归档）；`false` = 纯通知卡片 |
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

## 已知限制与注意事项

### 覆盖范围

- 只覆盖 `turn/end`（轮次结束）与三类「需要你处理」事件（`approval/asked`、`ask_user_question`、目标 `blocked`）。
- **不覆盖**：物理删除会话、进程崩溃、DSH 自身启动失败；这些情况不会有任何推送。
  会话的「归档 / 恢复」可以在飞书里做（见上文「会话维护」），但**物理删除**没有做——
  DSH 没有把 `session/delete` 暴露给插件，真要删文件只能手工处理，不可恢复。
- 子 agent 的轮次默认不通知（`notifySubagents: false`）；但审批/提问提醒**不受该开关限制**——子 agent 的授权请求同样需要人来点。

### 平台侧

| 平台 | 限制 / 坑 | 建议 |
|---|---|---|
| 飞书 | 机器人开了「自定义关键词」时，消息必须含关键词，否则返回 `19024` | 把 `titlePrefix` 设成你的关键词（它总在标题里） |
| 钉钉 | 「自定义关键词」与「加签」二选一或都开；关键词不匹配返回 `310000` | 关键词模式同样把 `titlePrefix` 设成关键词；加签模式填 `secret` |
| 企业微信 | 同样支持「关键词」，且 markdown 里不能有 emoji 以外的花哨语法 | 关键词模式改 `titlePrefix` |
| 全部 | 插件**不做重试、不做队列、不做限速**（发送失败只记日志） | 高频场景请自行在 `minDurationMs` 上收口，或改用通用 Webhook 走你自己的队列 |
| 全部 | 各平台都有频率限制（钉钉约 20 条/分钟、企业微信约 20 条/分钟、Slack 约 1 条/秒/Webhook） | 具体以各平台文档为准；goal 模式多轮会每轮一条 |

### 隐私与安全

- 消息体包含**最终回答的前 `maxChars` 字**（默认 `0` = 全文）、工作区绝对路径、session id。介意就调小 `maxChars`、关掉 `includeDetails`，或把 `format` 改成 `text`（仍含任务描述与耗时）。
- 会话目录 `~/.dsh/dsh-feishu-notify.chats.json` 只存 chat_id、会话名与会话类型，**不存消息内容**。
- `webhook` / `secret` / `pass` / `botToken` 以**明文**写在 profile 的 `cordis.patch.yml` 里；配置页只会显示「已设置」，不会回显。别把 profile 目录同步到公开位置。
- 配置页的防护只有「回环地址 + 页面令牌」，**不要把 DSH 端口暴露到不可信网络**。

### 开发与升级

- 改 `cordis.patch.yml` 的 `config`：HMR 即时生效，**不用重启**。
- 改插件**源码**、或升级到新版本：**必须重启 DSH**（Node 的 ESM 模块缓存按文件 URL 生效，删行重加也拿不到新代码）。
- 若在已有 patch 行里改插件的 `name`：HMR 会继续用旧模块，需要先删行保存、再加回来。
- 想在不重启的前提下验证新代码：把 `lib` 复制成另一个目录（例如 `lib-verify`）再指向它——URL 变了才会加载新模块。

## 许可证

MIT