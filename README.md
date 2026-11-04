# dsh-feishu-notify

Send a Feishu (Lark) group-bot message when a [DSH (DeepSeek Harness)](https://github.com/deepseek-ai/deepseek-harness) session finishes a turn — with a built-in web settings page that needs no YAML editing.

[中文说明](README.zh.md) · MIT · Node ≥ 20 · zero runtime dependencies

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

- **Built-in settings page** at `/plugins/feishu-notify` — set the webhook, pick which outcomes notify, send a test card, read the send log. Saves through DSH's `configEditor`, so the profile patch stays valid and hot-reloads (no restart).
- **Turn outcomes, not just success**: `completed` / `error` / `blocked` / `aborted` / `max-tokens` / `interrupted` / `forked`, each with its own emoji, label and card colour.
- **Pings when it needs you**: tool-approval requests (`🔐 等待你确认`), `ask_user_question` prompts (`❓ 等待你回答`, with the question text in the card) and blocked goals (`⛔ 目标受阻`, opt-in). These bypass `minDurationMs` and the subagent filter.
- **Rich card or plain text**: project, task, duration, tool-call count, final answer excerpt, session id.
- **Signed webhooks**: HMAC-SHA256 signing for bots that enable 签名校验.
- **No subagent spam**: child-agent turns are skipped by default.
- **Quiet mode**: `minDurationMs` drops short turns.
- **Fail-safe**: a broken webhook never throws into the agent loop; failures land in the log.

## Install

### From the plugin manager (recommended)

```powershell
# or use the plugin_manager tool / the Plugins page in the GUI
dsh plugin --profile <profile> add dsh-feishu-notify
```

The package ships a `dsh.bundle.patch`, so its entry (`id: feishu-notify`) is inserted into the profile automatically.

### From this repository

```powershell
dsh plugin --profile <profile> add link:D:\path\to\dsh-feishu-notify
```

### Manual patch (no package manager)

Append to `~/.dsh/profiles/<profile>/cordis.patch.yml`:

```yaml
- insert:
    - id: feishu-notify
      name: 'D:\path\to\dsh-feishu-notify\lib\index.js'
```

Any absolute path, file URL, or package name is accepted as `name`.

## Configure

Open the settings page in the running GUI:

```
http://127.0.0.1:<dsh port>/plugins/feishu-notify
```

(Default DSH desktop port is printed in the runtime context; the page only answers loopback requests.)

1. Create a group bot: **Group → Settings → Bots → Add bot → Custom bot**, then copy the webhook URL.
2. Paste it into **Webhook 地址**; add the signing secret if the bot has 签名校验 enabled.
3. Click **发送测试卡片** and check the group.
4. Click **保存并生效** — the config is written to the profile patch and hot-reloaded.

The page also works as read-only health panel when `config-editor` is not mounted (e.g. headless profiles).

### Configuration reference

| Field | Default | Meaning |
|---|---|---|
| `webhook` | `[]` | One or more bot URLs. Empty = idle (page only). |
| `secret` | `''` | Signing key; empty = unsigned. |
| `events` | `[completed, error, blocked]` | Which `turn/end` reasons notify. |
| `notifyApprovals` | `true` | Push `🔐 等待你确认` when a tool needs approval. |
| `notifyUserQuestions` | `true` | Push `❓ 等待你回答` with the question text when the agent calls `ask_user_question`. |
| `notifyGoalBlocked` | `false` | Push `⛔ 目标受阻` when a goal enters `blocked`. |
| `notifySubagents` | `false` | Also notify child-agent turns. |
| `minDurationMs` | `0` | Skip turns shorter than this. |
| `format` | `card` | `card` (interactive) or `text`. |
| `maxChars` | `400` | Final-answer excerpt length in the card. |
| `titlePrefix` | `DSH` | Title fallback when no project name. |
| `timeoutMs` | `8000` | Per-request timeout. |
| `uiPrefix` | `/plugins/feishu-notify` | Settings page route. |
| `logFile` | `''` | Optional log file; the page always shows the in-memory tail. |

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

- Only `turn/end` is covered — session deletion and process crashes are not.
- Feishu custom bots are rate limited to 5 messages/second; goal-mode sessions produce one card per round.
- The card includes the first `maxChars` characters of the final answer and the workspace path.
- If you change the plugin's `name` in an existing patch row, HMR keeps the old module: remove the row, save, then add it back (or restart DSH).
- The settings page has no authentication beyond loopback + page token; do not expose the DSH port to untrusted networks.

## License

MIT