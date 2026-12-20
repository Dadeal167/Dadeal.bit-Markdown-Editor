param(
    [int]$Port = 8765,
    [string]$RvcPython = $env:RVC_PYTHON,
    [string]$RvcDir = $env:RVC_DIR,
    [string]$QwenModelDir = $env:QWEN_MODEL_DIR,
    [string]$ScanDir = $env:RVC_MODELS_DIR
)

$ErrorActionPreference = "Stop"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path

if (-not $RvcPython) {
    if ($RvcDir -and (Test-Path (Join-Path $RvcDir "runtime\python.exe"))) {
        $RvcPython = Join-Path $RvcDir "runtime\python.exe"
    } else {
        $cmd = Get-Command python -ErrorAction SilentlyContinue
        if ($cmd) { $RvcPython = $cmd.Source }
    }
}

if (-not $RvcPython -or -not (Test-Path $RvcPython)) {
    Write-Error "未找到 Python 运行时。请通过 -RvcPython 或环境变量 RVC_PYTHON 指定 python.exe 路径。"
    exit 1
}

$argsList = @("-u", (Join-Path $ScriptDir "companion_server.py"), "--host", "127.0.0.1", "--port", "$Port")
if ($RvcDir) { $argsList += @("--rvc-dir", $RvcDir) }
if ($QwenModelDir) { $argsList += @("--qwen-model-dir", $QwenModelDir) }
if ($ScanDir) { $argsList += @("--scan-dir", $ScanDir) }

& $RvcPython @argsList
