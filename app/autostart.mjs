// 仅对当前 Windows 用户生效。启动项默认关闭，只有用户点开开关才创建快捷方式。
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { win32 } from 'node:path'
import { fail } from './catalog.mjs'

const runFile = promisify(execFile)

// 命令是固定文本，路径和端口用环境变量传入，不把用户目录拼入脚本或交给 cmd 解释。
// 仅操作固定文件名。目标、工作目录、说明及参数任一不符都不得覆盖或移除。
const script = `
$ErrorActionPreference = 'Stop'
$folder = [Environment]::GetFolderPath([Environment+SpecialFolder]::Startup)
if (-not $folder -or -not [IO.Directory]::Exists($folder)) { 'unavailable'; exit }
$path = [IO.Path]::Combine($folder, 'Makabaka Recipes.lnk')
$tag = 'Makabaka Recipes - Personal startup'
$prefix = [string][char]34 + $env:MKB_ENTRY + [char]34 + ' --no-open --port='
$desired = $env:MKB_PORT
if ($env:MKB_SOLO -eq '1') { $desired += ' --solo' }
$action = $env:MKB_ACTION
$shell = New-Object -ComObject WScript.Shell
function Get-RecipeMode($link) {
  if ($link.Description -cne $tag -or $link.TargetPath -ine $env:MKB_NODE -or
      $link.WorkingDirectory -ine $env:MKB_FOLDER -or -not $link.Arguments.StartsWith($prefix)) { return }
  $value = $link.Arguments.Substring($prefix.Length)
  if ($value -cmatch '^([1-9][0-9]{0,4})( --solo)?$' -and [int]$Matches[1] -le 65535) { return $value }
}
if (Test-Path -LiteralPath $path) {
  if (-not [IO.File]::Exists($path) -or
      ([IO.File]::GetAttributes($path) -band [IO.FileAttributes]::ReparsePoint)) { 'conflict'; exit }
  $known = Get-RecipeMode ($shell.CreateShortcut($path))
  if (-not $known) { 'conflict'; exit }
  if ($action -eq 'disable') {
    Remove-Item -LiteralPath $path -ErrorAction Stop
    'off'
  } else {
    'on:' + $known
  }
  exit
}
if ($action -ne 'enable') { 'off'; exit }
$temp = [IO.Path]::Combine([IO.Path]::GetTempPath(), [Guid]::NewGuid().ToString() + '.lnk')
if (Test-Path -LiteralPath $temp) { throw 'temporary path in use' }
try {
  $shortcut = $shell.CreateShortcut($temp)
  $shortcut.TargetPath = $env:MKB_NODE
  $shortcut.Arguments = $prefix + $desired
  $shortcut.WorkingDirectory = $env:MKB_FOLDER
  $shortcut.Description = $tag
  $shortcut.WindowStyle = 7
  $shortcut.Save()
  $saved = Get-RecipeMode ($shell.CreateShortcut($temp))
  if ($saved -ne $desired) { throw 'shortcut verification failed' }
  [IO.File]::Move($temp, $path)
  'on:' + $saved
} finally {
  if ([IO.File]::Exists($temp)) { Remove-Item -LiteralPath $temp }
}
`

export function windowsShortcut({ node = process.execPath, folder = win32.dirname(import.meta.dirname),
  systemRoot = process.env.SystemRoot, execute = runFile } = {}) {
  // 避免系统把 %变量% 展开成其他路径。带空格和中文的本地路径可直接使用。
  const safe = path => typeof path === 'string' && /^[A-Za-z]:[\\/]/.test(path) && !/[%\x00-\x1f"]/.test(path)
  if (!safe(node) || !safe(folder) || !safe(systemRoot) || win32.basename(node).toLowerCase() !== 'node.exe')
    return async () => 'unsafe'
  const exe = win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  return async (action, port, solo = false) => {
    const { stdout } = await execute(exe, ['-NoProfile', '-NonInteractive', '-NoLogo', '-Command', script], {
      windowsHide: true, shell: false, timeout: 10_000, maxBuffer: 16_384,
      env: { ...process.env, MKB_ACTION: action, MKB_PORT: String(port), MKB_SOLO: solo ? '1' : '0', MKB_NODE: node,
        MKB_FOLDER: folder, MKB_ENTRY: win32.join(folder, 'app', 'server.mjs') },
    })
    return stdout.trim()
  }
}

export function startupControl({ memory, port, solo = false, adapter }) {
  const reason = memory ? '临时预览不会读取或更改电脑启动项。'
    : process.platform === 'win32' ? '' : '登录时启动仅支持 Windows 电脑。'
  // 内存模式没有实际系统适配器。自动化测试可显式注入一个只操作内存的替身。
  const execute = adapter ?? (reason ? null : windowsShortcut())
  return async function startup(enabled) {
    const writing = enabled !== undefined
    if (writing && typeof enabled !== 'boolean') fail(400, '请明确选择是否登录时启动')
    const unsupported = message => {
      if (writing) fail(503, message)
      return { supported: false, enabled: false, port, message }
    }
    if (!execute) return unsupported(reason)
    let state
    try { state = await execute(!writing ? 'read' : enabled ? 'enable' : 'disable', port, solo) }
    catch { return unsupported('无法访问 Windows 启动项。请检查当前用户权限或稍后重试。') }
    if (state === 'conflict')
      return unsupported('启动文件夹中已有其他同名项目，未改动。请检查 Makabaka Recipes.lnk 是否来自旧安装目录。')
    if (state === 'unsafe') return unsupported('请从不含百分号的本地磁盘目录运行完整电脑端程序。')
    const saved = /^on:([1-9][0-9]{0,4})( --solo)?$/.exec(state)
    const savedPort = Number(saved?.[1])
    const on = savedPort > 0 && savedPort <= 65535
    if (!on && state !== 'off') return unsupported('无法确认 Windows 当前用户的启动文件夹。')
    if (writing && enabled !== on) fail(503, '未能确认启动项已更改，请刷新后重试')
    if (on && Boolean(saved[2]) !== solo) {
      const message = '已有其他模式的启动项。请先关闭再开启，以' + (solo ? '单机' : '局域网') + '模式启动。'
      if (writing) fail(409, message)
      return { supported: true, enabled: true, port, configuredPort: savedPort, message }
    }
    if (on && savedPort !== port) {
      const message = '目前登录时使用端口 ' + savedPort + '。请先关闭再开启，改用当前端口 ' + port + '。'
      if (writing) fail(409, message)
      return { supported: true, enabled: true, port, configuredPort: savedPort, message }
    }
    return { supported: true, enabled: on, port, message: on
      ? '当前用户登录 Windows 后将最小化启动' + (solo ? '单机' : '局域网') + '菜谱服务，不会自动打开浏览器。'
      : '登录时不会自动启动。关闭此开关不会停止正在运行的服务。' }
  }
}
