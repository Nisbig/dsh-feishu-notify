# 从零配置（把项目拉下来之后照这个做）

目标：**在飞书里收到 DSH 的任务完成提示**，可选再做到「在飞书里发消息让 DSH 干活」。
全程只改两处：profile 里的一个 YAML 条目、和一个 `.env` 文件。

> 只想要「发通知」的话，第 5 步的 SDK 可以完全跳过，5 分钟能跑通。
> 想「双向对话」用长连接，也不需要公网地址、不用开隧道。

---

## 先确认你要走哪条路

| 你想要的 | 走到哪一步就停 |
|---|---|
| **只要通知**：每轮跑完推一张卡 | 第 **0–2** 步，然后直接跳到 **第 6 步**，在「飞书」卡片里填**群自定义机器人的 Webhook**。**第 3、4、5 步全部跳过** —— 不用建应用、不用写 `.env`、不用装 SDK |
| **还要双向**：在飞书里点「允许/拒绝」、答选择题、发指令 | 按顺序走完 0–9 步。第 **3** 步（建自建应用）、第 **5** 步（装 SDK）是这条路必需的 |

两条路的区别只有一件事：**群自定义机器人是单向的**，它发得出、收不到。所以任何"你在飞书里回一句话"的能力，都要求第 3 步那个自建应用。

## 0. 先确认环境

| 需要 | 说明 |
|---|---|
| DSH 桌面版 | 能打开 GUI（配置页就跑在它的本地 web 服务上） |
| Node ≥ 20 | DSH 自带运行时，一般不用单独装 |
| 飞书账号 | 能进 [开放平台](https://open.feishu.cn/app) 创建「企业自建应用」（个人版飞书也可以） |

---

## 1. 拿到代码

**方式 A：从 npm 装（推荐，不用管源码）**

```powershell
dsh plugin --profile desktop add dsh-feishu-lark-notify
```

包名是 **`dsh-feishu-lark-notify`**（npm 上 `dsh-feishu-notify` 已被别人占用，
本仓库早期的包名也是后者，别装错）。装完直接跳到第 2 节的「方式 B」，把挂载条目加上。

**方式 B：从仓库拖源码**

```powershell
git clone <仓库地址> dsh-feishu-notify
```

放在**任意目录**，但**不要**放进 `~/.dsh/profiles/` 里面（profile 目录会被 DSH 改写）。

---

## 2. 挂到 DSH 的 profile

先找到你的 profile 名（默认 `desktop`）：

```powershell
dir $HOME\.dsh\profiles
```

### 方式 A：插件管理器

```powershell
dsh plugin --profile desktop add link:D:\tools\dsh-feishu-notify
```

### 方式 B：手工改 patch（最通用，推荐排查时用）

在 `~/.dsh/profiles/desktop/cordis.patch.yml` **末尾**追加：

```yaml
- insert:
    - id: feishu-notify
      name: 'D:\tools\dsh-feishu-notify\lib\index.js'
```

三个必须注意的点：

1. `name` 要指向 **`lib/index.js` 这个文件**，不是插件目录。
2. 路径里有**中文或空格**时，用 file URL 更保险（空格写 `%20`，中文按 UTF-8 百分号编码）：
   ```yaml
   name: 'file:///D:/my%20tools/dsh-feishu-notify/lib/index.js'
   ```
3. 同一个 profile 里**只能有一条** `id: feishu-notify`，重复会挂两个实例、通知发两遍。

改完**重启 DSH**（源码按文件 URL 缓存，改路径/换版本都必须重启）。

---

## 3. 在飞书开放平台建一个自建应用（一次性，约 5 分钟）

1. 打开 <https://open.feishu.cn/app> → **创建企业自建应用**。
2. 左侧「添加应用能力」→ 开启 **机器人**。
3. 「权限管理」→ 至少勾这些：

   | 权限 | 用途 |
   |---|---|
   | `im:message` | 接收消息（双向模式必需） |
   | `im:message:send_as_bot` | 以机器人身份发消息（应用机器人模式必需） |
   | `im:message.group_at_msg:readonly` | 可选：接收**群里 @机器人**的消息（只私聊可不加） |
   | `im:chat:readonly` | 可选：配置页列出「机器人所在的群」 |

   ⚠️ 权限勾完必须**创建版本 → 发布**，否则不生效（会看到 `code=99991672`）。
4. 「事件与回调」→ **订阅方式选「使用长连接接收事件」**（不要选「发送至开发者服务器」）。
5. 「事件与回调」→ 添加事件 **`im.message.receive_v1`**（接收消息）。
6. **想用「在飞书里直接批准」的按钮，还要再订阅一个事件**：添加 **`card.action.trigger`**
   （中文界面可能显示为「卡片回传交互」/「卡片按钮点击」），订阅方式同样是长连接。
   **这是个独立订阅**，很多人以为加了 `im.message.receive_v1` 就够了——结果卡片能收到、按钮点下去
   飞书返回 `200671`，日志里却没有 `[ws] 卡片动作` 这一行。
7. 「凭证与基础信息」→ 抄下 **App ID**（`cli_` 开头）和 **App Secret**。

> 只用「发通知」的话，第 4–6 步可以先跳过；但要记住：**群自定义机器人 webhook 是单向的**，收不到任何消息。
>
> 第 6 步没配也能用：审批卡片上写了「也可以回复『允许』/『拒绝』」，走的是第 5 步那条消息订阅，
> 实测同秒内生效。按钮只是更顺手。

---

## 4. 把密钥写进 `.env`（不要写进 YAML）

新建 `~/.dsh/dsh-feishu-notify.env`：

```bash
DSH_NOTIFY_FEISHU_ENABLED=true
DSH_NOTIFY_FEISHU_USE_APP_BOT=true
DSH_NOTIFY_FEISHU_APP_ID=cli_xxxxxxxx
DSH_NOTIFY_FEISHU_APP_SECRET=xxxxxxxxxxxxxxxx

# 可选：接收指令（双向）。先开着 dryRun 看解析对不对，再关。
DSH_NOTIFY_INBOUND_ENABLED=true
DSH_NOTIFY_INBOUND_MODE=ws
DSH_NOTIFY_INBOUND_DRY_RUN=true
# 白名单：不填就拒绝一切指令
DSH_NOTIFY_INBOUND_ALLOWED_CHATS=oc_xxxxxxxx
```

规则（很重要）：

- 环境变量**优先于** YAML；被它接管的字段在配置页会显示 `.env` 徽标并锁定，保存时不会写回 YAML —— 所以**密钥永远不会落进 patch 文件**。
- 想用群自定义机器人 webhook 发消息（不是应用机器人），就写 `DSH_NOTIFY_FEISHU_WEBHOOKS=https://open.feishu.cn/open-apis/bot/v2/hook/xxx` 并把 `USE_APP_BOT` 去掉。
- 完整变量清单：页面上「下载 .env 模板」，或看 [.env.example](../.env.example)。
- 改完 `.env` 要**重启 DSH**。

---

## 5. 只有「长连接接收」需要：装飞书 SDK

飞书官方 SDK 是**可选依赖**，没装也不影响发通知和公网回调。

```powershell
cd D:\tools\dsh-feishu-notify
npm i @larksuiteoapi/node-sdk
```

（或者沿用仓库里的独立目录：`pnpm --dir tools/sdk add @larksuiteoapi/node-sdk --registry https://registry.npmmirror.com`）

两种路径插件都会自动找，找不到时日志会直接告诉你缺什么、怎么装。

---

## 6. 打开配置页

DSH GUI **每次启动端口都会变**。在 GUI 里打开插件页，或者按下面这个规律试：

```
http://127.0.0.1:<当前端口>/plugins/feishu-notify
```

页面里按顺序做四件事：

1. **① 通知发到哪个会话** —— 先在飞书里**私聊机器人发一句话**（飞书没有「列出全部私聊」的接口，只有聊过的会话才会被插件记住），然后点「刷新列表」，把那个「单聊」加进来。
2. **② 接收方式** —— 只发通知 / 长连接 / 公网 URL 回调，三选一。
3. **③ 允许哪些会话下指令** —— 点「与推送目标一致」最省事；留空 = 拒绝所有指令。
4. 点 **保存并生效**，再点 **给选中的发测试**。

---

## 7. 配完先跑一次体检（强烈建议）

配置错的时候，飞书那边的表现都一样：**发消息没反应**，或者只有一个 `99991672`。先让脚本把问题指出来：

```powershell
node scripts/doctor.mjs          # 只读检查，不发任何消息
node scripts/doctor.mjs --send   # 额外真发一条，确认「能发出去」
npm run doctor                   # 等价于第一种
```

它会逐项告诉你：

```
✅ 飞书渠道已启用
✅ App ID / App Secret 已提供
✅ 能拿到 tenant_access_token
✅ 机器人身份：DeepSeek
✅ 能读会话目录（0 个群）
✅ 会话可达：oc_xxx（单聊）
✅ 接收指令已开（长连接）
✅ 长连接 SDK 已安装
❌ 缺权限：需要去开放平台勾 …（有错误码会翻译成人话）
⚠️ 按钮回调要人工确认：card.action.trigger 必须单独订阅
```

会话配置它会同时读 `.env` 和 **profile patch**——因为在配置页里点选的会话是写进 patch 的。

> 有两件是 API 查不出来的，脚本会固定提醒：**卡片回调 `card.action.trigger`** 和
> **消息事件 `im.message.receive_v1`** 必须在开放平台手工订阅。

---

## 8. 怎么确认真的成了

| 检查点 | 期望看到 |
|---|---|
| 页面「最近发送日志」 | `chat-test 已发送 -> oc_xxx`、`message_id=om_xxx` |
| `<插件目录>/notify.log`（如果配了 `logFile`） | `feishu-notify 0.25.0 ready`、`配置页: /plugins/feishu-notify`、`长连接：已发起连接`、`限流：每个会话每分钟 6 条` |
| 飞书 | 收到一张卡片 |
| 双向模式 | 私聊机器人发一句话 → DSH 会话里出现这条指令，日志有 `ws：已提交指令到会话 session-xxx` |
| 页面「链路状态」那一行 | `🟢 最近收到消息：刚刚` —— 说明长连接真的在收事件（不是只有「已发起」） |
| 配置页「发一张测试审批卡」 | 卡片到、点「允许」、页面显示 `✅ 链路通：飞书点了「允许」` |
| 配置页「发一张问题卡」/「发一张多选测试卡」 | 选项能点、多选能提交，页面回显你选的内容 |
| 给机器人发一张图片 | 回 `📎 已收到一张图片并交给会话`，会话里出现本地路径 |
| 反方向 | `node scripts/send-file.mjs 任意文件 --to-last` → 飞书收到文字 + 文件 |

---

## 9. 日常用法速查

在飞书私聊里发：

| 发什么 | 效果 |
|---|---|
| `你好` | 交给默认会话（配置页选的那个；没选就最近一个） |
| `@前端日报 你好` | 按**会话标题**交给它（最长前缀匹配，标题带空格也行） |
| `@最近 你好` | 交给**上次收到指令**的会话（也认 `@上一个` / `@last`） |
| `列表` | 回一份编号清单（未归档会话，运行中的在前） |
| `2 你好` | 交给编号 2（清单 10 分钟内有效） |
| `状态` | 各会话在跑还是空闲、默认是哪个、最近收到指令的是哪个 |
| `停止` | 中断「最近一次收到指令」那个会话的当前轮 |
| `@前端日报 停止` | 只停那一个（`@最近 停止` 停上次那个） |
| `帮助` | 回这份用法说明 |
| 发图片 / 文件 | 下载到 `~/.dsh/dsh-feishu-notify.inbox/`，把路径交给会话 |
| 回「允许」/「拒绝」 | 审批（也可以点卡片按钮） |
| 回 `1` / `1 3` / 一段文字 | 回答提问（多选也可以直接在卡片里选完提交） |

反方向（DSH → 飞书），在会话里或终端跑：

```bash
node scripts/send-file.mjs 报告.docx --to-last          # 发给最近聊过的会话
node scripts/send-file.mjs 截图.png --to-last --text "报表"
```

---

## 10. 打包给别人

```bash
npm run dist
```

产出在 `dist/`：

| 文件 | 给谁 |
|---|---|
| `dsh-feishu-lark-notify-<版本>.tgz` | 用 `dsh plugin add <tgz>` 安装的人 |
| `dsh-feishu-lark-notify-<版本>-source.zip` | 不想用 git 的人 |
| `SHA256SUMS.txt` | 校验下载的文件 |

---

## 11. 常见错误对照表

| 现象 | 原因 / 修法 |
|---|---|
| 配置页 404 | 插件没挂上：`name` 路径写错、`id` 重复、或者改完没重启 DSH |
| 页面能开但字段发灰 | 那个字段被 `.env` 接管了，去 `.env` 改 |
| `code=230002 Bot/User can NOT be out of the chat` | 机器人被移出群了；换私聊或重新拉进群 |
| `code=19024` | 用的是群自定义机器人且开了「自定义关键词」；把 `titlePrefix` 设成那个关键词 |
| `code=99991672` / `41050` | 应用缺权限，或者权限勾了但**没发布版本** |
| 长连接收不到事件 | 订阅方式没选「长连接」，或 `im.message.receive_v1` 没加，或 SDK 没装 |
| 填了 id 还是发不出去 | 要填 `chat_id`（`oc_` 开头），不是 `open_id`（`ou_` 开头） |
| 通知一条都没发 | 渠道 `enabled` 没开；或 `events` 里没勾 `completed`；看日志里的 `已启用但未配置` |
| 发图回「缺少 im:resource 权限」 | 开放平台加「获取消息中的资源」，**发布版本**后重试 |
| 上传文件失败 `code=99991672` | 同上（上传和下载共用一个权限） |
| `@标题` 回「没找到叫…的会话」 | 标题要用 DSH 侧栏显示的那个；先发「列表」看一眼；也可以用 `@最近` |
| 多选卡片点了「提交」没反应 | 看日志里 `问答（表单）：… form={...}`，把那段发给维护者（字段名可能要适配） |
| 唤醒休眠会话失败 `{{model}}` | 该会话没有模型记录；先在 DSH 里打开它一次，再发指令 |

---

## 12. 安全与提交注意事项

- **不要**把 `~/.dsh/dsh-feishu-notify.env`、profile 的 `cordis.patch.yml`、`notify.log` 提交到 git —— 里面有密钥和你自己的 `chat_id`（仓库的 `.gitignore` 已经排除了 `.env*`、`*.log`）。
- `~/.dsh/dsh-feishu-notify.chats.json` 只存会话 id、名字、类型，不含消息内容，但它属于**本机数据**，同样别上传。
- 配置页只接受**回环地址**访问；不要把 DSH 端口暴露到不可信网络（页面能改全部配置）。
- 直发模式（`requirePrefix: false`）+ 白名单里只有你自己的情况下，任何一句话都会被执行；先开 `dryRun` 跑通再关。