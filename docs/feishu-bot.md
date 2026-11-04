# 飞书机器人配置 / Feishu bot setup

本文说明如何拿到插件需要的两个值：`webhook`（必填）与 `secret`（可选）。

This page explains how to obtain the two values the plugin needs: `webhook`
(required) and `secret` (optional).

## 1. 在群里添加自定义机器人

1. 打开目标飞书群 → 右上角「…」→ **设置**。
2. 找到 **群机器人** → **添加机器人** → 选择 **自定义机器人**（Custom Bot）。
3. 起个名字（例如 `DSH 任务通知`），可选上传头像，点击 **添加**。
4. 复制弹窗里的 **Webhook 地址**，形如：

```
https://open.feishu.cn/open-apis/bot/v2/hook/xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
```

> 需要把这个机器人限制在某个群里时，可以单独建一个群，把群成员设为只有自己。

## 2. 是否开启签名校验

**签名校验** 默认关闭。开启后飞书会额外校验请求来源，安全性更好：

1. 在机器人设置里勾选 **签名校验**。
2. 复制显示的密钥，形如 `btTEgUL5kkFVjjJHyN9Dng`（不要带 `SEC` 前缀之外的多余空格）。
3. 把密钥填进插件的「签名校验密钥」。

插件使用的算法与飞书文档一致：

```js
timestamp = String(Math.floor(Date.now() / 1000))
sign = Base64(HMAC_SHA256(key = `${timestamp}\n${secret}`, message = ''))
```

请求体里同时带上 `timestamp` 与 `sign`。

## 3. 验证

- 在配置页点 **发送测试卡片**：飞书返回 `{"code":0,"msg":"success"}` 即投递成功。
- 也可以直接用命令行：

```powershell
node -e "fetch('https://open.feishu.cn/open-apis/bot/v2/hook/xxxx',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({msg_type:'text',content:{text:'hello'}})})"
```

## 常见返回码

| code | 含义 | 处理 |
|---|---|---|
| `0` | 成功 | — |
| `19001` | `param invalid: incoming webhook access token invalid` | webhook 地址不完整或被重置，重新复制 |
| `19021` | `sign match fail` | 密钥不对，或服务器时间偏差过大 |
| `19024` | `keyword not found` | 机器人设置了关键词白名单，消息里必须包含其中之一 |
| `130101` | 频率限制 | 每秒最多 5 条，稍后重试 |

> 若机器人勾选了 **自定义关键词**，请确保通知内容里含有关键词（例如把 `titlePrefix` 设为该关键词）。