# 自己托管插件索引

> **当前线上用的是方案 B（GitHub Pages）**：
> `https://nisbig.github.io/dsh-feishu-notify/index.json` —— 由 `.github/workflows/pages.yml`
> 在 `market/**` 变更时自动部署，改索引不用发 npm 版本。
> 同一份索引也随 npm 包发布，作为备用地址。

默认方案是跟着 npm 包走（`market/index.json` 随包发布，由 jsDelivr 直出），零运维。
这篇是**想独立于发版更新索引**时用的：加第二个插件、改描述或图标，不用再发一个 npm 版本。

先读 [从「发现」页安装](install-from-discover.md) 了解索引本身。

---

## 唯一的硬要求

索引地址必须是 **`http(s)`、返回 2xx、且不经过重定向**。DSH 遇到 30x 直接拒绝，
不会跟到最终地址。

用一条命令自查任何候选地址：

```powershell
$env:ELECTRON_RUN_AS_NODE = '1'
$env:DSH_MARKET_INDEX_URL = 'https://你的地址/index.json'
& $env:DSH_NODE_EXECUTABLE scripts/validate-market.mjs --http
```

它会同时检查：状态码、`Content-Type`、严格 UTF-8、DSH 自带的 `parseMarketIndex`、
`install spec`、以及**相对图标是否真能取到**。

---

## 方案 A：跟着 npm 包（默认，已启用）

```
https://cdn.jsdelivr.net/npm/dsh-feishu-lark-notify@latest/market/index.json
https://unpkg.com/dsh-feishu-lark-notify@latest/market/index.json          # 备用
```

- 优点：零运维、全球 CDN、无需额外账号。
- 代价：索引内容跟着包版本走；改索引要发一次 npm 版本。
- 已处理：`prepublishOnly` 会用 `--with-local` 把**即将发布**的版本写进索引，
  所以包里那份不会滞后一版。

## 方案 B：GitHub Pages（改索引不用发版）

仓库里已经有 `.github/workflows/pages.yml`，它只做三件事：校验索引 → 上传 `market/` → 部署。

1. 在 GitHub 建一个仓库（可以就是本仓库的镜像），把本仓库推上去。
2. 仓库 **Settings → Pages → Source** 选 **GitHub Actions**。
3. push 到 `main`（且 `market/**` 有改动）即触发。地址是：

   ```
   https://<用户名>.github.io/<仓库名>/index.json
   ```

   图标随之在 `.../icons/feishu.svg`，索引里的相对路径不用改。

workflow 里 `path: market` 决定了站点根目录就是 `market/`。

## 方案 C：对象存储（国内访问快）

阿里云 OSS / 腾讯云 COS / 七牛都行，要点只有三条：

1. bucket 设**公有读**（只放索引和图标，不要放别的东西）；
2. 上传 `market/index.json` 与 `market/icons/`，**保持相对路径**；
3. **不要开「强制下载」和「重定向」**，`Content-Type` 保持 `application/json`
   （部分厂商会默认把 JSON 设成 `application/octet-stream` 或强制 `attachment`，需手动改）。

得到的地址形如 `https://<bucket>.<region>.aliyuncs.com/index.json`，用上面的自查命令验一遍即可。
国内 CDN 上一般比 github.io 快得多。

## ❌ Gitee 不能当索引主机

实测（2026-11-28）：

```
gitee.com/<用户>/<仓库>/raw/main/index.json        → 302 →
  raw.giteeusercontent.com/…?signature=…
gitee.com/<用户>/<仓库>/blob/main/index.json?raw=true → 405
```

`gitee.com` 的 raw 一律跳到**带签名的 CDN**，签名每次请求都不同，无法作为固定地址配置；
而 DSH 拒绝重定向。所以 Gitee 适合放源码，不适合当索引主机 —— 这不是 GitHub 专属的问题，
是「不重定向」专属的问题。

---

## 换地址之后要做什么

1. 更新 `README.md` / `README.zh.md` 里给用户的那条 URL；
2. 已加过旧索引源的用户需要**重新添加**一次新地址（索引源属于 profile，不自动迁移）。
   如果只是想让老用户继续可用，可以两个地址并存一段时间（都是同一份文件）。
3. 索引源码始终是 `market/sources.json`：改完跑

   ```powershell
   npm run market:gen
   npm run market:check
   ```

   再把 `market/` 发布到选定的主机。