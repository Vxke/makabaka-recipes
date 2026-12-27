# 玛卡巴卡菜谱 Android 客户端

版本 1.7.0（`versionCode=10`），包名 `cn.makabaka.recipes`。最低系统 Android 8.0（API 26），编译和目标 API 35。建议更新 Android 系统 WebView 后使用。

## 开始使用

首次安装后，在启动页选择使用方式。已有旧版时请先保存编辑、导出备份，再覆盖安装。不要卸载或清除应用数据。升级后应用会回到上次使用的地址，不会自动上传旧菜谱到云端。从 1.6 之前的版本升级后要重新配对。

| 模式 | 首次使用 | 后续更新 |
| --- | --- | --- |
| 单机模式 | 无需电脑地址或网络，直接在本机使用 | 仅存手机，请定期导出独立备份 |
| 局域网模式 | 在同一可信家庭网络启动 1.7 电脑端，填入电脑显示的地址，例如 `192.168.1.8:3789`。使用默认端口时可只填 IP。输入对应身份的 8 位配对码 | 连接原电脑同步。即使电脑关机，也可用原地址打开已保存的菜谱 |
| 云端模式 | 维护者先配置自己的 Supabase 项目。普通用户使用管理员给的完整订阅码，开头为 `MKBK17.` | 通过 Wi-Fi 或移动数据直接连接项目，电脑关闭时也能获取已发布内容。首次连接需要网络 |

管理员可双向同步，普通用户单向获取公共菜谱。普通用户完成首次下载后可离线查看及记录，收藏、批注、心得和照片保存在本机的独立存储区，前后台均不上传。换机前点「同步与个人备份 → 导出个人备份」，换机后连接同一本公共菜谱再恢复。

云端管理员在应用中使用项目地址、`sb_publishable_` 开头的密钥和开通脚本生成的角色令牌。禁止填写数据库密码或服务器密钥。只向阅读者提供普通用户订阅码。请妥善保管所有授权信息和备份文件。云端同步可能消耗移动数据及项目流量，首次加载和带照片的菜谱建议使用 Wi-Fi。

APK 内置网页文件，重新启动无需从电脑下载界面。手机菜谱和待同步修改通过系统 WebView 的 IndexedDB 保存，切到后台或退出应用都不会主动清空。电脑端升级后，需要更新 APK 才能同时更新手机端界面。

## 换电脑、换手机与备份

- 单机、局域网和云端的资料分开保存。切换前请导出原模式的备份，尤其注意尚未同步的编辑。局域网模式按电脑的协议、IP 和端口分别保存数据。换了地址后，如需找回旧菜谱，可在地址页选择原来用过的地址，即使原电脑已关机也可以查看。新地址不会自动继承旧地址的待同步修改。
- 更换电脑前，请先保存编辑，并完成同步或导出手机备份。更换时会先核对身份并尝试在原电脑撤销授权，保留该地址下的数据。无法核对时需要再次确认，继续操作只会清除手机配对，请到原电脑手动移除授权。
- 换手机、清除应用数据或卸载前，请先导出可用的 JSON 备份，复制到手机以外的安全位置。恢复时选择原备份文件，再按页面提示核对和同步。中途退出、取消或写入失败时，请勿使用未完成的文件。
- 如果 1.3 已在这台手机上保存离线副本，新版本首次打开对应地址时可读取其中的菜谱数据。应用不会运行旧副本中的网页脚本，也不会用旧副本替代当前电脑接口。

局域网地址输入框仅接受以 `10.`、`192.168.` 或 `172.16.` 至 `172.31.` 开头的私网 IPv4 地址。默认使用局域网 HTTP，传输没有 TLS 加密。请只在可信的家庭网络使用，避免把服务暴露到公网。同步失败时请检查地址、端口、电脑程序、网络隔离和专用网络防火墙设置。

## 后台自动同步

在「同步中心 → 后台自动同步」中查看开关、上次检查时间及结果。默认启用，完成连接并核对菜谱本后才安排任务。关闭只影响后台任务，仍可打开应用同步。单机模式不安排同步。若在系统设置中强行停止应用，重新打开一次即可重新检查调度。

- 应用交给系统安排约 15 分钟一次的周期任务。手机有待同步内容或 Wi-Fi 恢复时还会申请一次提前检查。任务可跨重启保留，无需常驻服务。省电策略、待机状态、厂商限制和网络条件可能推迟任务，不能保证准点运行。[Android 周期任务](https://developer.android.com/reference/android/app/job/JobInfo.Builder#setPeriodic(long))、[网络恢复回调](https://developer.android.com/reference/android/net/ConnectivityManager#registerNetworkCallback(android.net.NetworkRequest,%20android.app.PendingIntent))
- 局域网后台只连接同一 IPv4 子网内的指定电脑。Android 9 及以上申请 Wi-Fi 任务，Android 8 使用非计费网络约束，再检查活跃网络。两者均实际检查 Wi-Fi，拒绝蜂窝网络与 VPN。请求绑定到选定的 Wi-Fi 网络，不使用代理，不跟随重定向。路由器访客隔离、跨子网、VPN 或将 Wi-Fi 标为按流量计费都可能影响后台同步。[Android 网络连接](https://developer.android.com/reference/android/net/Network#openConnection(java.net.URL,%20java.net.Proxy))
- 局域网每轮前后台同步先匿名检查电脑返回的菜谱本标识，再由内置脚本决定是否使用配对凭据。此步骤可发现地址被其他电脑占用，无法替代加密或可信网络。电脑休眠或暂时失联时，任务申请从 1 分钟起指数退避。冲突或菜谱本变更需要手动核对，授权失效时暂停任务并等待重新配对。
- 云端任务允许手机的默认互联网连接，使用 HTTPS 请求。系统的流量节省、后台限制及网络故障可能推迟同步。云端授权失效后请在应用内重新连接。切换到其他模式后，旧模式不再安排任务。
- 「需要核对时提醒」默认开启，冲突、换本和配对失效时提醒。「同步完成时提醒」默认关闭，仅当内容发生更新时生效。Android 13 及以上可点「允许通知」请求系统授权，若系统不再弹窗则进入应用通知设置。未授权不影响同步。点通知可进入同步中心，若正在编辑则先保留当前操作。[Android 通知权限](https://developer.android.com/develop/ui/compose/notifications/notification-permission)

## 权限与交互

- 应用声明联网、读取网络状态、接收开机完成广播和发送通知四项权限。无需定位、读取 Wi-Fi 名称或访问整个存储空间。相册图片、JSON 备份、TXT 和 MD 模板通过系统文件选择器授权。手机备份在原生层限制为 256 MiB，模板限制为 64 KiB UTF-8 文本。网页使用严格 UTF-8 解码。完整备份超限时停止导出，保留本机数据。
- 实践记录可调用系统相机。相机通过临时授权写入应用私有文件，无需向菜谱应用授予相机权限。如果相机无法启动或没有生成有效照片，可从相册选择。主动取消拍照会直接返回。
- 做饭时可开启常亮，仅在应用位于前台时生效。退出做饭模式或切至后台时恢复系统熄屏设置。
- 长按、拖动等交互由网页处理。输入框可使用系统选字、复制和粘贴。返回键优先回退网页历史。打开外部 HTTP 或 HTTPS 来源链接前会请求用户确认。

## 接口与实现

前台应用用户代理包含 `MakabakaAndroid/1.7.0 MakabakaLocal/1.7.0`。局域网模式沿用用户填写的电脑地址作为页面来源。单机与云端使用 APK 内置的虚拟来源 `https://appassets.androidplatform.net`，选择时加载 `/?mode=solo` 或 `/?mode=cloud`，下次启动加载 `/` 由网页恢复上次使用方式。该域名的页面与资源直接从 APK 返回。对虚拟来源的局域网 API 请求会被拒绝。

| 请求 | 行为 |
| --- | --- |
| 网页入口、JS、MJS、CSS 和内置图片 | 只从签名 APK 的 `assets/web/` 读取 |
| `/background.html` 与 `/background.js` | 禁止前台加载 |
| 局域网同源 `/api/*` 子请求 | 由 WebView 直接请求电脑端，离线时按网页同步逻辑处理 |
| 局域网 `GET /__offline/recipes` | 只读同地址 1.3 归档中的 `api/recipes`，没有副本时返回 404 |
| 虚拟来源的云端请求 | 只允许 `POST` 和预检 `OPTIONS` 请求 `https://<项目标识>.supabase.co/rest/v1/rpc/mkbk_sync`。项目标识须为 20 位小写英文字母或数字。禁止查询参数、重定向和顶层导航 |
| 其他站点和未许可的本地路径 | 拦截访问，禁止载入外部脚本和文件路径 |

应用通过 `WebView.postWebMessage` 将 `makabaka:template-port` 通道交给对应来源的顶层页面。主页面重新导航或关闭时通道作废。网页通过端口收发 JSON 字符串。模板导出和手机备份均需用户在系统保存窗口选择目标文件，不依赖电脑在线或配对验证。

| 端口命令 | 行为 |
| --- | --- |
| `{type:'backupStart',bytes}` | 指定 UTF-8 总字节数，等待系统保存窗口返回和 `ready` |
| `{type:'backupChunk',index,data}` | 从 0 起按序发送，单块原始数据最多 48 KiB，使用标准 Base64 编码，收到 `chunk` 后再发下一块 |
| `{type:'backupEnd'}` | 核对累计字节数并关闭文件，收到 `saved` 才算完成 |
| `{type:'backupAbort'}` | 终止当前写入 |
| `{type:'saveTemplate',format,text}` | 导出模板，格式为 `txt` 或 `md` |
| `{type:'keepAwake',enabled:true}` | 布尔值控制前台屏幕常亮 |
| `{type:'changeComputer'}` 或 `makabaka://disconnect` | 局域网模式先尝试撤销原配对，检查本机授权清理状态后返回选择页。虚拟来源返回选择页会取消后台任务，保留本机资料及连接配置 |
| `{type:'bgInfo'}` | 返回后台任务设置、调度与通知授权状态 |
| `{type:'bgConfigure',enabled,notifyConflict,notifySuccess,requestPermission}` | 更新三个开关，按用户选择请求通知权限 |
| `{type:'bgPending'}` | 标记本地有修改，申请提前检查 |
| `{type:'bgConnected',pending}` | 记录当前已配对来源及是否仍有待同步内容 |
| `{type:'bgUnpair'}` | 取消任务、Wi-Fi 回调和提醒，保留本机菜谱 |

备份回包包含 `type=backupResult`、`status`、`next` 和 `message`。除上述成功状态外，还可能返回 `cancelled`、`busy` 和 `error`。恢复备份使用 `input type="file" accept=".json,application/json"`。

后台设置回包为 `bgState`，包含 `enabled`、`notifyConflict`、`notifySuccess`、`permission`、`scheduled`、`lastAt` 和 `lastStatus`。还可能携带调度提示 `message` 或点击通知时的一次性标记 `openCenter`。初始时间为 0，状态为空。仅后台任务产生的结果更新上次检查记录。

### 后台任务边界

`SyncJobService` 与活动使用同一应用进程及所选来源的 WebView 存储。每次任务只创建一个临时 WebView。只从 APK 载入 `background.html`、`background.js` 和获准的同步脚本，不开放导航、文件选择或前台消息通道。专用 `makabaka:background-port` 只接收 `bgResult`，状态限定在 `synced`、`idle`、`retry`、`conflict`、`pair`、`confirm`、`unpaired`、`busy` 和 `error`。

局域网后台 WebView 阻止直接联网。原生层只代发同源 `GET /api/status`、`GET /api/recipes` 和 `POST /api/sync`。普通用户只发起读取请求。匿名检查不含凭据。上传时按字节偏移调用固定脚本读取快照，每块至多 48 KiB，累计限制为 256 MiB。

云端后台 WebView 直接使用受限的项目 RPC 接口，与前台采用相同的 HTTPS 地址与请求方法检查。普通用户仅通过 RPC 读取公开菜谱和检查状态。任务参数只保存页面来源，不传递云端项目配置、密钥、订阅码或菜谱。应用回到前台、系统取消或超过 150 秒时，任务会停止传输并释放页面、端口与回调。系统调用 `onStopJob` 后由返回值控制重试，避免二次完成任务。[Android 停止任务回调](https://developer.android.com/reference/android/app/job/JobService#onStopJob(android.app.job.JobParameters))

## Windows 构建

准备 JDK 17、Android SDK Platform 35、Build Tools 35.0.0 以及配套网页源文件。构建脚本默认从上一级目录里的 `app\web` 打包公开静态文件。如目录结构不同，请用 `-WebDir` 指定含 `index.html` 的实际目录。在此目录中运行 PowerShell 命令，替换示例路径。

```powershell
.\build.ps1 -Jdk 'D:\tools\jdk-17' -Sdk 'D:\tools\android-sdk' -WebDir '..\app\web' -CreateKey
```

仅在首次生成独立签名时使用 `-CreateKey`。本版默认产物为上一级目录中的 `android-build\makabaka-1.7.apk`。若未预设密码，脚本在 `android-build\signing` 创建 `recipe.p12` 和 `password.txt`。请分别安全备份，限制访问并避免纳入源码或分发包。也可通过进程环境变量 `MAKABAKA_KS_PASS` 提供密码，用 `-KeyStore` 和 `-KeyAlias` 指定现有密钥库及别名。

发布升级版需沿用原签名并递增 `AndroidManifest.xml` 的 `versionCode`。源码不含私钥。用不同签名构建的 APK 无法直接覆盖现有版本，请勿为此卸载仍有待同步数据的应用。若有原签名和旧安装包，可运行以下命令比对签名证书、包名与版本编号。

```powershell
.\build.ps1 -Jdk 'D:\tools\jdk-17' -Sdk 'D:\tools\android-sdk' -WebDir '..\app\web' -PreviousApk '..\android-build\makabaka-1.6.apk'
```

可用 `-OutDir` 更改产物目录，或用 `-BuildTools` 与 `-AndroidJar` 分别指定独立工具目录和平台文件。

## 验收范围

构建脚本会验证地址与来源、模板文件、分块备份、同源请求分流、旧版数据入口、后台地址与网络限制、匿名检查、上传分块、重试与通知分类、网页资源逐字节一致性、DEX、APK 签名和文件对齐。

未在安卓真机或模拟器上执行安装和交互测试。实机验收时建议核对旧版覆盖升级、断网冷启动、编辑和备份恢复、相机和相册、常亮及地址切换。后台需在 Android 8、9 和 13 及以上分别验证 Wi-Fi 重连、切换到蜂窝网络、前台接管、重启及强停后重开、通知权限与两类提醒、点通知进入同步中心，以及两端同时修改时的冲突处理。
