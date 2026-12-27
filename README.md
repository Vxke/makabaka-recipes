# 玛卡巴卡菜谱 1.7

本项目含一个 Windows 电脑端服务、响应式网页和 Android WebView 客户端。正式服务在程序目录旁保存 JSON 文件。手动录入无需外部模型，安卓端内置页面和本地可写菜谱本，通过家庭局域网与电脑自动同步。请先阅读使用说明中的升级步骤。

## 1.7 三种模式

桌面命令行使用 `node app/server.mjs --solo` 时仅监听本机，通过原有 `data` 目录持久化。默认启动保留家庭局域网模式。安卓原生入口可以直接打开独立的单机本或云端项目。

仓库没有附带 Node.js 运行时。直接从源码运行时，请使用下面的命令。使用 Windows 启动脚本时，先将 Node.js 24 的可执行文件放在 `runtime/node.exe`。`单机启动.cmd` 和 `启动菜谱.cmd` 会同时启动仓库中的 [B 站只读解析适配器](app/bili-adapter.mjs)。如需单独启动适配器，可执行 `node app/bili-adapter.mjs`，默认接口为 `http://127.0.0.1:8791/recipe`。适配器的运行要求见 [项目交接指南](AGENTS.md)。

- app/web/modes.js 固定本次运行的模式与身份，app/web/cloud.mjs 仅调用指定 HTTPS Supabase 项目 RPC。管理员使用项目自己的凭据，普通用户使用只读订阅码。应用不含平台管理密钥。
- app/web/sync-engine.mjs 负责有版本条件的写入、回执、合并与本机快照。单机、局域网、各云项目及阅读者数据分开保存。云端只接受管理员上传，服务端构造普通用户公开视图。电脑管理员浏览器打开并同步后，由 app/cloud-backup.mjs 另存本地快照。
- 云端托管、配额、初始化脚本及凭据轮换见 [开通说明](cloud/使用说明.md)。单次整本上传上限 32 MiB。云端照片和管理员资料会进入维护者的 Supabase 项目。普通用户个人资料仅在设备本地。
- 云端测试请先按 [SQL 测试说明](qa17-sql/README.md) 安装对应依赖。在源码根目录安装 playwright-core 后可执行 node qa17/verify.mjs。通过 Playwright 拦截演示地址，接入内存 PostgreSQL，覆盖管理员、阅读者、备份、队列、冲突与后台交互。仅用演示数据，无需真实项目。安卓 WebView 调度和真实托管网关需另在目标环境验证。

## 运行与验证

电脑服务使用 Node.js 24.16.0，运行时无需 npm 依赖。在源码根目录执行以下命令。

```powershell
node app/server.mjs --memory --no-open
```

浏览器打开 http://127.0.0.1:3789 进行仅本机的临时预览。要在最终使用者电脑上持久保存并支持手机连接，改用 `node app/server.mjs`。详见 [服务说明](app/SERVER.md)。

```powershell
node --test tests/*.test.mjs
```

以上测试使用内存文件系统、回环网络和模拟进程。网页联调脚本 `ui.mjs` 另需 playwright-core 和本机 Chrome。执行 `npm install --no-save playwright-core`，建立临时截图目录 `art`，再运行 `node ui.mjs`、`node tips-ui.mjs`、`node organize-ui.mjs`、`node prompts-ui.mjs`、`node records-ui.mjs`、`node cook-ui.mjs`、`node offline-ui.mjs`、`node sync-ui.mjs`、`node sync-edge-ui.mjs`、`node sync-offline-ui.mjs`、`node automatic-ui.mjs`、`node background-ui.mjs` 和 `node restart-ui.mjs`。支持用环境变量 MK_CHROME 指定浏览器路径。

## 1.6 管理员与普通用户

- 电脑回环地址为本机管理入口，在「设置 → 设备与存储」分别显示两种配对码。服务端按配对凭据决定权限。升级后请为旧客户端重新配对，见使用说明。
- 管理员沿用双向同步与原手机存储。普通用户使用受限的公开数据视图，前台和后台只读取公共菜谱。视频导入、管理操作、库同步提交和管理备份对普通用户关闭。
- 普通用户的个人资料按本地环境、来源地址与菜谱本分区。收藏、步骤批注、实践记录和照片保存在本机，应用与浏览器各自保存。修改公共步骤时优先按原步骤编号定位，无法确定对应关系的批注保留待关联，菜谱移除后本机还能查到个人内容。
- 个人 JSON 备份独立于管理端，恢复前需要配对同一本公共菜谱。备份不含菜谱正文和凭据，但包含个人记录、所关联步骤的原文和照片。断开配对不会清空本地资料，请勿在共享设备存放隐私内容。
- 安装 playwright-core 后运行以下脚本。它们通过本机回环地址启动内存服务，使用独立浏览器环境和演示数据。安卓页面联调不能代替真机安装和后台调度测试。

~~~powershell
node qa16/verify.mjs
node qa16/switch.mjs
node qa16-readerui/verify.mjs
~~~

## 1.5.2 同步、存储与交互逻辑修复

本版修复审查列出的 19 类问题。先按使用说明保留每台手机的备份和原电脑 data 的完整副本。请关闭旧网页，停止旧服务，配套升级电脑端及全部手机。不要用旧版服务打开新版目录。

- 前台和后台先匿名核对目标。同步历史最多保留 512 个提交编号。缺少可信的共同版本时，手机保留原件并暂停自动同步。恢复和迁移使用独立合并逻辑。上传前在 IndexedDB 保存请求编号和已发送内容，先核对回执，再合并后续操作。
- 电脑端在 app/persistence.mjs 中实现目录互斥、原文件替换及中断恢复。回收站以每次删除的编号区分重试和重新删除。步骤、食材、注解带有可选行编号，无法确定对应关系的旧版内容需要核对。
- 详情、表单和确认框绑定打开时的菜谱本及编辑对象。同一新建表单在请求结果不明时凭本次编号核对，已确认的提交不再新建。主动关闭后重开属于新的提交。手动视频交接会核对提示词变化。
- 完整手机备份上限 256 MiB，超过上限停止导出。导入前检查 UTF-8 编码和数据结构。请另外保留多个日期的副本，格式验证不能识别所有合法文字中的误改。

新增回归脚本也使用上述网页测试环境。请从源码根目录运行，截图和结果保存在脚本所在目录。旧版样本只含示例菜谱。

~~~powershell
node qa152/protection.mjs
node qa152/rollback.mjs
node qa152/phone-tests.mjs
node qa152/stress.mjs
node qa152-edit/verify.mjs
Push-Location qa152
node legacy.mjs
Pop-Location
~~~

## 1.5.1 界面与交互修订

1.5.1 修复 16 项检查反馈，无新权限、存储格式和模型接入要求。回收站操作核对打开时的版本和删除时间，旧请求在版本变化后需重新确认。误删步骤或单条注解可在当前编辑中撤销，失效引用可保留文字与来源。倒计时识别分数时长，不确定的时间留给用户选择。视频导入支持停止等待，已启动的外部任务可能继续运行。

安装上述网页测试依赖后，可在源码目录执行以下回归。程序使用内存服务，按脚本生成 qa151 开头的测试截图目录。

~~~powershell
node ui-fixes151.mjs
node note-fixes151.mjs
node cook-fixes151.mjs
node sync-fixes151.mjs
~~~

## 1.5 自动同步

- 安卓通过 JobScheduler 安排定期和单次检查。SyncJobService 只在任务执行期间载入 APK 内的 background.html，读取同一 WebView 数据源。后台任务不创建第二套菜谱库。相关平台限制、重新调度和真机验证见 [Android 说明](android/README.md)。
- app/web/sync-engine.mjs 封装 1.4 存储协议、原子版本校验、自动合并和后台交换。background.js 接受一次原生通道请求，返回状态。automatic.js 提供设置与通知偏好。后台不会自动决策冲突或更换菜谱本。
- app/autostart.mjs 负责 Windows 当前用户登录后启动服务。临时预览没有真实自启动适配器。自动化测试使用内存适配器，浏览器测试通过模拟的原生消息通道验证。未验证物理手机、厂商省电设置和真实 Windows 登录流程。
- 验收时先在接收者的电脑与手机完成一次同步，确认配对被记住。停止电脑服务，手机保存带照片的实践记录后返回系统桌面。重新登录 Windows，保持两端在同一网络，暂不打开手机应用。在网页确认新记录出现后，再从电脑改一道菜。待后台检查完成，将手机断网后打开应用，核对本机内容。

## 目录

- `app/web/records.js` 展示实践记录，`cook.js` 负责做饭模式和分步计时，`offline.js` 处理原生消息与离线只读界面。
- `app/offline.mjs` 保留 1.3 旧版归档接口。1.4 起内置网页文件，手机启动无需电脑提供静态资源。
- phone.js 使用 IndexedDB 事务保存菜谱、上次成功同步的版本和待同步清单。merge.mjs 按共同版本合并，sync-ui.js 提供冲突处理、独立备份和回收站。library.mjs 负责授权和同步校验，history.mjs 管理每日与恢复前快照。
- 浏览器模拟与 JVM 校验无法替代安卓真机验收。在真机上需核对覆盖安装、重启、同网配对、进入系统文件选择器、导出再恢复及低存储情况。
- `app/web/` 是网页源文件，修改后刷新即可。内置图片和 Lucide 图标随包提供，无需远程素材。
- `app/examples.json` 为初始示例。已存在的用户菜谱不受它的变更影响。
- `app/web/catalog.mjs` 负责 1.0 数据迁移、自定义分类、排序和注解引用。网页交互见 `organize.js` 和 `tips.js`。
- `app/server.mjs` 包含静态网页、配对、设置、菜谱接口和文件维护。
- `app/web/defaults.mjs` 定义 V2 正文和固定规则。服务端和前端预览共用 `app/web/compose.mjs`。模板编辑器见 `app/web/prompts.js`。
- `app/video.mjs`、`app/cli.mjs` 负责视频任务、工具适配、返回值校验。见 [接入说明](app/VIDEO.md)。
- `android/` 含 Java 客户端、资源、测试和 PowerShell 编译脚本。详见 [Android 编译](android/README.md)。源码包不包含签名私钥。

## 分发

将 `app` 目录及启动脚本置于发布根目录，附带 Windows x64 的 Node.js 24.16.0 可执行文件至 `runtime/node.exe`，保留 `app/LICENSE-node.txt`、`app/LICENSE-icons.txt`。发布前检查启动脚本所引用的文件是否齐全。请勿打包 `data` 目录、开发账号、签名凭据和临时测试输出。
