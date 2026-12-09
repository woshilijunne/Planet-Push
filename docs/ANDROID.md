# Android 安装、云端同步与构建

版本：v1.3.0，2026-12-09。APK 是云端管理客户端，监听与微信发送继续由已有 Cloudflare 服务执行。无需让 App 常驻或关闭电池优化。

## 安装与登录

1. 在 [v1.3.0 发布页](https://github.com/woshilijunne/Planet-Push/releases/tag/v1.3.0) 下载 `Planet-Push-v1.3.0-release.apk`。
2. 使用 Android 7.0 或更高版本；先更新 Android System WebView / Chrome。页面构建目标为 Chrome 110+，过旧 WebView 可能白屏或无法交互。
3. 打开 APK，按手机提示允许本次安装来源安装。安装完成后可关闭该来源权限。
4. 打开 Planet Push，顶部显示当前云端域名。默认连接本项目既有部署：`https://zsxq-owner-push.zsxq-owner-push.workers.dev`。其他用户应通过工具栏“云端地址”填写自己的 HTTPS 服务根网址。
5. 输入该服务的现有管理密钥登录。云端已有的监听、开关、预算、接收方式及 pushplus 凭证会直接读取，不需要重新配置。

服务地址不能包含 `/admin` 路径、查询参数、用户名或密钥。切换地址会清除 App 的本机会话及网页缓存，需要用新服务的密钥重新登录。

首次登录需要管理密钥，不能用 pushplus token、Cloudflare 密码或知识星球密码替代。安装包不包含管理密钥，也不会读取电脑剪贴板或本机文件中的凭据。会话沿用云端约 8 小时有效的 HttpOnly Cookie；过期后重新登录。“清除本机登录”只清理 App 内数据，网页登录可用页面“退出登录”。

## 管理密钥从哪里取得

在最初初始化云端的 Windows 电脑、同一用户和原项目目录中，如果还保留 `.wrangler/cloud/connection.json` 与 `admin_token.dpapi`，运行：

```powershell
.\Open-CloudConsole.ps1 -CopyKey
```

脚本把已有密钥放入剪贴板并打开电脑管理页，不输出密钥原文。只在自己的设备之间安全传递，再粘贴到手机登录框。不要发到聊天、GitHub 或第三方页面。

源码包和新克隆仓库不含 `.wrangler/cloud/`。本次 APK 构建工作区也没有这些文件，因此不能从该目录复制出已有管理密钥。此时应使用最初保存的密钥或回到原初始化目录；不要为登录 APK 直接运行初始化脚本生成新密钥。若确实遗失，需另行轮换云端 ADMIN_TOKEN，旧会话可能失效。

## 手机与电脑如何同步

两端连接同一 HTTPS 根网址，就使用同一个 ConfigStore。APK 页面调用与电脑相同的管理 API，不在手机保存第二套监听数据库。

| 操作 | 云端行为 | 另一端如何看到 |
| --- | --- | --- |
| 新增、编辑、暂停、删除监听 | 保存成功即持久化 | 刷新状态或重新打开页面 |
| 修改检测开关、预算、微信接收方式 | 写入相同云端配置 | 刷新后显示当前值 |
| 保存、替换或移除 pushplus 凭证 | 云端加密保存，独立版本检查 | 显示配置状态，不显示 token |
| 两端同时编辑 | 过期 revision 返回冲突，拒绝覆盖 | 关闭旧编辑框，刷新后重新编辑 |
| 网络断开 | 请求失败，不能保存 | 重新连网，确认云端结果后再操作 |

没有离线待同步队列。请求超时可能是响应丢失，恢复网络后先刷新确认是否已保存。普通配置刷新约每 30 秒发起，App 回到前台后的实际刷新受 WebView 调度影响；需要马上确认时使用页面“刷新状态”。工具栏刷新会重新载入页面，先确认未保存的编辑。

最多 10 条规则；公开预览与官方授权、首次静默基线、来源切换和去重行为均沿用云端。免费或付费加入不自动获得官方接口权限，APK 也不能读取未获授权的会员全文。完整说明见 [运行手册](OPERATIONS.md)。

APK 直接兼容现有 v1.2 云端 API，无需重建 Worker、迁移存储或重新上传推送凭证。手机和电脑的独立登录会话互不共享 Cookie；“云端同步”指云端配置共享。

## 配置备份与外部链接

- 导出：使用 App 工具栏菜单“导出配置”，选择系统保存位置；网页中的导出在支持 Blob 下载的 WebView 中也会转入相同流程。
- 导入：在页面“运行设置 → 导入配置”选择 JSON 文件，确认后保存。
- 备份只包含规则、预算和微信接收方式，不含管理密钥、pushplus token、全局开关、正文、队列或去重数据。
- 工具栏“用浏览器打开”及原帖等外部 HTTPS 链接打开系统浏览器；浏览器需要独立登录。
- App 无原生通知通道；消息仍发到已配置的微信接收方式。

## 从源码构建

Windows 脚本需要 PowerShell 7、JDK 21、Android SDK Platform 36 与 Build Tools 36.0.0。仓库固定 AGP 9.3.1 / Gradle 9.5.0，Wrapper 带发行 ZIP 的 SHA-256。首次构建需要下载 Gradle 和 Maven 依赖；Android 构建不需要先安装 Node 依赖。

```powershell
$env:JAVA_HOME = 'C:/path/to/jdk-21'
$env:ANDROID_HOME = 'C:/path/to/android-sdk'

# 调试包：独立包名 com.planetpush.mobile.debug
.\scripts\build-apk.ps1 -Variant Debug

# 正式签名包：com.planetpush.mobile
.\scripts\build-apk.ps1 -Variant Release

# 可选：更改首次启动的默认服务，运行时也能通过工具栏修改
.\scripts\build-apk.ps1 -Variant Release -ConsoleUrl 'https://YOUR-WORKER.YOUR-SUBDOMAIN.workers.dev'
```

输出位于 `dist/apk/`，附带 `.sha256`。脚本自动在 `%LOCALAPPDATA%/PlanetPush/android-build/<随机目录>` 复制明确的 Android 源码输入再运行构建，解决仓库中文路径导致的 Android/JVM 兼容问题。可用 `-BuildRoot 'C:/android-build'` 指定 ASCII 暂存根目录。构建会保留该目录中的报告以便排查，包含构建中间产物，不应发布。

Debug 与 Release 均执行 6 项 Debug 单元测试、对应变体的 assemble 与 lint；Release 不开放 WebView 调试。其他系统可在 ASCII 路径使用 `android/gradlew` 与自行配置的签名参数；现有 `build-apk.ps1` 的正式签名流程使用 Windows DPAPI。

## 签名与后续升级

Release 脚本首次在当前 Windows 用户目录生成 RSA 3072 签名密钥，以后复用：

```text
%LOCALAPPDATA%/PlanetPush/release-signing/planet-push-release.p12
%LOCALAPPDATA%/PlanetPush/release-signing/signing-password.dpapi
```

密码仅经环境传给构建进程并在结束后清除，不放入源码或命令参数。DPAPI 文件只供当前 Windows 用户在该电脑解密。这两个文件不进入 Git 和 Releases；APK 中只包含公钥证书。应在迁移电脑前完成受保护的私钥和密码备份，普通复制 DPAPI 文件到新电脑不能恢复密码。

保持包名、使用同一签名私钥并递增 versionCode，才能覆盖升级并保留 App 本机数据。丢失私钥后新生成的同名 APK 无法覆盖旧包；需要卸载重装，云端配置仍保留。云端配置备份也不包含签名私钥。

本版证书 SHA-256：`6f71745d4bf0edf8f22c68e4e87c37c7cc7d4f4482f6b32cf4545012f5a14028`。APK 文件校验值见发布目录 `SHA256SUMS`，证书校验值与文件校验值用途不同。

## 真机验收

当前已经完成签名构建、6 项单元测试、Release Lint、权限与包信息检查，另有 36 项桌面/手机浏览器用例。未连接 Android 真机，以下项目仍待验收：

1. 安装 Release APK，确认应用名、启动、登录、退出与过期后重登。
2. 新增一条暂停规则，电脑刷新看到；手机暂停、编辑、删除后再核对，两端并发编辑应提示冲突。
3. 打开编辑框与软键盘，检查窄屏、横屏、刘海与系统导航区域；返回键先关闭网页弹窗。
4. 从系统选择器导入 JSON，再通过工具栏导出，确认无密钥且重新导入成功。
5. 断网后刷新，检查重试与云端地址入口；恢复后确认配置，避免重复提交。
6. 切换服务地址、清除本机登录，确认要求重新登录且不串用旧会话。
7. App 关闭后在云端检查既有定时任务运行。真实微信测试会发送消息，应单独按需执行；本次构建没有自动发送。

详细证据及其他尚未验证项目见 [TESTING.md](../TESTING.md)。

## 官方参考

- [Android 应用签名与升级](https://developer.android.com/studio/publish/app-signing)
- [Android WebView 文档](https://developer.android.com/reference/android/webkit/WebView)
