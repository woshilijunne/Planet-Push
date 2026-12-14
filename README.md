# Planet Push

知识星球星主动态监听与微信推送。使用 Cloudflare Workers 每分钟检查更新，经 pushplus 将可读取的帖子内容发送到微信公众号或 ClawBot 会话，无需自购远端服务器或让手机常驻采集。

当前版本：**v1.3.0**。提供 Android 签名 APK、手机/电脑管理页和 Worker 服务。APK 连接同一云端，手机增删监听后电脑可刷新查看；每分钟检测继续由云端执行，关闭 App 不影响已启用的监听。

## 功能

- 多星球、多作者规则管理，最多 10 条规则，各自启停、查看状态和预览。
- 公开预览与官方授权两种来源；使用稳定身份和帖子 ID 去重，切换来源保留记录。
- 首次扫描静默建立基线，后续仅推送新帖；可选补充近期已推送帖子的授权正文。
- 微信公众号通知与 ClawBot 聊天正文两种接收方式，保留图片、附件和原帖链接。
- 共享推送队列、发送预算、有限重试、回执与错误状态。
- 带版本冲突检查的在线配置，HttpOnly 会话登录，pushplus 凭证使用 AES-GCM 加密保存。
- Android 管理客户端支持切换云端地址、配置文件导入导出、重新连接和清除本机登录。

## Android 安装

1. 在 [v1.3.0 Releases](https://github.com/woshilijunne/Planet-Push/releases/tag/v1.3.0) 下载 `Planet-Push-v1.3.0-release.apk` 并在 Android 7.0+ 安装；保持 Android System WebView / Chrome 更新。
2. 打开 App，确认顶部的云端域名是自己的服务；通过工具栏“云端地址”可修改 HTTPS 根网址。
3. 输入现有云端管理密钥登录，使用“新增监听”或编辑、暂停、删除已有规则。已在云端保存的 pushplus 凭证直接沿用。
4. 保存成功即写入云端；电脑打开同一服务后刷新可看到变更。断网时不能保存，没有离线待同步队列。

现有 v1.2 云端接口可直接配合 APK，无需为安装 App 重建云端或重置凭证。安装包不包含账号权限、管理密钥或 pushplus token。签名包已构建并校验，原生真机安装与文件选择器验收仍待完成。安装、密钥获取和构建步骤见 [Android 使用说明](docs/ANDROID.md)。

## 使用边界

| 场景 | 可读取内容 | 当前支持情况 |
| --- | --- | --- |
| 未加入星球或只使用公开页 | 页面实际公开的文字及链接，可能截断 | 已验证，统一标注公开预览 |
| 已加入且取得官方 Skill/MCP 访问权限 | 官方接口实际返回的授权内容 | 适配器和模拟测试已实现，真实权限联调待完成 |
| 已付费但没有官方接口权限 | 仍只能使用公开预览 | 付费状态不会自动开启全文 |

公开页面只展示有限动态，缓存、连续发帖及服务中断都可能造成延迟或漏帖。每分钟是检测周期，不保证发帖后 60 秒内送达。当前不监听评论、回答或旧帖编辑，也不绕过会员权限。

ClawBot 在微信会话中显示正文，图片和附件以链接发送。按渠道规则，每接收 10 条消息或间隔 24 小时，需要用户主动发起对话以继续接收，无法无人交互无限推送。

## 快速开始

### 环境要求

- Node.js 22.12+，建议 Node.js 24；pnpm 11.25.0。
- 云端运行需要自己的 Cloudflare 账号和 pushplus 账号。
- Windows 辅助脚本使用 PowerShell 7；其他系统可使用 pnpm 和 Wrangler 命令。

```powershell
git clone https://github.com/woshilijunne/Planet-Push.git
cd Planet-Push
pnpm install --frozen-lockfile
pnpm dev
```

打开终端显示的本地网址，默认 `http://127.0.0.1:8797`。端口占用时自动选择下一个。Windows 没有全局 pnpm 时，可使用 `.\pnpm.ps1` 替代 `pnpm`，包装脚本会尝试使用现有 Codex 运行环境中的 pnpm。

本地开发环境仅监听回环地址，支持本机自动登录和手动检测；**不会自动每分钟采集**。自动监听由云端 Cron 完成。

### 部署云端

```powershell
pnpm exec wrangler login
pnpm deploy

# Windows PowerShell 7：将地址替换为部署输出的 Worker 根网址
.\Initialize-CloudAccess.ps1 -WorkerUrl 'https://YOUR-WORKER.YOUR-SUBDOMAIN.workers.dev'
.\Open-CloudConsole.ps1 -CopyKey
```

初始化脚本上传管理密钥、回调密钥和凭证加密密钥，在本机 `.wrangler/cloud/` 保存 DPAPI 加密副本。管理密钥用于登录控制台，pushplus token 在控制台中单独配置。跨平台配置步骤见 [运行手册](docs/OPERATIONS.md#3-部署到-cloudflare)。

1. 在云端控制台的“运行设置”中配置 pushplus token 和微信接收方式。
2. 使用 ClawBot 时，先在 pushplus 完成扫码绑定和主动对话激活。
3. 发送一次测试，确认微信收到内容后开启“检测服务”。
4. 首次成功扫描只建立基线；随后每分钟检测，有新帖才发送。

新部署默认暂停。本地与云端凭证分别保存，关闭电脑不影响已启用的云端监听。升级已有部署时，保持 Worker 名称、Durable Object 绑定和迁移不变。

## 配置

推荐通过管理页新增或修改监听，也可导入、导出不含密钥的配置备份。`config/watches.json` 仅用于首次初始化和命令行预览，不会覆盖已有在线规则。仓库保留当前“示例星主 / 示例星球”的示例规则。

| 配置项 | 用途 |
| --- | --- |
| `groupId` / `authorId` | 星球与作者 ID，均使用字符串 |
| `source` | `public` 公开预览或 `official` 官方授权 |
| `enabled` | 单条监听开关，受全局检测开关约束 |
| `supplementOnUpgrade` | 可选补充近期授权正文，默认关闭 |
| `pushChannel` | `wechat` 公众号、`clawbot` 微信会话正文或 `qq` QQ 机器人纯文本 |
| `dailyBudget` | 共享推送预算，默认滚动 24 小时最多 200 次请求 |

官方来源还需要在云端 Secret 中保存 `ZSXQ_MCP_URL`；加入免费或付费星球并不自动代表取得接口权限。配置字段、授权切换和管理 API 见 [运行手册](docs/OPERATIONS.md)。

## 架构

```mermaid
flowchart LR
    Cron[每分钟 Cron] --> Config[在线规则配置]
    Config --> Monitor[独立监听与帖子去重]
    Public[知识星球公开页] --> Monitor
    Official[官方授权 MCP] --> Monitor
    Monitor --> Queue[共享队列与发送预算]
    Queue --> Pushplus[pushplus]
    Pushplus --> WeChat[微信公众号 / ClawBot]
    Pushplus --> Callback[投递回调]
    Callback --> Queue
```

配置、去重和队列使用 SQLite Durable Objects 持久化。`accepted` 只表示 pushplus 受理；收到成功回调才记录为 `delivered`。网络结果不明时不自动重发。

## 开发与验证

```powershell
pnpm test
pnpm test:browser
pnpm build
```

浏览器测试默认使用 Microsoft Edge。其他环境可先安装 Chromium，再通过 `PW_CHANNEL=chromium` 运行。测试使用独立数据库并禁用真实推送。

当前已验证：53 项 Node 测试、36 项桌面/手机浏览器用例（含两个独立会话的同步与冲突测试）、6 项 Android 单元测试、Release Lint、APK 签名和 Worker 构建。v1.2 曾验证真实云端 Cron 和 ClawBot 测试收件；本次没有改变生产配置或再次发送消息。原生真机、会员授权全文、真实新帖延迟和长期漏帖率仍需现场验证。详细范围见 [TESTING.md](TESTING.md)。

## 目录

```text
config/        首次初始化的示例监听
android/       原生 Android 管理客户端与 Gradle Wrapper
src/           Worker、来源适配、鉴权、去重与推送队列
ui/            管理界面源码
public/        静态页面、样式与构建资源
scripts/       开发、构建、预览与运维命令
test/          Node 与浏览器测试
docs/          运行手册与版本发布说明
```

## 版本与交付

从 [GitHub Releases](https://github.com/woshilijunne/Planet-Push/releases) 下载 `Planet-Push-v1.3.0-release.apk`，可直接安装 Android 客户端。`Planet-Push-v1.3.0.zip` 包含 Worker、管理页和 Android 源码、Gradle Wrapper、锁定依赖清单、构建后的管理页与操作文档；`SHA256SUMS` 同时校验 ZIP 和 APK。源码 ZIP 需要相应构建环境。

```powershell
# Windows PowerShell 7；APK 需要 JDK 21 和 Android SDK，详见 docs/ANDROID.md
pnpm build
.\scripts\build-apk.ps1 -Variant Release
.\Package-Source.ps1 -OutputDirectory dist/releases/v1.3.0 -ApkPath dist/apk/Planet-Push-v1.3.0-release.apk
```

已有同名交付物时打包脚本停止，保留旧版本。交付包与 Git 不包含真实凭证、签名私钥、DPAPI 文件、数据库、运行日志、`node_modules` 或浏览器测试产物。安装包不会携带当前账号的访问权限或在线去重状态。

- [变更记录](CHANGELOG.md)
- [运行手册](docs/OPERATIONS.md)
- [Android 安装、同步与构建](docs/ANDROID.md)
- [实施计划与 APK 路线](PLAN.md)
- [部署与运行验收记录](DEPLOYMENT.md)
- [问题反馈](https://github.com/woshilijunne/Planet-Push/issues)

## 许可证

当前仓库未指定开源许可证；第三方依赖遵循各自许可证。使用时应遵守知识星球、Cloudflare 和 pushplus 的服务规则及内容访问权限。
