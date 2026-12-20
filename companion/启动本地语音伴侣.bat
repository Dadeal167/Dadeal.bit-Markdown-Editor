@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion

title Dadealbit 本地语音伴侣 (Qwen3-TTS + RVC)
cd /d "%~dp0"

set "EXTRA_ARGS="
if /i "%~1"=="setup" set "EXTRA_ARGS=-Setup"
if /i "%~1"=="--setup" set "EXTRA_ARGS=-Setup"
if /i "%~1"=="-setup" set "EXTRA_ARGS=-Setup"
if not defined EXTRA_ARGS if not "%~1"=="" set "EXTRA_ARGS=-Port %~1"

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0start_companion.ps1" %EXTRA_ARGS%
set "EXIT_CODE=%ERRORLEVEL%"

echo.
if not "%EXIT_CODE%"=="0" (
    echo [提示] 服务异常退出（退出码: %EXIT_CODE%）。如需重新配置路径，可运行：启动本地语音伴侣.bat setup
) else (
    echo [提示] 本地语音伴侣服务已安全停止。
)
pause
exit /b %EXIT_CODE%
