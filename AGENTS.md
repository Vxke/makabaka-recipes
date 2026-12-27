# AGENTS.md — 玛卡巴卡菜谱 1.7 项目交接与开发指南

本仓库为 **玛卡巴卡菜谱 1.7（Makabaka Recipes v1.7.0）** 完整源码与本机 B站只读视频解析适配器。供后续 AI 编程助手（GPT / Codex / Antigravity 等）快速接手开发。

## 1. 技术栈与目录结构

- **零第三方 npm 依赖**：服务端纯原生 **Node.js 24+ ESM**（无 `package.json` / `node_modules`），前端纯原生 HTML/CSS/ESM JS + IndexedDB。
- 本机正式运行目录含未入库的 `runtime/node.exe`（便携 Node 24）和 `data/`（用户菜谱、备份、配对设备与 `config.json`，已通过 `.gitignore` 严格隔离，切勿提交到版本库）。

| 路径 | 职责说明 |
| --- | --- |
| `app/server.mjs` | 主 HTTP 服务（默认端口 `3789`，`--solo` 仅监听 `127.0.0.1`，`--memory` 内存演示），含配对鉴权、原子写入队列、离线包与 API 路由 |
| `app/bili-adapter.mjs` | 新增的本机只读 **B站视频解析 HTTP 适配器 v2**（监听 `127.0.0.1:8791/recipe`），支持 `BV`/`av`/`?p=分P`/`b23.tv`，按时长自适应三档（短视频 `<=3.5m` 72帧中清、`3.5~15m` 48帧高速、`>15m` DASH 纯音频流）调用本机多模态 CLI 解析并阅后即焚 |
| `app/video.mjs`、`app/cli.mjs` | 视频草稿提取与严格白名单字段/来源校验（`source`: `video` / `model`），支持本地 HTTP Agent、CLI（`agy` / `codex`）、Gemini API、Chat Completions 及手动交接 |
| `app/library.mjs`、`app/persistence.mjs`、`app/history.mjs`、`app/cloud-backup.mjs` | 菜谱本校验、双角色（`admin` / `reader`）令牌摘要、Windows 目录互斥与原子落盘、30 天本地日备份与云端本地镜像备份 |
| `app/web/` | 电脑网页与安卓 APK WebView 共用的前端源码（`modes.js` 三模式切换、`cloud.mjs` Supabase RPC、`sync-engine.mjs` IndexedDB 同步、`merge.mjs` 三方合并、`cook.js` 做饭模式与并行倒计时、`tips.js` 通用注解库、`records.js` 实践打卡） |
| `cloud/` | Supabase Free 云端同步脚本（`init.sql` 创建私有 `mkbk_private` 架构与唯一公开 RPC `public.mkbk_sync`，`rotate-admin.sql` / `rotate-reader.sql` 轮换凭据） |
| `tests/` | 内置 Node Test Runner 单元测试（`cli.test.mjs`、`prompts.test.mjs`、`video.test.mjs`） |
| `AGY接手说明.md`、`app/SERVER.md`、`app/VIDEO.md`、`cloud/使用说明.md` | 完整的接口契约、字段长度限制、同步状态机与安全边界文档 |

## 2. 运行与测试命令

在已装 Node.js 24+（或本机带 `runtime\node.exe`）的环境下直接运行，不会触碰真实 `data/` 目录：

```bash
# 运行全部自动化单元测试（19 项契约与回环集成测试）
node --test tests/cli.test.mjs tests/prompts.test.mjs tests/video.test.mjs

# 启动内存演示服务（端口 3791，退出即清空，不读写 data/）
node app/server.mjs --memory --port=3791
```

Windows 日常使用双击 `单机启动.cmd`（自动拉起后台 `app/bili-adapter.mjs` 与 `127.0.0.1:3789` 单机服务）或 `启动菜谱.cmd`（家庭局域网模式）。

## 3. 关键开发红线（修改前必读）

1. **保持 APK 与云端同步协议兼容**：安卓端（`玛卡巴卡菜谱-1.7.apk`）内置了 `app/web/` 静态资源并直接调用 `/api/status`、`/api/recipes`、`/api/sync` 及 Supabase `public.mkbk_sync`（`schema: 2`）。若修改服务端或 `cloud/init.sql` 数据结构，需保持向后兼容；若需更新手机端界面，须用原签名重打包 APK。
2. **双角色白名单隔离**：普通用户（`reader`）严禁下发管理员的 `favorite`、`records`（实践记录与成品照）、`sourceUrl`、`promptSettings` 和 `trash`。新增菜谱字段时必须在 `server.mjs` 的 `sharedRecipe` 与 `cloud/init.sql` 的 `mkbk_private.to_reader` 同步确认公开范围。
3. **安全边界**：外部视频链接、字幕、提示词一律视为不可信输入；禁止将用户输入拼接到 shell 命令；本地 HTTP 适配器仅限绑定 `127.0.0.1` 并严格校验出站公网 IP。
