# 故障排查 / Troubleshooting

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
- 确认 profile 挂载了 web 宿主（`webServer`）。headless / 纯 CLI profile 不提供 HTTP 服务，属于预期行为。
- 查看插件日志是否写了 `配置页: /plugins/feishu-notify（仅本机）`；若写了 `注册配置页失败: duplicate prefix route`，说明上一次注册没释放，重启 DSH。
- 用了自定义 `uiPrefix` 时路径会变（例如 `/plugins/notify`）。

## 页面能打开，但「保存并生效」报错

| 报错 | 原因 | 处理 |
|---|---|---|
| `当前 profile 没有挂载 config-editor` | profile 未组合 `@deepseek-ai/dsh-config-editor` | 手工编辑 `cordis.patch.yml`，或给 profile 加上该插件 |
| `找不到本插件在当前 profile 的条目` | 条目的 `id` 不是 `feishu-notify` 且包名不含 `feishu-notify` | 把条目 `id` 改回 `feishu-notify` |
| `令牌无效，请刷新页面` | 插件被 HMR 重载后令牌变了 | 刷新页面再保存 |
| `Configuration for "feishu-notify" is overridden by a home patch or command-line overlay` | 更高优先级的 patch（`~/.dsh/cordis.patch.yml` 或 `--patch`）也在配置这个条目 | 去掉上层覆盖，或改到那层配置 |

## 群里收不到消息

1. 看配置页的「最近发送日志」：成功是 `sent -> …(200)`，失败是 `send failed -> …: 原因`。
2. `feishu rejected: code=19001` → webhook 地址不完整。
3. `feishu rejected: code=19021` → 密钥不对（或没填）。
4. `feishu rejected: code=19024` → 机器人开了关键词，消息里没有关键词。
5. `The operation was aborted` → 网络不通或超时，调大 `timeoutMs`。
6. 完全没日志：确认这轮对话真的结束了（`turn/end`），且该结果在 `events` 白名单里。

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

## 卡片里的「最终回答」太长/涉及隐私

- 调小 `maxChars`（最小 40）。
- 或把 `format` 改成 `text`，只发一行摘要（仍包含任务描述与耗时）。

## 我想彻底停用

- 只停推送：把 `webhook` 清空（配置页里删掉地址并保存）。
- 连插件一起卸：`dsh plugin --profile <profile> remove dsh-feishu-notify`，或从 patch 里删掉该条目。