# 云端 SQL 离线回归

测试需要 Node.js 24 和 PGlite。进入本目录执行以下命令。

```powershell
npm install @electric-sql/pglite@0.6.4 --prefix . --ignore-scripts --no-audit --no-fund --no-save
node verify.mjs
node integration.mjs
```

`fixture.mjs` 在内存中启动 PostgreSQL 兼容的 PGlite，创建演示角色，执行随附的 SQL，并以 anon 身份调用同步函数。使用内置示例，不写数据库文件，不需要 Supabase 账号或真实令牌。安装依赖后，测试本身无需联网。

integration.mjs 直接调用正式前端 cloud.mjs，通过进程内请求适配器与内存 SQL 联调空白初始化、生成手机连接码、首道菜上传、手机分类与批注同步、权限和冲突。

verify.mjs 覆盖首次初始化、重跑、旧连接升级、公开字段过滤、特殊字符及长度校验、批注与分类写入限制、重复请求、版本校验、回收站保护、凭据轮换和历史上限。该验证不包含托管平台的 API 网关、跨域、流量和服务超时，也不能替代真机测试。
