# 玛卡巴卡菜谱 1.8

电脑网页管理菜谱、分类、通用注解和视频导入。安卓端提供左侧分类、右侧菜品的菜单，可切换列表与大图，长按跨分类移动，在步骤下添加批注或左滑删除。设备无需注册或选择角色。

[安装与升级](使用说明.txt) · [图解](三种模式与云端开通图解.html) · [电脑服务](app/SERVER.md) · [安卓构建](android/README.md) · [云端开通和升级](cloud/使用说明.md) · [视频导入](app/VIDEO.md) · [本地工具接入](AGY接手说明.md)

## 运行

使用 Node.js 24。以下命令启动仅本机可用的内存演示，关闭后丢弃修改。

```powershell
node app/server.mjs --memory --no-open
```

在电脑打开 http://127.0.0.1:3789 查看管理页，加上 `?view=phone` 可以预览菜单。模拟页面沿用当前连接的权限。真实配对、离线和后台同步请使用 APK 或下方的联调测试。

在正式保存菜谱的电脑上，局域网共享运行 `node app/server.mjs`，仅电脑本机使用运行 `node app/server.mjs --solo`。原有 Windows 启动脚本依赖 `runtime/node.exe`，运行时随完整包提供。保留仓库中的 B 站适配器及其启动方式，单独启动可运行 `node app/bili-adapter.mjs`。

## 数据与兼容

- 网页本机可维护整本。1.8 手机配对码只授权公开菜谱的分类调整和步骤批注增删。服务端与云端从原菜谱提取并验证这些变化，保留网页私有资料、模板、回收站和设备外的内容。
- 旧协议的 `admin` 和 `reader` 标识继续用于连接兼容和本机存储隔离。1.7 的只读凭据不会因为升级而获得写入能力。使用新版配对码或手机连接码启用同步。旧版私人笔记、收藏与实践记录保留在原设备。
- 设备共享内容和私人资料分开处理。手机先把新批注及分类写入 IndexedDB，再由前台或后台按版本同步，冲突时暂停。保留上一轮同步基线和请求编号，避免重试重复写入。
- 单机模式只在当前设备保存。云端从 1.7 升级时先备份，在原项目执行 `cloud/init.sql` 并保存新手机密钥，具体步骤见云端文档。

## 测试

```powershell
node --test tests/*.test.mjs
npm install --no-save --ignore-scripts playwright-core
node qa18/verify.mjs
```

浏览器测试使用本机 Chrome，可通过 `MK_CHROME` 指定路径。按 [SQL 测试说明](qa17-sql/README.md) 安装内存测试依赖后，再执行以下命令。

```powershell
node qa17-sql/verify.mjs
node qa17-sql/integration.mjs
node qa18/cloud.mjs
```

联调测试使用示例菜谱和内存服务，云端测试将请求拦截到内存 PostgreSQL。旧版网页交互脚本保留作历史参考，其中部分选择器、角色和权限断言只适用于旧版。安卓真机覆盖安装、后台调度、真实 Supabase 和外部工具需在实际环境单独验证。

## 分发

完整包附带 `app/`、`cloud/`、启动脚本、Windows x64 Node.js 运行时、许可文件、指南和 1.8 APK。构建后续 APK 时沿用原签名并递增版本号。请勿提交或分发用户的 data 文件夹、备份、签名私钥、密码、模型密钥或云端项目凭据。
