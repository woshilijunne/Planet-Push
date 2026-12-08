# 本次云端部署记录

日期：2026-12-08，Asia/Shanghai。

Worker 名称：`zsxq-owner-push`。

源码版本：`1.2.0`。本次最终 Worker 版本：`013fe615-83cb-483c-9a67-30f850cc6319`。

云端管理网址：`https://zsxq-owner-push.zsxq-owner-push.workers.dev`。

部署在用户自己的 Cloudflare 账号，没有使用临时公共演示账号。创建了 PlanetMonitor、PushQueue、ConfigStore 三个 SQLite Durable Object，定时表达式为 `* * * * *`。

## 已验证

- `/health` 正常；管理密钥鉴权与云端配置读取正常。
- 生产环境的本机自动登录入口不可用。
- 云端读取“示例星主 / 示例星球”的 5 条公开记录成功，全部标注公开预览。
- 管理密钥与回调密钥已经生成并上传；PUBLIC_BASE_URL 已配置。
- 凭证加密密钥 CREDENTIALS_KEY 已生成并上传，DPAPI 本机副本保留；管理页可保存、更新和移除 pushplus token，原文不回显。
- v1.1.2 升级核对配置、服务暂停状态、队列与请求数保留，凭证接口 writable=true、configured=false。
- v1.1.3 修正 pushplus 毫秒有效期、官方 messageInfo 回调解析和拒绝原因显示。云端配置仍未变、暂停、0 请求；本地现有凭证及2条被拒绝测试记录保留。该次排查没有发起新的真实测试。
- v1.2.0 新增微信 ClawBot 纯文本通道、管理页选择与绑定说明。53 项 Node 测试和 34 项桌面/手机浏览器测试通过。发布后云端 revision=1、暂停、公众号方式、无推送 token、队列和请求均为 0；本地 revision=2、开启、公众号方式、凭证 revision=3、2 条待重试及 3 次请求全部保留。没有为通道开发发起真实推送。
- 本机加密密钥保存在 `.wrangler/cloud/`，不在源码发布包中。
- 官方实时日志确认了一次实际每分钟 Cron 事件，结果正常、无异常；服务暂停状态下未采集或发送。

新建域名最初出现 TLS 握手失败，随后恢复；源站首次读取失败，后续重试成功。这次验证证明可以连通，尚不能保证长期稳定或发帖后一分钟送达。

## 当前状态

按用户“同步凭证并开启监听”的明确授权，已将本机现有 pushplus token 通过 HTTPS 写入自己的云端凭证 API，服务端使用现有 CREDENTIALS_KEY 重新加密保存。配置 revision=3、enabled=true、pushChannel=clawbot；凭证 revision=1、configured=true。保留原监听、每日预算 200、Durable Object 绑定与迁移，没有复制本地旧测试队列。

微信 ClawBot 已绑定并激活，绑定时间为 2026-12-08 20:45:42。用户已先后确认本地 ClawBot 测试“已看到正文”及云端“收到了新测试通知”。本次只发起一条云端测试，attempts=1、channel=clawbot、hasCallback=true；API 状态为 accepted，队列 pending=0。实际收件由用户确认，不将 accepted 描述成已收到成功回调。最终投递回调仍需观察。

云端首次扫描成功，4 条当时可见帖子静默建立基线，queued=0、sent=0、failures=0。监听目标仍为“示例星主 / 示例星球”，来源 public；不代表获得会员全文权限。每分钟执行不保证发帖后 60 秒内送达，后续仍需一条真实新帖验证。

启用后再次通过官方实时日志观察到实际 `* * * * *` 定时事件，scheduledTime 为 2026-12-08 21:17:26（Asia/Shanghai），outcome=ok、exceptions=0、warnings=0。后续只读状态检查确认 runs=3、failures=0、lastSuccessAt=21:18:27、lastQueuedCount=0、pending=0；除单条测试外没有发送新消息。

ClawBot 每下发 10 条消息或间隔 24 小时，需要用户主动发起对话。需要重新激活时，在 pushplus 个人中心 → 渠道配置 → 微信 ClawBot 查看状态，按页面流程主动发送消息并确认；不会自动规避此限制。

在项目目录的 PowerShell 7 中执行：

```powershell
.\Open-CloudConsole.ps1 -CopyKey
```

这条命令把本机加密保存的管理密钥复制到剪贴板并打开云端管理页，在登录框粘贴。pushplus token 已配置，无需重新填写；需要更换时可在运行设置中保存，或使用 Configure-Pushplus.ps1 隐藏输入。不要把两类密钥发到聊天。

本地与云端凭证分开；本地运行设置提供“打开云端配置”入口。本机现有配置与队列已保留，本地没有自动每分钟调度。当前自动监听由云端执行，关闭本地开发服务或电脑不会停止云端任务。

云端测试和首次基线已完成，无需反复发送测试。随后需观察至少一条真实新帖、回调结果和实际延迟；没有新帖时，不发送空通知。

## 后续范围

会员授权全文的真实联调、长期漏帖率、Android/iOS 真机验证及 APK 安装包仍未完成。现阶段用手机网页管理，微信接收；采集继续由云端执行。
