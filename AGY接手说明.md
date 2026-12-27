# 玛卡巴卡菜谱 1.7 · AGY 接手说明

把完整包解压到使用者的 Windows 电脑。用 AGY 打开含有本文件、`app`、`runtime` 和 `启动菜谱.cmd` 的文件夹，把下面这段话发给它。

> 请读根目录的《AGY接手说明.md》，先执行离线检查，判断本机能否直接使用已有的 AGY 入口。能直接用就帮我配置，保留现有菜谱和其他设置。若缺少兼容的命令行工具，先说明缺什么、能否用手动交接。请分别报告离线检查、真实调用和视频读取的结果，没有验证的项目明确标出。

## 云端模式

视频解析仍在维护者的电脑运行。云端不会托管 AGY 或模型密钥，手机端云模式不远程执行电脑命令。设置工具时返回电脑本地菜谱，配置完成再切回管理员云端网页。云端开通另见 cloud/使用说明.md。请勿把令牌、JSON 备份、订阅码或 data 目录粘贴给模型。不要自行开通付费服务。

## 先检查本机

在解压目录打开 PowerShell，运行以下两行。无需另装 Node.js。第一行只检查程序路径，第二行使用模拟进程、内存数据和本机测试接口，不会调用真实模型。

```powershell
.\runtime\node.exe --input-type=module -e "import { cliStatus } from './app/video.mjs'; console.log(cliStatus())"
.\runtime\node.exe --test tests/cli.test.mjs tests/prompts.test.mjs tests/video.test.mjs
```

1. 若显示 `agy: true`，菜谱服务已找到可执行文件。核对本机工具的身份、版本及帮助信息是否支持下文参数。能找到程序还不能证明它能登录、处理请求或读取视频。
2. 若显示 `agy: false`，先用 `Get-Command agy.exe -All -ErrorAction SilentlyContinue` 查找。程序只在绝对路径中寻找同名的原生 `agy.exe`，不使用当前工作目录和批处理包装脚本。检查有无指向旧路径的 `MAKABAKA_AGY`，它优先于 PATH。若已找到可信的兼容程序，可在同一 PowerShell 窗口设置 `$env:MAKABAKA_AGY = 'D:\实际安装目录\agy.exe'`，替换为真实路径后重跑检查，再从这个窗口启动菜谱。此设置只对当前进程及其子进程生效。
3. 如果只有桌面聊天窗口，直接使用「视频导入 → 手动交接」。点「复制任务给 Agent」，交给 AGY，将返回的菜谱 JSON 粘回原页并点「读取结果」。不需要先搭建服务。

## 配置和验证

- 先看菜谱是否已启动，默认本机地址为 `http://127.0.0.1:3789`。需要试用时运行 `.\临时预览.cmd`，预览只在本机生效，退出即清空。正式使用时运行 `.\启动菜谱.cmd`。已使用旧版时先按《使用说明.txt》备份、迁移原有数据。不要同时启动两个版本。
- 在电脑本机网页进入「设置 → 视频解析 → 本地 Agent」，选择「Antigravity CLI（AGY）」并保存。保留已有模型配置。若原先配置了自定义 HTTP 服务，切换前先与使用者确认是否替换。手机触发命令行默认关闭，由使用者自行决定是否启用。
- 电脑本机的 `GET /api/status` 可检查 `cli.agy`、`agentType` 和 `video.agent`。只报告这三个字段，完整响应可能含配对码。不要打印密钥、登录凭据或分享 `data` 文件夹。
- 真实调用可能使用账号额度。按使用者授权，在「视频导入 → 本地 Agent」先用一条允许处理的链接和准确字幕生成草稿，检查正文、食材和注解，无需保存。再用可公开访问且有权处理的链接测试一次**不填字幕**的导入，核对视频中的具体细节。能够整理字幕只说明文字通道可用。无法读取视频时如实报告，不能凭标题生成。
- 只有解析工具明确判断为原素材提到的知识才标为 `video`。额外建议、解释和估算标为 `model`，同一步可同时出现两者。对照原视频检查，用户可以在草稿里更正。

## 已有入口

| 用途 | 所在位置 | 对接方式 |
| --- | --- | --- |
| AGY、Codex 命令行 | `app/cli.mjs` | `findCli` 查找程序，`runCli` 在临时目录中启动一次任务。没有接管已有桌面会话 |
| 视频请求与返回值校验 | `app/video.mjs` | `parseVideo` 选择解析方式，`validateDraft` 校验菜谱。手动交接使用 `manualPrompt` 和 `manualDraft` |
| 服务及配对权限 | `app/server.mjs` | 自动解析使用 `POST /api/video`，本地工具的 `provider` 为 `agent`。手动交接使用 `POST /api/manual/prompt` 和 `POST /api/manual/draft` |
| 模板与来源 | `app/web/defaults.mjs`、`app/web/compose.mjs`、`app/web/catalog.mjs` | 使用当前模板、单次要求及固定规则。已有模板编辑页，无需另装提示词文件 |
| 文档 | `app/VIDEO.md`、`app/SERVER.md` | 完整请求、响应、字段限制、备份说明和权限范围 |

程序为 AGY 传入以下固定参数。可对照本机版本核验。

```text
--mode plan --sandbox --disable-slash-commands --print-timeout 110s --input-format stream-json --output-format stream-json
```

每次任务向标准输入写入一行 `{"event":"user","message":{"content":"完整任务"}}`。程序读取标准输出中的 `result` 事件，要求 `result.status` 为 `SUCCESS`，`result.response` 为包含菜谱 JSON 的字符串。若本机协议不兼容，先记录实际差异，保留现成的手动入口、权限限制和原有数据。常规接入无需改 APK。

## 可选的自定义 HTTP 入口

仅当已有兼容的本机服务或使用者明确选择自建适配器时采用。菜谱程序向所配置的回环地址发送 POST，例如 `http://127.0.0.1:8791/recipe`。这个地址只是示例，交接包没有启动任何额外的常驻服务。

```json
{
  "version": 1,
  "url": "https://video.example/recipe",
  "transcript": "",
  "prompt": "程序传入的完整菜谱生成提示词"
}
```

适配器应使用收到的 `prompt`，将链接和字幕作为素材处理。成功返回菜谱对象或 `{"recipe":{...}}`，无法读取时返回 HTTP 422。不要把地址、字幕或模板拼接成终端命令。注解示例与完整字段见 `app/VIDEO.md`。

## 1.7 手机端与同步

仅电脑本机和配对为管理员的设备可使用视频导入。本地命令行工具允许手机调用时，仍限管理员。普通用户无权通过接口触发模型或访问管理员设置。不要把普通用户的个人备份交给模型。

安卓客户端的页面随 APK 发布。修改网页后如果要同步改变手机界面，需用原签名重新构建 APK。仅对接本地 Agent 时优先沿用现有接口，保持同步协议不变。电脑关闭时，视频解析暂不可用。手机备份包含提示词和个人照片，不应将整个备份当作视频解析素材发送给模型。


管理员的手机后台同步只会访问状态、菜谱和同步接口。它不会自动调用 AGY 或大模型。电脑登录自启动仅启动菜谱服务，不启动 AGY。涉及授权、访问网络和电脑自启动选项的调整由使用者决定。
