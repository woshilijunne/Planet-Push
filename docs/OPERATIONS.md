# 知识星球星主监听与微信推送

支持多星球、多作者配置，默认监听“示例星主 / 示例星球”。当前选择公开预览来源，不需要加入星球，也不需要登录 cookie。

完整路线和 APK 评估见 [PLAN.md](../PLAN.md)。这里是实际运行与维护说明。
本次验证结果见 [TESTING.md](../TESTING.md)。

## 当前交付状态

- 已实现公开页读取、多监听配置、持久化去重、来源切换、共享推送队列、管理 API，以及手机/电脑管理网页。
- 已实现官方 MCP 适配器；只有模拟数据测试，未进行真实会员授权联调。不能据此保证目标星球一定开放全文接口。
- 已部署到用户自己的 Cloudflare 账号并开启每分钟监听。微信 ClawBot 已绑定、激活，本地与云端测试正文均由用户确认收到；云端凭证已加密保存，首次扫描为 4 条可见帖子建立静默基线。真实新帖与最终投递回调仍待观察，当前状态见 [DEPLOYMENT.md](../DEPLOYMENT.md)。
- 管理页支持在线增删改、启停、公开星主识别、内容预览、投递状态、预算、pushplus 凭证保存/更新/移除和配置导入导出。v1.3 提供签名 Android APK，连接同一服务并复用这些能力，见 [Android 使用说明](ANDROID.md)。

## 直接使用管理界面

在项目目录运行：

```powershell
.\pnpm.ps1 dev
```

也可以使用后台启动脚本，不占用终端：

```powershell
.\Start-Console.ps1
# 停止本地控制台，保留配置与去重记录
.\Stop-Console.ps1
```

终端会显示本地网址，默认 http://127.0.0.1:8797；端口占用会自动换到下一个。打开即可进入本地管理页，服务仅绑定本机回环地址。这个开发模式显式允许本机自动登录，生产部署没有此入口。

本地页支持真实公开内容读取、在线配置和手动检测。本地持久化目录为 .wrangler/local-console，与浏览器测试数据库分开。Wrangler 本地开发服务器不会自动触发每分钟 Cron，关闭开发进程就不能继续使用；持续自动检测需要下面的云端部署。手动检测会保存基线与去重记录，默认服务暂停。

部署后直接打开自己的 Worker 根网址，使用 ADMIN_TOKEN 登录。管理会话是 8 小时有效的 HttpOnly Cookie，网页不把密钥放入 localStorage 或 sessionStorage。手机可以把网页添加到主屏幕；尚未实现离线缓存、原生后台采集或原生推送。

微信推送在“运行设置 → 推送通道 → 配置微信推送”中填写自己的 pushplus token，也可点击首页“微信推送”旁的设置图标。保存后单独点“测试推送”；保存本身不会发送消息或启用检测。token 不回显，不进入浏览器持久化存储或配置备份。

本地与云端的配置分别保存。当前本地页底部提供“打开云端配置”；连续自动监听应在云端管理页配置 token。本地保存只供本机手动检测，不能代替云端配置。

v1.2 新增“运行设置 → 接收方式”，支持“公众号通知”、“微信聊天 · ClawBot”和“QQ 机器人”。QQ 机器人使用 channel=qq、template=txt，默认发送到自己的 QQ；pushplus 非会员在 QQ 中只显示标题摘要，不显示正文，会员单条正文上限约 2000 字。首次使用需在 pushplus 个人中心“渠道配置 → QQ机器人”扫码添加机器人为好友完成绑定（已是好友时私聊发送绑定码）。官方流程见 https://www.pushplus.plus/doc/channel/qq.html 。ClawBot 使用官方推送平台支持的 channel=clawbot、template=txt，将可读取的帖子正文直接显示在微信 ClawBot 会话中；图片、附件和原帖保留为链接。它不是以自己的微信号给任意好友或群发消息。

首次使用需在 pushplus 个人中心的“渠道配置 → 微信 ClawBot”点击“立即绑定”，微信扫码后主动发送一条消息，再点击“我已发送”，确认监听状态为“已激活”。之后在本项目保存接收方式并测试。一个微信号只能绑定一个 ClawBot，每下发 10 条消息或间隔 24 小时，需要用户再次主动发起对话；不支持无人交互长期无限推送。官方流程见 https://www.pushplus.plus/doc/channel/clawbot.html 。

已有配置自动沿用公众号通知，读取旧配置不改 revision。切换接收方式不清空去重、不重发已受理帖子；尚未发送的队列在发起请求时使用当前方式。备份包含接收方式，导入旧备份时保留现有选择。扫码就绪前可继续保留公众号通知。

## 运行条件与限制

本地使用 Node.js 22.12+（已在 Node.js 24 验证）及 pnpm。云端采用 Cloudflare Workers Cron + SQLite Durable Objects，需要自己的 Cloudflare 账号和 pushplus token；手机只需要微信接收。无需个人远端服务器，但会使用第三方托管计算资源，免费额度及中国网络可达性需要部署时验证。

公开来源当前只有少量精华与最近 3 条动态，存在页面缓存，不能分页补回遗漏。多于 3 条更新、停机或缓存都可能漏帖。每分钟是检测周期，不是送达承诺。图片为源站链接，可能因签名过期或防盗链无法显示；附件不下载，只有源站实际返回的可用链接才会附带。

公开页没有每帖作者 ID，程序先验证页面元数据中的星主 ID，再按昵称筛选。它适用于已验证星主的公开预览；同名发帖人仍有歧义。任意成员的可靠监听需要官方授权来源。

初版只检测新帖子，不推旧帖编辑、评论或回答。单条推送最多 16000 个 UTF-16 字符、9 张图片及 20 个附件链接；超长正文标注节选并保留原帖入口。

## 1. 本地预览与验证

```powershell
pnpm install --frozen-lockfile
pnpm test
pnpm preview
pnpm build
```

preview 只读取公开页面并输出可见内容，不发送消息、不建立基线。build 是 Wrangler dry-run，不会部署。

当前电脑没有全局 pnpm，提供了自动找到 Codex 随附 pnpm 的包装脚本，可把上述所有 pnpm 命令替换为 .\pnpm.ps1，例如：

```powershell
.\pnpm.ps1 preview
.\pnpm.ps1 test
.\pnpm.ps1 exec wrangler login
```

移到其他电脑时，需要安装 Node.js 22.12+ 与 pnpm，然后照常使用文中的 pnpm 命令。

## 2. 增加或修改监听

推荐在管理页点“新增监听”，粘贴 /group/ 开头的公开星球链接或填写星球 ID，再点“读取星主”。也可以手动填写作者信息。公开来源仅支持该星球已验证的星主；授权来源按作者 ID 过滤，可在一个星球监听多位作者。

在线修改立即保存在 ConfigStore Durable Object，不需要重新部署。配置带版本检查，两个窗口同时修改会返回冲突；编辑框打开后即使后台刷新，也不会以新版本号提交旧表单。

[config/watches.json](../config/watches.json) 只用于首次初始化与本地命令行 preview。已有线上配置不会被代码重新部署或这个文件的改动覆盖。示意：

```json
[
  {
    "id": "example-author",
    "groupId": "123456789012",
    "authorId": "987654321098",
    "authorName": "示例星主",
    "source": "public",
    "enabled": true,
    "supplementOnUpgrade": false
  }
]
```

所有 ID 必须用字符串引号包住。每条规则的 id 必须唯一，groupId + authorId 也不能重复。初版最多 10 条规则，支持不同星球的不同星主。官方来源支持同一星球的多个作者；公开来源要求指定作者确为该星球星主。可用 `pnpm preview 监听ID` 单独检查一条规则。

来源改变、规则 id 改名不清空去重；groupId 或 authorId 改变会成为一条新监听。管理页的单条监听开关和全局“检测服务”开关分别控制单条及全部采集/队列；删除规则同样暂停其队列，恢复相同 groupId + authorId 后可继续。已经被 pushplus 受理的消息无法撤回。

运行设置可导出/导入规则、发送预算与接收方式。导入前显示确认，不改变全局服务开关；备份不含密钥、正文或去重数据。

## 3. 部署到 Cloudflare

先保留 wrangler.toml 中 ENABLED=false。它和 PUSH_DAILY_BUDGET 只作为 ConfigStore 首次初始化的默认值，之后使用管理页控制，不会因重新部署重置。项目名称需要与同账号其他 Worker 区分；部署后保持名称、三个 Durable Object 绑定与已有迁移不变，以保留状态。

升级 v1.0 时新增 v2 ConfigStore 迁移，既有 PlanetMonitor / PushQueue 绑定与 v1 迁移不变，原去重记录沿用。

```powershell
pnpm exec wrangler login
pnpm deploy
pnpm exec wrangler secret put ADMIN_TOKEN
pnpm exec wrangler secret put CALLBACK_SECRET
pnpm exec wrangler secret put CREDENTIALS_KEY
```

各 secret put 命令交互输入密钥。ADMIN_TOKEN 与 CALLBACK_SECRET 分别生成至少 32 个随机字符，不用相同的值。CREDENTIALS_KEY 必须是独立随机的 64 个十六进制字符，供 AES-GCM 加密网页保存的 token；不要随部署重新生成。Windows 首次部署可用下文的 Initialize-CloudAccess.ps1 自动生成并加密保存这些密钥。不要把真实密钥填入 watches.json、wrangler.toml、聊天或代码仓库。

pushplus token 使用你自己的账号，程序不设置 to 或群组参数，默认发给本人。若账号有接收授权、每日上限或微信通道限制，请先在 pushplus 后台确认。

推荐在云端管理页配置 pushplus token。Windows 本机也可运行 `.\Configure-Pushplus.ps1`，通过相同的管理 API 隐藏输入并保存 token，不需要再次登录 Cloudflare；依赖本机已有的云端连接和 DPAPI 管理密钥。两种入口不改变监听开关及已有去重记录。

保存的 token 单独加密存于 ConfigStore，不进入公开配置快照。旧的 PUSHPLUS_TOKEN 环境 secret 仍受支持，仅在从未通过页面保存或移除凭证时作为兼容来源；页面保存优先。移除凭证会持久停用当前环境的通道，不会重新启用旧环境 token；重新保存新 token 后恢复。凭证也有独立版本检查，避免多个窗口覆盖彼此。

PUBLIC_BASE_URL 作为 Cloudflare secret 保存部署得到的公开 HTTPS 根网址（不加路径），使用 `pnpm exec wrangler secret put PUBLIC_BASE_URL`。该网址需要能被 pushplus 回调；如果启用了 Cloudflare Access，需为 /callback/ 保留带随机密钥路径的回调入口，管理 API 仍要求 Bearer 密钥。

本项目本次部署已生成独立 ADMIN_TOKEN、CALLBACK_SECRET 和 CREDENTIALS_KEY，并保存在 `.wrangler/cloud/` 的 Windows DPAPI 加密文件中，源码包不包含它们。重新部署不会清空已保存的 Cloudflare secrets。Windows PowerShell 7 下可使用以下辅助命令：

```powershell
# 已初始化的本机：复制管理密钥并打开云端控制台，然后粘贴登录
.\Open-CloudConsole.ps1 -CopyKey
# 隐藏输入或更新自己的 pushplus token
.\Configure-Pushplus.ps1
```

`Initialize-CloudAccess.ps1 -WorkerUrl https://自己的Worker域名` 用于首次配置管理/回调密钥和 PUBLIC_BASE_URL，已有本机加密记录时复用密钥；换电脑应使用现有密钥，避免意外轮换。DPAPI 文件只供当前 Windows 用户在当前机器解密，当前未实现这些密钥的跨设备备份。不要把复制到剪贴板的管理密钥发到聊天或无关页面。

没有 PUBLIC_BASE_URL 和 CALLBACK_SECRET 时仍能推送，但只能知道是否受理，不能确认最终发送结果。

## 4. 测试通道与启用

在 PowerShell 7 中：

```powershell
$env:WORKER_URL = Read-Host '部署后的 Worker 根网址'
$env:ADMIN_TOKEN = Read-Host '管理密钥' -MaskInput
pnpm admin status
pnpm admin preview example-author
pnpm admin test-push
```

test-push 是明确的发送命令，会发送一条标注为测试的消息；即使监听暂停也能立即尝试这条测试。它不会放行其他排队帖子。额度不足时测试消息保留排队，待服务开启且预算恢复后由正常调度续发。每次执行产生一条独立测试消息，请勿连续点击。

若显示 PUSHPLUS_999，表示 pushplus 服务端校验未通过，需以响应 msg 为准；不是单凭 999 就能判定 token 无效。v1.1.3 修正了消息有效期 timestamp 的秒/毫秒单位错误，改为 Date.now() + 600000。运行设置和投递记录会持续显示已脱敏、限长的拒绝原因，“等待重试”不再误报为等待额度。旧版本未保存的响应文字无法补回，需在 pushplus 后台查询原记录或由用户再次明确发送测试。

最终投递回调支持官方 event=message_complate、messageInfo={shortCode,sendStatus,message} 信封，也兼容旧扁平格式。本地无公网回调时，只能确认 pushplus 是否受理；受理不等于微信送达。

确认微信收到测试后，在管理页开启“检测服务”。无需修改配置文件或重新部署。可在管理页点击单条“检查一次”，或执行：

```powershell
pnpm admin run
pnpm admin status
```

首次成功建立基线，不推现有历史。随后由每分钟 Cron 检查。Cron 配置传播可能需要约 15 分钟，首次执行 run 只是便于立刻建立基线。手动 run 同样遵守约 45 秒的最短访问间隔和失败退避，不能用来连续刷新源站。

`pnpm verify:cron` 最多等待 75 秒，从官方实时日志中确认一次实际 Cron 事件，只输出调度与结果摘要；全局暂停时也能验证调度存在，但不代表正在采集或发送。没有观察到事件时停止，不更改配置或发送消息。

管理命令用完可清理当前终端变量：

```powershell
Remove-Item Env:ADMIN_TOKEN -ErrorAction SilentlyContinue
```

## 5. 将来切换授权正文

1. 先确认账号已经具备目标星球的内容访问权限，并确认星主开放了官方 Skill/MCP 的成员访问权限。免费加入和付费加入都不自动等于 API 授权。
2. 在知识星球官方密钥管理页面创建 MCP 密钥，得到官方 api.zsxq.com/mcp/ 开头的 HTTPS 链接。
3. `pnpm exec wrangler secret put ZSXQ_MCP_URL` 保存完整 MCP 链接为云端 secret。
4. 在管理页编辑相应监听，将“读取来源”改为“授权读取”并保存；建议先预览，确认无权限错误后观察运行。不需要重新部署。
5. source 切换时，对新来源中新出现的历史记录静默建基线；已见过的帖子继续按相同 topicId 去重。切换瞬间刚发的帖子也可能被静默纳入基线。
6. 如确实需要补充最近 24 小时内已受理的公开预览，可设 supplementOnUpgrade=true，每帖最多补一次，默认关闭。

官方适配器使用只读 GET、topic.excerpt 列表和 topic.brief 详情。每次扫描最多读取最近 30 条群组动态，每轮最多展开/排队 3 条待通知帖子，超出部分留到后续扫描；不是历史回填器，高流量或长时间离线可能漏帖。真实接口字段、账号权限及频率配额需要取得授权后联调。

如官方返回 unsafe numeric ID、未知结构或权限错误，程序停止该轮并记录错误，不把舍入后的 ID 用于去重，也不自动切回公开预览冒充全文。

## 状态与队列

| 状态 | 含义 |
| --- | --- |
| baseline | 首次/切换来源，已建立静默基线 |
| ok | 检测正常；没有新帖时不调用 pushplus |
| waiting | 等待最短访问间隔或退避时间 |
| paused | 尚未启用或已暂停 |
| queued | 待推送或显式拒绝后的有限重试 |
| accepted | pushplus 受理，不等于最终送达 |
| delivered | 收到 pushplus 成功回调，不等于用户已阅读 |
| uncertain | 超时、连接中断或发送过程中重启，结果不明，不自动重发 |
| failed | 有限重试耗尽或收到失败回调 |

共享队列默认最多 4 次请求/滚动 60 秒，默认最多 200 次请求/滚动 24 小时，为默认每日额度留出可控上限。预算在管理页“运行设置”修改；只有确认自己的 pushplus 套餐允许后才提高。若其他工具共用此 token，这些额度不会自动扣除其他工具的请求，应相应调低本项目预算。

额度不足时保持排队，消息会延迟。显式拒绝最多尝试 3 次，间隔逐步增加；网络结果不明、受理后失败不盲目重试。排队上限 1000 条，满队列时监听报告错误；源站窗口有限，严重积压仍可能漏掉新帖。

## 管理 API

全部 /admin 路径均要求有效登录 Cookie 或 Authorization: Bearer ADMIN_TOKEN。Cookie 写入还校验同源 Origin；CLI Bearer 调用保持兼容。

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | /health | 最小存活信息，不暴露监听详情 |
| GET | /admin/watches | 查看配置 |
| GET | /admin/config | 读取带 revision 的完整配置 |
| PUT | /admin/config | 写入规则、enabled、dailyBudget、pushChannel（wechat / clawbot / qq）；必须携带当前 revision，省略通道则保留现值 |
| GET | /admin/credentials/pushplus | 配置状态、来源、时间、凭证 revision、是否支持保存；不含 token |
| PUT | /admin/credentials/pushplus | 保存/更新 token 与当前凭证 revision，不发送消息 |
| DELETE | /admin/credentials/pushplus | 携带当前凭证 revision，停用并移除当前环境凭证 |
| GET | /admin/discover?group=123456789012 | 从固定的知识星球公开页识别星主 |
| GET | /admin/status | 查看各监听与共享推送队列状态 |
| GET | /admin/preview?watch=example-author | 读取当前来源，返回可见内容，不推送 |
| POST | /admin/run?watch=example-author | 运行指定监听，再处理队列；省略 watch 则运行全部 |
| POST | /admin/test-push | 仅推送测试消息 |

状态 API 不返回 token 或正文，只提供凭据配置状态、来源、更新时间及独立版本等元数据。预览 API 会返回有权读取的帖子内容，请保护管理密钥。根路径的静态登录页无需登录，实际内容和配置必须鉴权。

GET /auth/session 查询登录状态；POST /auth/session 以 JSON {token} 登录；POST /auth/logout 注销。生产模式只接受正确管理密钥的同源登录。/auth/local 只在显式 LOCAL_CONSOLE=true 且请求 hostname 为回环地址的开发模式存在，不要在生产设置 LOCAL_CONSOLE。

## 数据与维护

去重状态与发送结果存放在 Durable Objects，使用 groupId + authorId 稳定隔离。队列仅暂存待推送正文，进入 accepted/uncertain/failed 等终态后删除队列正文；帖子 ID 和发送元数据长期保留用于去重及排查。没有全文档案库与导出功能，删除云端存储会导致去重记录丢失。

当前仅提供配置备份，去重状态备份、历史补抓和外部故障告警尚未实现。Android APK 已实现管理功能，云端继续采集，关闭 App 不影响检测。建议上线后先观察至少一个完整交易日或星主活跃时段，验证真实新帖是否到达，再逐步增加监听。

管理页构建使用 esbuild 和 Lucide；`.\pnpm.ps1 build` 会先生成静态资源再执行 Worker dry-run。`.\pnpm.ps1 test:browser` 通过已安装的 Microsoft Edge 运行桌面及手机视口测试，独立测试数据库与真实配置分开，强制清空环境推送/官方凭据，并通过 PUSH_TRANSPORT_DISABLED=true 禁止测试模式向 pushplus 发送，即使测试保存了虚构 token。没有 Edge 时可先用 Playwright 安装 Chromium，再设置 PW_CHANNEL=chromium。

依赖版本和 pnpm-lock.yaml 已固定。公开页面结构改变时会显示 PUBLIC_PAGE_FORMAT_CHANGED，需要更新解析器。官方授权异常不会影响其他规则的运行；服务级托管故障仍可能影响全部规则。更多路线、官方资料和后续验收见 PLAN.md。

维护者在仓库根目录构建后运行 `.\Package-Source.ps1`，生成 `dist/releases/Planet-Push-v<version>.zip` 和 `SHA256SUMS`。可用 `-OutputDirectory dist/releases/v1.3.0 -ApkPath dist/apk/Planet-Push-v1.3.0-release.apk` 输出完整版本目录并校验 APK。Android 使用显式源码和 Wrapper 清单，不打包 build、local.properties 或签名文件；全部发布文件不包含 node_modules、本地数据库、真实凭据、测试截图或日志。已存在同名包时停止，保留旧版本。
