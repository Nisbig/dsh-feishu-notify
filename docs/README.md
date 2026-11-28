# 文档索引

按「我现在想干什么」选一篇。

| 我想… | 看这篇 |
|---|---|
| 第一次装、想尽快收到一条通知 | [从零配置（quickstart）](quickstart.md) |
| 不想敲命令，想在插件页点两下装 | [从「发现」页安装](install-from-discover.md) |
| 想自己托管索引（改索引不发版） | [自己托管插件索引](hosting-the-index.md) |
| **装完发现没反应，想知道到底缺什么** | 先跑 `npm run doctor`，再查 [排错](troubleshooting.md) |
| 查某个字段 / 环境变量到底叫什么、默认值多少 | [配置项参考](config-reference.md)（**自动生成**，与代码同步） |
| 各平台怎么拿 webhook / token | [渠道接入](channels.md) |
| 在飞书里发指令让 DSH 干活（双向） | [接收指令的设计与安全边界](inbound.md) |
| 飞书机器人建好后连不通 | [排错](troubleshooting.md) |
| 只想看飞书自建应用那一段 | [飞书机器人](feishu-bot.md) |
| 想改代码 / 加渠道 / 提 PR | [贡献指南](../CONTRIBUTING.md) |
| 报告安全问题 | [安全策略](../SECURITY.md) |

## 三个必须先想清楚的选择

1. **发通知 vs 双向对话**
   群自定义机器人 webhook 是**单向**的；要收消息必须建「企业自建应用」，并选长连接或公网回调。

2. **群聊 vs 单聊**
   推送目标在配置页里点选。飞书没有「列出机器人全部私聊」的接口，所以**先私聊机器人说一句话**，
   那个会话才会出现在列表里。

3. **完整内容 vs 省略**
   `maxChars` 控制回答长度（`0` = 全文），`includeDetails` 控制要不要带耗时 / 工具次数 / 目录。

## 文档怎么保证不撒谎

- `docs/config-reference.md` 由 `scripts/gen-docs.mjs` 从 `lib/config.js` 与 `lib/env.js` 生成；
  `test/docs.test.mjs` 会断言它与代码**逐字一致**，字段或环境变量一改，测试立刻失败。
- 同一套测试还会检查：每个字段都有中文说明、`.env.example` 覆盖全部 `DSH_NOTIFY_*` 变量、
  文档里的相对链接都能落到真实文件。
- 所以「文档过期」在这里是一个**测试失败**，不是靠自觉。

改完代码后跑一次：

```powershell
npm run docs     # 重新生成 docs/config-reference.md
npm test         # 顺手校验文档是否同步
```