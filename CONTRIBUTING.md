# 贡献指南

欢迎修 bug、加渠道、改文档。这个项目的风格是「**行为要有测试，字段要有文档**」——两条都有工具兜底，不需要靠自觉。

## 环境

| 需要 | 说明 |
|---|---|
| Node ≥ 20 | `node --test` 是唯一的测试框架，没有额外依赖 |
| DSH 桌面版 | 只有真机验证 `webServer` / `configEditor` 才需要 |
| Git | 主仓库在 [Gitee](https://gitee.com/zy230252/dsh-feishu-notify) |

```powershell
git clone https://gitee.com/zy230252/dsh-feishu-notify.git
cd dsh-feishu-notify
npm test          # 不需要 npm install，零运行时依赖
```

> 长连接模式才需要飞书 SDK：`npm i @larksuiteoapi/node-sdk`（可选依赖，测试不依赖它）。

## 目录结构

```
lib/
  index.js           插件入口 apply(ctx, config)：事件监听、投递、路由、长连接
  config.js          渠道描述表 CHANNEL_DEFS + 默认值 + 归一化（**字段真源**）
  notify.js          会话事件 → 中性通知信息
  chats.js           飞书会话目录（群/单聊识别、落盘）
  inbound.js         事件解析、验签、解密、白名单、限流
  inbound-ws.js      长连接（懒加载官方 SDK）
  settings-page.js   配置页（单个文件，纯 HTML/CSS/JS，无构建）
  channels/*.js      每个渠道一个模块：payload + deliver
  env.js             环境变量绑定表 ENV_BINDINGS（**变量真源**）
  persist.js         configEditor 缺失时直接写 patch 的兜底
test/                node --test，按模块划分
docs/                见 [docs/README.md](docs/README.md)
scripts/             诊断/生成/迁移脚本（不是运行必需）
```

## 常用命令

| 命令 | 作用 |
|---|---|
| `npm test` | 跑全部测试（含文档一致性） |
| `npm run test:watch` | 边改边跑 |
| `npm run docs` | 重新生成 `docs/config-reference.md` |
| `node scripts/gen-docs.mjs` | 同上（单独运行） |

## 加一个渠道

1. 在 `lib/config.js` 的 `CHANNEL_DEFS` 里加一条（id / label / docs / note / fields）；
2. 新建 `lib/channels/<id>.js`，导出 `meta`、`configured(channel)`、`deliver(channel, summary, options)`；
3. 在 `lib/channels/index.js` 的 `CHANNELS` 里注册；
4. 需要环境变量的话，在 `lib/env.js` 的 `ENV_BINDINGS` 里加绑定；
5. `npm run docs` 重新生成配置参考，并把新变量补进 `.env.example`（测试会检查）；
6. 在 `test/channels.test.mjs` 里加投递用例（用 `webhookServer()` 起本地 mock，不要打真实平台）。

`deliver()` 的约定：

- 返回 `[{ ok, target, error?, body? }]`，**不要抛错**——投递失败只写日志，不能打断 agent 循环；
- 平台业务码（飞书的 `code`、钉钉的 `errcode`）非 0 要当成失败；
- 消息体由渠道自己渲染，`channels/shared.js` 的 `summarize()` 给的是中性片段。

## 改配置字段

字段真源是 `CHANNEL_DEFS` / `DEFAULTS` / `ENV_BINDINGS`，所以：

- 改了 `DEFAULTS` 的全局键 → 记得在 `scripts/gen-docs.mjs` 的 `GLOBAL_NOTES` 补一句说明（否则文档里会出现「缺说明」，测试会失败）；
- 改了 `inbound` 的键 → 补 `INBOUND_NOTES`；
- 跑 `npm run docs` 让文档跟上。

## 测试约定

- 一律 `node:test` + `node:assert/strict`，不引第三方断言库；
- 网络调用**必须**注入假 `fetch` 或起本地 mock server（`test/helpers.mjs` 的 `webhookServer()`）；
- `test/helpers.mjs` 载入时会把 `DSH_HOME` 指到临时目录并清空 `DSH_NOTIFY_*`，
  **不要**在测试里读真实 `~/.dsh`（历史上因此挂过 21 个用例）；
- 新增文件后记得 `after(closeAllServers)`，否则测试进程会挂住。

## 发布前自检（别把本机数据带上去）

推送前跑这三条，输出为空才推：

```powershell
# 1) 真实 id / 密钥有没有进过任何提交（含历史）
git rev-list --all | ForEach-Object {
  git grep -I -n -E 'cli_[a-z0-9]{14,}|oc_[0-9a-f]{20,}|ou_[0-9a-f]{20,}' $_ --
}

# 2) 本机绝对路径有没有写进文档或测试
git grep -I -n -E '[A-Za-z]:[\\/]{1,2}(Users|home)' -- .

# 3) 有没有 .env / 日志被跟踪
git ls-files | Select-String -Pattern '\.env$|\.log$'
```

这个仓库的 `.gitignore` 已经排除 `.env`、`.env.*`、`*.log`、`tools/sdk/`、`tools/*.exe`；
示例里的路径统一用 `D:\projects\...` 这类中性写法，**不要**把自己的目录结构写进文档或测试。

## 提交与 PR

- 一个提交做一件事；提交信息用 `feat:` / `fix:` / `docs:` / `test:` / `chore:` 前缀；
- 涉及行为变化时，同时更新 `CHANGELOG.md`（按 [Keep a Changelog](https://keepachangelog.com/) 格式，中文即可）和版本号：
  `package.json` 与 `lib/index.js` 的 `VERSION` 必须一致（有用例校验）；
- PR 描述里写清楚「为什么要改」和「怎么验证的」，有实测日志最好；
- 不要提交 `.env`、`notify.log`、`~/.dsh` 下的任何东西（`.gitignore` 已覆盖，别用 `-f` 绕过）。

## 改 UI（配置页）

`lib/settings-page.js` 是**单文件**：一段 CSS、一段 HTML 字符串、一段内联 `<script>`。没有构建步骤，改完刷新即可（生产环境改代码仍需重启 DSH，因为 ESM 按 URL 缓存）。

注意事项：

- 内联脚本是模板字符串，**不要**在里面写 `${...}`（会被当插值）；用字符串拼接；
- 页面只接受回环地址访问，写操作要带 `x-feishu-notify-token`；
- 新增接口时，同步更新 `docs/config-reference.md` 的「HTTP 端点」表（在生成脚本里）。