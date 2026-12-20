@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion

title Dadealbit 本地语音伴侣 (Qwen3-TTS + RVC)
cd /d "%~dp0"

set "COMPANION_HOST=127.0.0.1"
if not defined COMPANION_PORT set "COMPANION_PORT=8765"
if not "%~1"=="" set "COMPANION_PORT=%~1"

if not defined RVC_PYTHON (
    if defined RVC_DIR if exist "%RVC_DIR%\runtime\python.exe" (
        set "RVC_PYTHON=%RVC_DIR%\runtime\python.exe"
    )
)
if not defined RVC_PYTHON (
    for /f "delims=" %%P in ('where python 2^>nul') do (
        if not defined RVC_PYTHON set "RVC_PYTHON=%%P"
    )
)

if not defined RVC_PYTHON (
    echo.
    echo [错误] 未找到可用的 Python 运行时。
    echo 请先设置环境变量 RVC_PYTHON（指向 RVC 整合包内的 runtime\python.exe），
    echo 或确保 python 已加入系统 PATH 后重试。
    echo.
    echo 示例：
    echo   set RVC_PYTHON=D:\path\to\RVC\runtime\python.exe
    echo   set QWEN_MODEL_DIR=D:\path\to\Qwen3-TTS-12Hz-1.7B-VoiceDesign
    echo   启动本地语音伴侣.bat 8765
    echo.
    pause
    exit /b 1
)

if not exist "%RVC_PYTHON%" (
    echo.
    echo [错误] RVC_PYTHON 指向的文件不存在:
    echo        %RVC_PYTHON%
    echo.
    pause
    exit /b 1
)

echo ============================================================
echo   Dadealbit 本地语音伴侣服务 (Qwen3-TTS + RVC)
echo   架构说明: 网站只提供工具，模型完全本地自备
echo ============================================================
echo   Python   : %RVC_PYTHON%
echo   服务地址 : http://%COMPANION_HOST%:%COMPANION_PORT%
echo   配置文件 : %~dp0companion_config.json
echo   停止方式 : 按 Ctrl+C 安全退出（自动释放 Qwen 子进程）
echo ============================================================
echo.

"%RVC_PYTHON%" -u "%~dp0companion_server.py" --host %COMPANION_HOST% --port %COMPANION_PORT%
set "EXIT_CODE=%ERRORLEVEL%"

echo.
if not "%EXIT_CODE%"=="0" (
    echo [提示] 服务异常退出（退出码: %EXIT_CODE%）。请检查上方日志与环境变量配置。
) else (
    echo [提示] 本地语音伴侣服务已安全停止。
)
pause
exit /b %EXIT_CODE%
