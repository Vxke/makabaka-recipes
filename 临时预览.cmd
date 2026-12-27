@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
pushd "%~dp0" || exit /b 1
".\runtime\node.exe" ".\app\server.mjs" --memory --port=3791
set "rc=%errorlevel%"
popd
if not "%rc%"=="0" pause
exit /b %rc%
