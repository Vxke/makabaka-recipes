@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
pushd "%~dp0" || exit /b 1
start "" /min ".\runtime\node.exe" ".\app\bili-adapter.mjs"
".\runtime\node.exe" ".\app\server.mjs" --solo
set "rc=%errorlevel%"
popd
if not "%rc%"=="0" pause
exit /b %rc%
