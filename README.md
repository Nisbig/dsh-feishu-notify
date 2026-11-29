# dsh-feishu-notify

Push a notification when a [DSH (DeepSeek Harness)](https://github.com/deepseek-ai/deepseek-harness) session finishes a turn — to **Feishu**, plus WeCom, DingTalk, Slack, Discord, Telegram, email and any webhook. Ships a web settings page, so no YAML editing.

[![Gitee](https://img.shields.io/badge/Gitee-zy230252%2Fdsh--feishu--notify-c71d23)](https://gitee.com/zy230252/dsh-feishu-notify)
[![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![node](https://img.shields.io/badge/node-%E2%89%A520-339933)](#)
[![tests](https://img.shields.io/badge/tests-node%20--test-2eb67d)](test)

**English** · [中文说明](README.zh.md) · [Docs index](docs/README.md) · [Config reference](docs/config-reference.md) · [Quickstart](docs/quickstart.md) · [Contributing](CONTRIBUTING.md)

## Pick a path first — the two ways cost very different amounts of effort 

| | **A. Notifications only** | **B. Notifications + tap-to-approve** |
|---|---|---|
| What you get | A card in Feishu when a turn ends or fails | Plus: tap **✅ Allow once** to continue, answer questions, route commands by title, send/receive images and files |
| Steps | **2**: add a custom group bot, copy its webhook, paste it | **5**: also create a Feishu **self-built app**, grant 3 scopes, publish it, fill `.env` |
| Time | ~3 minutes | 15–30 minutes (all in the Feishu console) |
| Public URL needed | No | No (long connection) |

> ⚠️ **A custom group bot is one-way** — it can send, but it cannot receive your replies.
> So "tap Allow in Feishu" **requires** B. If you only want notifications, A is enough; don't build an app.

**Notifications only → read "A. Notifications only" below ｜ Want the buttons → [B: build the app](docs/quickstart.md)**

> **Current focus: Feishu.** WeCom / DingTalk / Slack / Discord / Telegram / email / generic webhook all still
> work and are covered by tests, but the docs and the settings page are Feishu-first. To show only Feishu:
>
> ```yaml
> ui:
>   focusChannels: [feishu]   # set to [] to show all eight channels again
> ```
>
> Presentation only — nothing about the behaviour changes.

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

## Features

- **Eight channels, each with its own switch**: Feishu, WeCom, DingTalk (signed), Slack, Discord, Telegram, email (built-in SMTP) and a generic webhook. Enabling one never touches another, and an enabled-but-unconfigured channel is skipped instead of failing the dispatch.
- **Built-in settings page** at `/plugins/feishu-notify` — one card per channel, live test message, send log. Saves through DSH's `configEditor`, so the profile patch stays valid and hot-reloads (no restart).
- **Pick the group or DM** — no more copying `chat_id`s. The 「飞书会话」 card turns targets into removable chips and fills a dropdown split into 单聊 / 群聊; a chat that never talked to the bot is resolved through `im/v1/chats/:chat_id`, and anything else can be pasted by hand. One chat can be tested on its own.
- **Receive mode is a choice, not a config key**: push only / long connection (no public URL) / public URL callback — with the reason and the exact callback URL spelled out.
- **Content detail is a switch**: full or trimmed-to-N-characters answer, and whether to include duration, tool count and workspace path.
- **Approve from Feishu**: tool approvals arrive as a card with **✅ Allow once / ❌ Deny** buttons — one tap and the agent continues, no trip back to the desktop. Replying 「允许 / 拒绝」 works too, and a timeout hands the decision back to the GUI.
- **Turn outcomes, not just success**: `completed` / `error` / `blocked` / `aborted` / `max-tokens` / `interrupted` / `forked`, each with its own emoji, label and card colour.
- **Pings when it needs you**: tool-approval requests (`🔐 等待你确认`), `ask_user_question` prompts (`❓ 等待你回答`, with the question text in the card) and blocked goals (`⛔ 目标受阻`, opt-in). These bypass `minDurationMs` and the subagent filter.
- **Rich card or plain text**: project, task, duration, tool-call count, final answer excerpt, session id.
- **Signed webhooks**: HMAC-SHA256 signing for bots that enable 签名校验.
- **No subagent spam**: child-agent turns are skipped by default.
- **Quiet mode**: `minDurationMs` drops short turns.
- **Optional inbound commands, with control** (off by default): a long connection receives messages (no public URL) and understands `列表` + a number, `@title …`, `@最近 …` to target a specific session. `停止` cancels the current turn, `状态` reports which sessions are running. Four gates ship closed — signature, whitelist, prefix, rate limit — plus `dryRun`. See [docs/inbound.md](docs/inbound.md).
- **Buttons on every notification card**: `重试` (retry) / `继续` (continue) / `历史对话` (pick another session) / `新开会话` (new session form) / `归档` (archive) — so you can drive DSH from Feishu without touching the desktop. Each button is single-use per card.
- **Session housekeeping from Feishu**: `改名 新标题` (rename), `分组 日常` (attach to a workspace), `归档` / `恢复 91f7` (archive / restore, reversible).
- **New-session form card**: choose the title, pick a workspace from a dropdown, or create a new workspace on the fly by typing a name (it is created next to the current project).
- **Attachments both ways**: images and files sent from Feishu are downloaded and their path handed to the session; `npm run send-file` pushes your artifacts back to Feishu.
- **One-command check-up**: `npm run doctor` verifies config, scopes, chat reachability and a real send — it tells you what is missing instead of leaving you with an error code.
- **The link is visible**: the page shows last inbound time, probe status, the last failure text **and
  the last time a session event arrived** — so "no tasks lately" and "the plugin stopped receiving host
  events" no longer look the same. A probe runs every 3 minutes so a dead connection is not silent either.
- **Trim the payload**: reasoning is **not pushed** by default, and prompt / answer / project / tool count / duration / time / session are eight individual toggles.
- **Resilient by default**: sends retry once, a dropped link surfaces in the probe, and a broken notifier only writes a log line.

## Quick start (30 seconds)

```powershell
dsh plugin --profile desktop add dsh-feishu-lark-notify   # install (that is the package name)
npm run doctor --prefix <plugin dir>                       # check-up: says what is missing
```

Add a mount entry to the profile (`name` is the package name), then open `/plugins/feishu-notify` and pick a chat:

```yaml
- insert:
    - id: feishu-notify
      name: 'dsh-feishu-lark-notify'
```

### A. Notifications only: 2 steps

1. Feishu group → group settings → group bots → add bot → **Custom bot** → copy its webhook URL
2. Open `http://127.0.0.1:<dsh port>/plugins/feishu-notify` → the **Feishu** card → paste the webhook → **Send test message** → Save

If the test card arrives, you are done — every finished turn now pushes a card. **No app, no `.env`, no SDK.**

### B. Notifications + two-way: 5 steps

Create the self-built app → grant scopes → publish a version → fill `.env` → pick a chat.
Steps 3–5 in [setup from scratch](docs/quickstart.md) are exactly this extra part.

## Install

**Whichever route you take, the profile must end up with an entry `id: feishu-notify`.**
`dsh plugin add` only puts files into `node_modules`; it does not mount the plugin. Mount it from the
GUI's Plugins page, or add the entry by hand (below).

### From npm (easiest)

```powershell
dsh plugin --profile desktop add dsh-feishu-lark-notify
```

The package is **`dsh-feishu-lark-notify`** (`dsh-feishu-notify` on npm belongs to someone else).
Then mount it in the profile with `name` set to the package name:

```yaml
- insert:
    - id: feishu-notify
      name: 'dsh-feishu-lark-notify'
```

The bundled `cordis.patch.yml` only carries Feishu defaults — the other channels are no longer written
as empty shells.

### From the Discover page (plugin index)

Same package, no CLI. DSH ships no index source, so add this one once:

1. **Plugins → Experimental plugins → Custom plugin indexes** → switch on. A **Discover** tab appears.
2. **Discover → Add index source** → paste:

   ```
   https://nisbig.github.io/dsh-feishu-notify/index.json
   ```

3. Press **Install**; the confirmation must read `dsh-feishu-lark-notify@<version>`.

That replaces the install step only — configuration is identical to the rest of this page.
(If that URL ever fails, the same index also ships inside the npm package:
`https://cdn.jsdelivr.net/npm/dsh-feishu-lark-notify@latest/market/index.json`.)
How the index is built and checked: [install from Discover](docs/install-from-discover.md).

### From a `.tgz` package (offline / air-gapped)

```powershell
dsh plugin --profile desktop add D:\Downloads\dsh-feishu-lark-notify-0.21.0.tgz
```

Then enable it on the Plugins page, or add the entry manually as shown below.

### From a source zip / with repository access

```powershell
# with repository access
git clone https://gitee.com/zy230252/dsh-feishu-notify.git D:\tools\dsh-feishu-notify
# or just unzip the release archive to D:\tools\dsh-feishu-notify
```

Source needs no `npm install` (zero runtime dependencies); long-connection mode additionally wants the
Feishu SDK — see [quickstart](docs/quickstart.md) step 5.

### Manual patch (no package manager)

Append to `~/.dsh/profiles/<profile>/cordis.patch.yml`:

```yaml
- insert:
    - id: feishu-notify
      name: 'D:\path\to\dsh-feishu-notify\lib\index.js'
```

Any absolute path, file URL, or package name is accepted as `name`.

> Three traps (details in [docs/quickstart.md](docs/quickstart.md)): `name` must point at the
> **`lib/index.js` file**, not the directory; with non-ASCII characters or spaces prefer a file URL
> (`%20` for spaces); and a profile may contain only one `id: feishu-notify`. Restart DSH afterwards.

## Configure

Open the settings page in the running GUI:

```
http://127.0.0.1:<dsh port>/plugins/feishu-notify
```

(Default DSH desktop port is printed in the runtime context; the page only answers loopback requests.)

1. Every channel is a card of its own: **tick the switch → fill the URL/credentials → 发送测试消息 → 保存并生效**.
   A channel's switch only affects that channel; an enabled-but-empty channel is skipped
   (`已启用但未配置` in the log) instead of breaking the rest.
2. Per-platform setup (how to obtain each webhook/token) lives in [docs/channels.md](docs/channels.md).

The page also works as read-only health panel when `config-editor` is not mounted (e.g. headless profiles).

### Feishu chats and receive mode

The 「飞书会话」 card answers two questions: **where do notifications go** and **how do replies come back**.

**① Notification target (`receiveChatIds`)** — picked, not typed:

| Source in the list | Where it comes from |
|---|---|
| 单聊 (DM) | Chats recorded from inbound messages, or the type returned by `im/v1/chats/:chat_id`. Feishu has **no** API that lists a bot's DMs |
| 群聊 (group) | `GET /open-apis/im/v1/chats` — the groups the bot belongs to |
| 已配置 (configured) | A `chat_id` already present in `receiveChatIds` / `allowedChatIds` that has never messaged the bot |

The catalogue lives in `~/.dsh/dsh-feishu-notify.chats.json` (chat id, name and kind only — no message content). Tell a DM anything once and it becomes selectable; a pasted `chat_id` works too, and 「给选中的发测试」 sends a real card to the selected chat without saving first.

> Sending to a group the bot was removed from fails with `230002 Bot/User can NOT be out of the chat`; the log names the `chat_id`.

**② Receive mode**

| Option | Meaning |
|---|---|
| 只发通知 | `inbound.enabled: false` — nothing inbound is processed, no long connection held |
| 长连接 | `mode: ws` — the plugin dials Feishu (`WSClient`); **no public URL, no tunnel** (recommended) |
| 公网 URL 回调 | `mode: webhook` — Feishu POSTs to `/plugins/feishu-notify/callback`; needs a public URL plus Encrypt Key / Verification Token |

**③ Whitelist (`allowedChatIds`)** — same picker; 「与推送目标一致」 copies the notification targets. Empty whitelist = every command rejected. The whitelist gates inbound only, never outbound.

**Rate limit (`maxPerMinute`)** — per chat, 60-second sliding window, default **6/min**. Edit it on the page (1–600) or set **`0` for no limit**; saving applies immediately, no restart. It only gates inbound commands, never outbound notifications.

**Groups require an @** — on by default (`requireMentionInGroups: true`). In a group only messages that
mention the bot are handled; mentions of other people are ignored **silently** (no reply, no interruption).
Direct messages never need an @. The bot's own `open_id` is fetched once via `bot/v3/info` at startup;
if that fails it degrades to "any mention counts".

### Multi-task: hand a command to a specific session

When several sessions are open in DSH, a plain message goes to the default one. Three ways to pick another:

**① By title (easiest)**

```
@前端日报 帮我跑测试
```

The title is matched by longest prefix over known titles, so a title containing spaces works and `前端日报`
is not stolen by `日报`; order is exact → startsWith → includes.

- No match → "no session named …" plus a hint to send `列表`
- Several matches → the candidates are listed, you refine it; **it never guesses**
- Don't want to remember titles → `@最近 内容` (also `@上一个` / `@上次` / `@last`) goes to whatever received last

### Sticky target: stop repeating the number

Once you have named a target with @title or a number, **plain messages keep going there**:

`
@前端日报 帮我跑下构建     → remembers 前端日报
再跑一下测试                → still 前端日报
2 换个会话做事              → switches to #2 and sticks to it
放开                        → releases it
`

| Detail | Notes |
|---|---|
| Basis | The session that last received a command (lastRoutedSessionId) |
| Expiry | If it is closed or reclaimed the route falls back automatically |
| Disable | inbound.stickyTarget: false (env DSH_NOTIFY_INBOUND_STICKY=false) |

### Control: stop and status

Feishu is not only an input channel — it can intervene:

```
状态               → which sessions are running or idle, which is the default, which got the last command
停止               → cancel the current turn of the session that last received a command
@前端日报 停止      → cancel just that one
@最近 停止          → cancel the previous target
```

Stop uses the host's `agent.cancel({ kind: 'user' })`, identical to pressing stop in the UI, and only
acts on **running** sessions (a stop command never wakes a dormant one).

### Create a session

You can open a new session from Feishu, without touching the computer:

```
新建                     → open a fresh session
新建 前端日报             → open one and remember the title "前端日报"
新建 实验台 跑一下冒烟     → open it and deliver the first command right away
新建@灵畿 测试 你好        → open it inside the 灵畿 workspace (so it joins that group)
```

Reply: `🆕 已创建「实验台」（#a1b2），第一条指令已投进去`; afterwards `@实验台 …` reaches it directly.

| Detail | Notes |
|---|---|
| Model | Borrowed from a **running** session's `agent.options`, so `{{model}}` is never empty |
| Directory | Defaults to the **anchor session's project directory** (so it joins the same workspace); `@group` uses that workspace's directory |
| Grouping | A group is a workspace, matched by title / folder name / full path; an unknown name returns the list of groups |
| Creating a group | Not possible from the plugin (the host only exposes a client API, no plugin service) — create the workspace in the GUI |
| Title | Really written to the session (`sessionTitle.rename`), not a model guess from the first message |
| Session id | Generated by the plugin as `session-<uuid>` so the host's auto-numbering cannot collide |
| Requires | Host support for `agents.create()`; older hosts reply "not supported" |
| Malformed | Text starting with `新建` that does not parse returns usage instead of being sent to another session |

**② Send `列表` (list) to get numbers**

```
列表
```

The bot replies with **non-archived** sessions, running ones first:

```
可指定的会话（回复「编号 + 内容」即可指定）：
1. dsh接入飞书或邮箱通知（running · 日常）
2. 排查自动压缩失效问题（未运行，会尝试唤醒 · 灵畿）

例：`2 帮我看下构建日志`
```

**③ Reply with the number**

```
2 帮我看下构建日志
```

→ `✅ 已交给「排查自动压缩失效问题」：帮我看下构建日志`. `#2 …` and `1、…` work too.

| Case | Behaviour |
|---|---|
| No number | Goes to **the session you last targeted explicitly** (sticky); with no history it falls back to the page selection / most recent root |
| Number points at a **dormant** session | Woken with `agents.resume` (plus the model that session last used), then delivered |
| Wake-up fails | The host's original error is echoed back — nothing is dropped silently |
| More than 10 minutes since `列表` | Numbers expire; send `列表` again. They are pinned to the order you received, so re-listing beats misdelivering |
| Out of range / session closed | Explicit hint, never delivered to the wrong session |

> The list comes from the on-disk session index (`~/.dsh/storages/session_projcache/sessions`); titles are the
> model-generated session titles. Archived sessions are excluded using
> `archivedSessionIds` from `~/.dsh/storages/workspace.json`.

### Send an image or a file to a session

Drop an image or file into the Feishu chat; the plugin downloads it locally and hands the **path** to the session:

```
📎 已收到一张图片并交给会话
```

The session receives something like:

```
用户从飞书发来一张图片（86 KB），已保存到：C:\Users\you\.dsh\dsh-feishu-notify.inbox\2026-11-07T10-40-12-000Z-abc.png
需要的话用工具打开或分析它。
```

| Item | Notes |
|---|---|
| Saved under | `~/.dsh/dsh-feishu-notify.inbox/` — never inside your project |
| File name | timestamp + original name, sanitised; falls back to an extension when unnamed |
| Size cap | 50 MB, larger is rejected with a reply |
| Rich text (`post`) | Its text segments are joined into a normal command, not treated as an attachment |
| Required scope | **Read message resources** (`im:resource`); a missing scope is reported back, never swallowed |
| Whitelist | Same as text commands; **attachments skip the "prefix required" rule** (an image has nowhere to put it) |

### Logs and link health

`notify.log` **rotates at 5 MB**: the current file is renamed to `notify.log.1` (one historical file) and a
fresh one starts. The page's log panel reads the last 300 lines from memory, so rotation never blanks it.

Under the inbound settings the page shows one status line:

| Shows | Meaning |
|---|---|
| 🟢 最近收到消息：3 分钟前 | The long connection is alive and actually receiving events |
| 🟡 长连接已发起，但还没收到过消息 | Connected but idle — send a message from Feishu to confirm |
| ⚪ 接收已关闭（只发通知） | `inbound.enabled: false` |
| ⚪ 长连接未启动（检查 SDK 是否安装） | Usually `@larksuiteoapi/node-sdk` is missing |
| ⚠️ 最近一次失败（5 分钟前）：… | The last real error, with its source and message |

Previously the log only said "connection started", so a dead link looked identical to a live one. The status is
driven by **when an event last arrived**.

Sends **retry once** after 300 ms, but only for network-ish failures (`ECONNRESET`, `ETIMEDOUT`, `fetch failed`);
"no permission" or "bad argument" errors are never replayed.

### Push a file to Feishu (DSH → Feishu)

The other direction works too: after producing a docx, screenshot or report, send it with one command.

```bash
# to the chat you last talked in (easiest)
node scripts/send-file.mjs report.docx --to-last

# with a caption
node scripts/send-file.mjs shot.png --to-last --text "today's chart"

# a specific chat (repeatable)
node scripts/send-file.mjs report.docx --to oc_xxxxxxxx

# check config and file only, send nothing
node scripts/send-file.mjs report.docx --to-last --dry
```

| Item | Notes |
|---|---|
| What is sent | `.png/.jpg/.jpeg/.webp/.gif/.bmp/.ico` become an **image message** (inline preview), everything else a **file message** |
| Size | 30 MB cap (Feishu's own limit) |
| Order | The caption goes first, then the file; a failed caption does not block the file |
| Target | `--to` > `--to-last` > `DSH_NOTIFY_FEISHU_RECEIVE_CHATS` from `.env` |
| Scope | The same **`im:resource`** used for downloads |
| Config | Same chain as the plugin: env → `~/.dsh/dsh-feishu-notify.env` → `~/.dsh/.env` → `<cwd>/.env` |

> A session can run it directly: ask "send me that report on Feishu" and it will.

### Packaging

```bash
npm run dist
```

Writes three artifacts into `dist/`: `dsh-feishu-lark-notify-<version>.tgz` (for `dsh plugin add`),
`<version>-source.zip` (for people without git), and `SHA256SUMS.txt`.

### Approve from Feishu

Off by default. When enabled, an approval request becomes a card:

```
🔐 等待你批准
工具：pwsh      原因：需要写入工作区
[ ✅ 允许一次 ]  [ ❌ 拒绝 ]
点按钮即可；也可以回复「允许」或「拒绝」。60 秒内有效，超时自动回到电脑上处理。
```

Tapping a button turns the card into a receipt (who decided, what) and the agent continues at once.

| Behaviour | Detail |
|---|---|
| Text fallback | Reply `允许` / `拒绝`; with several pending use `允许 2` to pick one |
| Timeout | 60 s by default, then `next()` hands the decision back to the GUI — the plugin only accelerates, it never blocks the agent |
| Who may tap | Only `interactive.allowFromUsers` (falls back to `inbound.allowedUserIds`); anyone else gets 「你没有权限操作这条审批」 |

> ⚠️ Enabling this hands the "may execute on this machine" decision to the Feishu side: **whoever can tap the button can approve**.
> Put your own `open_id` there and only use it in chats you control. Callbacks use the long connection by default (no public URL);
> if you already run a public callback, set the transport to `webhook` to reuse that endpoint.

**The same switch also covers multiple-choice questions.** When `ask_user_question` supplies options, Feishu gets:

```
❓ 等待你回答 · 发版
走哪条线？

[ staging ]  [ prod ]  [ canary ]

点按钮直接回答；也可以回复编号（1-3）或一段自定义文字。60 秒内有效。
```

| Case | Behaviour |
|---|---|
| Single select, ≤ 5 options | One button per option — tap to answer |
| `multiSelect` | Numbered list in the card; reply `1 3` (or `1,3`) to pick several |
| More than 5 options | Numbered list; reply with the numbers |
| Reply that is not a number | Treated as a **custom answer** (`custom`) |
| More than one question at once | Delegated to the GUI (avoids misaligned answers) |

### Content detail

| Field | Default | Meaning |
|---|---|---|
| `maxChars` | `0` | `0` = send the whole answer (hard cap 20 000 chars); or trim to 4000 / 1500 / 600 / 200 |
| `includeDetails` | `true` | Off = keep project, task, result and answer only; drop duration, tool count, clock time and the `session · cwd` footer |
| `cardButtons` | `true` | Whether notification cards carry the buttons (`重试` / `继续` / `历史对话` / `新开会话` / `归档`); `false` = plain notification card |
| `format` | `card` | `card` (rich) or `text` |

**Reasoning is not pushed by default.** The plugin used to include the `reasoning` / `thinking` text in the
card — long and low-signal. It is now filtered while collecting, and only comes back if you enable
`content.reasoning`.

Finer control lives under `content`:

| Field | Default | Meaning |
|---|---|---|
| `content.prompt` | `true` | Your task description |
| `content.answer` | `true` | Final answer body (trimmed by `maxChars`) |
| `content.project` | `true` | Project name in the title |
| `content.tools` | `true` | Tool call count |
| `content.duration` | `true` | Turn duration |
| `content.time` | `true` | Completion time |
| `content.session` | `true` | Footer `session` + working directory |
| `content.reasoning` | **`false`** | The reasoning text itself |

These are the eight checkboxes in the settings page — no YAML editing needed.

### Keep secrets in `.env`

Webhooks, signing keys and SMTP passwords do not belong in the profile's `cordis.patch.yml`. Put them in `.env`:

| Location | Notes |
|---|---|
| `~/.dsh/dsh-feishu-notify.env` | plugin-specific, recommended |
| `~/.dsh/.env` | shared with DSH (its own `process.loadEnvFile` reads it too) |
| `DSH_NOTIFY_ENV_FILE=<path>` | explicit file |
| `<cwd>/.env` | last resort |

Precedence: `process.env` > `DSH_NOTIFY_ENV_FILE` > `~/.dsh/dsh-feishu-notify.env` > `~/.dsh/.env` > `<cwd>/.env`.
Every variable starts with `DSH_NOTIFY_`; see [.env.example](.env.example) or fetch `GET /api/env-template` from the settings page.

```bash
# ~/.dsh/dsh-feishu-notify.env
DSH_NOTIFY_FEISHU_ENABLED=true
DSH_NOTIFY_FEISHU_WEBHOOKS=https://open.feishu.cn/open-apis/bot/v2/hook/xxxx
DSH_NOTIFY_FEISHU_SECRET=
DSH_NOTIFY_EMAIL_HOST=smtp.qq.com
DSH_NOTIFY_EMAIL_USER=you@qq.com
DSH_NOTIFY_EMAIL_PASS=app-password
DSH_NOTIFY_EMAIL_TO=you@example.com
```

Three behaviours worth knowing:

1. **Env wins over YAML, and env-owned fields are locked** in the settings page. Saving never writes them back, so secrets cannot leak into the patch.
2. **Providing an address enables the channel** — `..._WEBHOOKS` alone is enough; write `..._ENABLED=false` to opt out.
3. **Restart DSH after editing** (modules and config are read at boot). The “环境变量（.env）” card lists which files were found and which variables are active — names only, never values.

Migrate an existing setup in one command:

```powershell
node scripts/migrate-to-env.mjs            # dry run
node scripts/migrate-to-env.mjs --write    # writes .env and blanks webhook/secret in the patch
```

### Channels

| Channel | Fields | Notes |
|---|---|---|
| `feishu` | `webhooks[]`, `secret`, `appId`, `appSecret`, `useAppBot`, `receiveChatIds[]` | Group bot webhook; with `appId`/`appSecret` and `useAppBot` the **application bot** sends to `receiveChatIds` (group or DM), the same identity that receives `@` mentions |
| `wecom` | `webhooks[]` | WeCom group bot (markdown) |
| `dingtalk` | `webhooks[]`, `secret` | DingTalk custom bot, signed automatically |
| `slack` | `webhooks[]` | Slack Incoming Webhook (blocks + coloured attachment) |
| `discord` | `webhooks[]` | Discord webhook (embed) |
| `telegram` | `botToken`, `chatIds[]` | Bot API `sendMessage`, multiple chats |
| `email` | `host`, `port`, `secure`, `user`, `pass`, `to[]` | Built-in SMTP client; `pass` is an app password |
| `webhook` | `webhooks[]`, `secret` | Generic JSON POST; `secret` goes in `X-Feishu-Notify-Secret` |

Each one takes `enabled: true|false`. Old 0.1–0.2 profiles with a top-level `webhook`/`secret`
keep working — they are read as the Feishu channel.

```yaml
channels:
  feishu: { enabled: true, webhooks: ['https://open.feishu.cn/open-apis/bot/v2/hook/xxx'], secret: '' }
  dingtalk: { enabled: true, webhooks: ['https://oapi.dingtalk.com/robot/send?access_token=xxx'], secret: 'SECxxx' }
  email: { enabled: true, host: smtp.qq.com, port: 465, secure: true, user: you@qq.com, pass: app-password, to: [you@example.com] }
```

### Global settings

| Field | Default | Meaning |
|---|---|---|
| `events` | `[completed, error, blocked]` | Which `turn/end` reasons notify. |
| `notifyApprovals` | `true` | Push `🔐 等待你确认` when a tool needs approval. |
| `notifyUserQuestions` | `true` | Push `❓ 等待你回答` with the question text when the agent calls `ask_user_question`. |
| `notifyGoalBlocked` | `false` | Push `⛔ 目标受阻` when a goal enters `blocked`. |
| `actionGraceMs` | `1200` | Grace window for “needs you” pings: if an approval is `decided` (or a question's `tool/result` lands) within this many ms, nothing is sent — no “waiting for you” card for something already handled. `0` sends immediately. |
| `notifySubagents` | `false` | Also notify child-agent turns. |
| `minDurationMs` | `0` | Skip turns shorter than this. |
| `format` | `card` | `card` (rich) or `text`; each channel maps it to its own format. |
| `includeDetails` | `true` | Include duration / tool count / clock time / `session · cwd`; off keeps only project, task, result and answer. |
| `maxChars` | `0` | Final-answer trim length; `0` = whole answer (hard cap 20 000 chars). |
| `titlePrefix` | `DSH` | Title fallback when no project name. |

## How it works

- A cordis plugin listens to `session/event` and acts on `turn/end`. `reason.kind` selects the outcome style.
- Turn facts come from `turn/start`, `user/message`, `assistant/message`, `tool/call`, and `working-directory/change` (falling back to `session.header.cwd`).
- Root-session detection uses `ctx.get('agents').roots()`; only those notify unless `notifySubagents` is on.
- Delivery uses `fetch` with an `AbortController` timeout; Feishu business error codes (`code !== 0`) are treated as failures.
- The settings page is registered as a prefix route on `ctx.get('webServer')`; writes need a per-instance token (embedded in the page) plus a loopback peer address.
- Saving calls `ctx.get('configEditor').edit(entry, …)`, which validates the next config, preserves YAML comments and `!!js` expressions, and applies the change through HMR.

## Development

```powershell
npm test          # node --test: config, messages, plugin behaviour, settings API
```

Layout:

```
lib/index.js         host plugin: turn/end listener, delivery, HTTP routes
lib/notify.js        message rendering + Feishu posting (pure, unit-tested)
lib/config.js        defaults, normalization, editable-field whitelist
lib/settings-page.js self-contained HTML/CSS/JS for the settings page
cordis.patch.yml     bundle patch (inserts the plugin row)
test/                node:test suites + mock webhook helpers
```

Integration tests spin a real loopback HTTP server as a stand-in for the Feishu endpoint, so no network or credentials are needed.

## Upgrade compatibility

DSH upgrades replace host internals. These are the host APIs this plugin touches and
what happens if one changes:

| Host API | Symptom after an upgrade | What the plugin does |
|---|---|---|
| `session/event` → `turn/end` payload | notifications stop silently (worst case) | accepts `reason.kind` **and** `reason.type`; unknown reasons get a fallback style |
| `session.header.cwd` | card loses the project name | three-level fallback, then `fs.processPath()` |
| `agents.get` / `agents.roots` | subagent filter misfires | treats a missing service as “root session”, so notifications still go out |
| `webServer.register` | settings page 404 | logs the failure; delivery is unaffected |
| `configEditor.edit` | “Save” breaks | **falls back** to an atomic write of `cordis.patch.yml` |

Every mount logs a one-line self-check, which is the fastest way to diagnose an upgrade:

```
compat: {"plugin":"0.1.1","node":"v24.21.0","listens":"session/event → turn/end",
         "services":{"webServer":true,"configEditor":true,"profileContext":true,...},
         "saveMode":"config-editor","patchPath":"C:\\Users\\...\\cordis.patch.yml"}
```

The settings page shows the same summary under the Save card. `saveMode: patch-file`
means the fallback writer is in use — still functional, but worth a look after an upgrade.

## Notes and limits

### Scope

- Covers `turn/end` plus the three “needs you” events (`approval/asked`, `ask_user_question`, goal `blocked`).
- **Not covered**: session deletion, process crashes, DSH failing to start — none of those produce a ping.
- Child-agent turns are skipped by default (`notifySubagents: false`), but approval/question pings **ignore** that switch: a subagent still needs a human.

### Per-platform gotchas

| Platform | Limit / trap | What to do |
|---|---|---|
| Feishu | A bot with 自定义关键词 only accepts messages containing the keyword (`19024` otherwise) | Set `titlePrefix` to that keyword — it always appears in the title |
| DingTalk | Keyword or signature (`310000` on mismatch) | Keyword mode: put it in `titlePrefix`. Signature mode: fill `secret` |
| WeCom | Keyword whitelist works the same way | Same `titlePrefix` trick |
| All | The plugin **does not retry, queue or throttle** — a failed send is just logged | Use `minDurationMs`, or point the generic webhook at your own queue |
| All | Every platform rate limits (DingTalk ≈20/min, WeCom ≈20/min, Slack ≈1/s per webhook) | Check each platform's docs; goal-mode sessions emit one message per round |

### Privacy and security

- Messages contain the **final answer** (`maxChars: 0` means all of it), the absolute workspace path and the session id. Lower `maxChars`, turn `includeDetails` off, or switch to `format: text` if that is too much.
- The chat catalogue `~/.dsh/dsh-feishu-notify.chats.json` stores chat ids, names and kinds — **never message content**.
- `webhook` / `secret` / `pass` / `botToken` are stored **in plaintext** in the profile's `cordis.patch.yml`. The settings page only ever shows “已设置” and never echoes them. Do not sync the profile directory anywhere public.
- The settings page is protected only by loopback + a per-instance token; **do not expose the DSH port to untrusted networks**.

### Development and upgrades

- Changing `config` in `cordis.patch.yml` hot-reloads; **no restart**.
- Changing plugin **source**, or upgrading to a new version, **requires restarting DSH** (Node's ESM cache is keyed by file URL — removing and re-adding the row is not enough).
- Renaming the plugin inside an existing patch row also keeps the old module alive: remove the row, save, then add it back.
- To try new code without a restart, copy `lib` to another directory (e.g. `lib-verify`) and point the row at it — a new URL means a fresh module.

## License

MIT