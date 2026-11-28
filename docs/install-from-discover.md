# 从「发现」页安装（插件索引）

不想记 `dsh plugin --profile … add …`，也不想手改 profile？DSH 的**插件索引**就是给这条路准备的：
一个 JSON 文件，DSH 读它，把可装的插件画成卡片，你点「安装」。

这一步只是换一种装法。装完之后该配的还是要配——接着看 [从零配置](quickstart.md) 或直接打开
`/plugins/feishu-notify` 配置页。

---

## 三步装完

1. 打开 **插件** 页 → **实验性插件** 下找到 **自定义插件索引** → 打开开关。
   开关一开，**已安装** 旁边会出现 **发现** 标签页。
2. 进 **发现** → **添加索引源** → 粘贴下面的地址。
3. 卡片上点 **安装**，确认框里应该显示 `dsh-feishu-lark-notify@<版本>`。

| 索引地址 | 什么时候用 |
|---|---|
| `https://nisbig.github.io/dsh-feishu-notify/index.json` | **用这个**：GitHub Pages，改索引不用发版 |
| `https://cdn.jsdelivr.net/npm/dsh-feishu-lark-notify@latest/market/index.json` | 备用：同一份索引也随 npm 包发布 |
| `https://unpkg.com/dsh-feishu-lark-notify@latest/market/index.json` | 再备用：同样从 npm 包取 |

索引源属于当前 profile，换 profile 要再加一次。DSH **不内置任何索引源**，所以第一次一定是手动加。

## 想自己托管索引时，主机只有一个硬要求

DSH 对索引地址的要求是：**`http(s)`、返回 2xx、且不经过重定向**（重定向会被直接拒绝，
不会跟到最终地址）。满足这条的静态主机都行，不限于某一家：

| 主机 | 能不能用 | 说明 |
|---|---|---|
| jsDelivr / unpkg（从 npm 包取） | ✅ 200 直出 | 零运维；索引更新要跟一次 npm 发版 |
| GitHub Pages / GitLab Pages | ✅ 200 直出 | 索引可以独立于发版更新；国内访问 github.io 偏慢 |
| 对象存储（OSS / COS / 七牛）公开读 + 默认域名 | ✅ 200 直出 | 国内快；按量几块钱一个月 |
| **Gitee 仓库 raw** | ❌ | `gitee.com/<u>/<r>/raw/<branch>/<file>` 返回 **302** 跳到
  `raw.giteeusercontent.com/…?signature=…`，签名每次不同、无法作为固定地址配置 |
| 任何带重定向的 CDN / 短链 | ❌ | 同理被拒 |

所以 Gitee 适合放源码，不适合当索引主机——**不是 GitHub 专属，是"不重定向"专属**。

## 这个索引里有什么

索引文件本身在仓库的 `market/index.json`，由 `market/sources.json` 加 npm registry 生成：

- 只列**未弃用、且声明了 `dsh.bundle`** 的版本（所以 `0.0.0-stage` 和已弃用的 `0.28.1` 不在里面）；
- 每个版本带精确的 `publishTimestamp`（Unix 秒）和 `source.type = npm`；
- 装了 `engines.dsh` 的版本会带上兼容范围，DSH 安装前会再检查一次；
- 图标是相对路径 `icons/feishu.svg`，按索引 URL 解析。

改完 `market/sources.json` 之后：

```powershell
npm run market:gen      # 重新生成 market/index.json
npm run market:check    # 用 DSH 自带的校验器验一遍
```

`market:check` 在本机装了 DSH 时会直接调用 DSH 的
`@deepseek-ai/dsh-plugin-market-index`——和「发现」页用的是同一份规则，通过了就是真能装。
在 CI 里（没有 DSH）它会自动跳过语义层，只跑结构检查。

> 注意：Desktop 的 DSH 装在 `app.asar` 里，普通 `node` 读不了。
> 本机手动跑语义层时用 Electron 当 node：
>
> ```powershell
> $env:ELECTRON_RUN_AS_NODE = '1'
> & $env:DSH_NODE_EXECUTABLE scripts/validate-market.mjs
> ```

## 安全边界

索引是第三方内容。DSH 只校验**格式**，不校验里面的名字、作者、图标和来源声明，
也不校验版本号与包是否真的一致。所以：

- 只添加你信任的索引源；
- 安装前看一眼确认框里的来源（这里应该是 npm 上的 `dsh-feishu-lark-notify`）；
- 索引走 `http:` 时，网络路径上的任何人都能改它——用 `https:`。

## 装不上时先看这三条

| 现象 | 原因 |
|---|---|
| 插件页没有「发现」标签 | 「自定义插件索引」这个实验性开关没开 |
| 「添加索引源」报错 | URL 必须是 `http(s)`，且不能带用户名、密码或 `#` 片段；同一 URL 不能加两次 |
| 索引源下面显示一串错误 | 索引被拒了，原因后面跟着 JSON 路径（例如 `$.plugins[0].versions[0].publishTimestamp`），多半是时间戳不是整数秒 |
| 卡片显示「无兼容版本」 | 该版本 `engines.dsh` 与当前 DSH 版本不匹配；退回去用 `dsh plugin add` 装旧版本，或升级 DSH |

更完整的排错在 [故障排查](troubleshooting.md)。