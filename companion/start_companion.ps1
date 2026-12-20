param(
    [int]$Port = 0,
    [string]$RvcPython = $env:RVC_PYTHON,
    [string]$RvcDir = $env:RVC_DIR,
    [string]$QwenModelDir = $env:QWEN_MODEL_DIR,
    [string]$ScanDir = $env:RVC_MODELS_DIR,
    [switch]$Setup
)

$ErrorActionPreference = "Stop"
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ConfigPath = Join-Path $ScriptDir "companion_config.json"
$Utf8NoBom = [System.Text.UTF8Encoding]::new($false)

function Clean-UserPath {
    param([string]$Raw)
    if ([string]::IsNullOrWhiteSpace($Raw)) { return "" }
    $s = $Raw.Trim()
    while ($s.Length -ge 2 -and $s[0] -eq $s[$s.Length - 1] -and ($s[0] -eq '"' -or $s[0] -eq "'")) {
        $s = $s.Substring(1, $s.Length - 2).Trim()
    }
    return $s
}

function Load-CompanionConfig {
    if (-not (Test-Path -LiteralPath $ConfigPath)) { return @{} }
    try {
        $raw = [System.IO.File]::ReadAllText($ConfigPath, $Utf8NoBom)
        $obj = $raw | ConvertFrom-Json
        $map = @{}
        if ($obj -and $obj.PSObject) {
            foreach ($p in $obj.PSObject.Properties) {
                $map[$p.Name] = $p.Value
            }
        }
        return $map
    } catch {
        Write-Warning "读取 companion_config.json 失败，将使用默认配置：$($_.Exception.Message)"
        return @{}
    }
}

function Save-CompanionConfig {
    param([hashtable]$Data)
    $ordered = [ordered]@{}
    $preferredKeys = @(
        "rvc_python", "rvc_dir", "qwen_model_dir", "port",
        "scan_dir", "model_path", "index_path",
        "default_preset", "default_index_rate", "default_target_f0", "max_cache_mb"
    )
    foreach ($k in $preferredKeys) {
        if ($Data.ContainsKey($k)) { $ordered[$k] = $Data[$k] }
    }
    foreach ($k in ($Data.Keys | Sort-Object)) {
        if (-not $ordered.Contains($k)) { $ordered[$k] = $Data[$k] }
    }
    $json = ($ordered | ConvertTo-Json -Depth 6) + "`n"
    $tmp = "$ConfigPath.tmp"
    [System.IO.File]::WriteAllText($tmp, $json, $Utf8NoBom)
    Move-Item -LiteralPath $tmp -Destination $ConfigPath -Force
}

function Resolve-PythonFromInput {
    param([string]$InputPath)
    $p = Clean-UserPath $InputPath
    if (-not $p) { return @{ Python = ""; RvcDir = "" } }
    if (Test-Path -LiteralPath $p -PathType Leaf) {
        $detectedRvc = ""
        $parent = Split-Path -Parent $p
        $grand = Split-Path -Parent $parent
        if ($grand -and (Test-Path -LiteralPath (Join-Path $grand "infer\vc\modules.py"))) {
            $detectedRvc = $grand
        } elseif ($parent -and (Test-Path -LiteralPath (Join-Path $parent "infer\vc\modules.py"))) {
            $detectedRvc = $parent
        }
        return @{ Python = $p; RvcDir = $detectedRvc }
    }
    if (Test-Path -LiteralPath $p -PathType Container) {
        $candidates = @(
            (Join-Path $p "runtime\python.exe"),
            (Join-Path $p "python.exe"),
            (Join-Path $p "venv\Scripts\python.exe"),
            (Join-Path $p ".venv\Scripts\python.exe")
        )
        foreach ($cand in $candidates) {
            if (Test-Path -LiteralPath $cand -PathType Leaf) {
                $detectedRvc = ""
                if (Test-Path -LiteralPath (Join-Path $p "infer\vc\modules.py")) {
                    $detectedRvc = $p
                }
                return @{ Python = $cand; RvcDir = $detectedRvc }
            }
        }
    }
    return @{ Python = ""; RvcDir = "" }
}

$cfg = Load-CompanionConfig
$hasSavedConfig = Test-Path -LiteralPath $ConfigPath

$RvcPython = Clean-UserPath $RvcPython
$RvcDir = Clean-UserPath $RvcDir
$QwenModelDir = Clean-UserPath $QwenModelDir
$ScanDir = Clean-UserPath $ScanDir

if (-not $RvcPython -and $cfg["rvc_python"]) { $RvcPython = Clean-UserPath ([string]$cfg["rvc_python"]) }
if (-not $RvcDir -and $cfg["rvc_dir"]) { $RvcDir = Clean-UserPath ([string]$cfg["rvc_dir"]) }
if (-not $QwenModelDir -and $cfg["qwen_model_dir"]) { $QwenModelDir = Clean-UserPath ([string]$cfg["qwen_model_dir"]) }
if (-not $ScanDir -and $cfg["scan_dir"]) { $ScanDir = Clean-UserPath ([string]$cfg["scan_dir"]) }
if ($Port -le 0) {
    if ($env:COMPANION_PORT -and ($env:COMPANION_PORT -as [int]) -ge 1024 -and ($env:COMPANION_PORT -as [int]) -le 65535) {
        $Port = [int]$env:COMPANION_PORT
    } elseif ($cfg["port"] -and ($cfg["port"] -as [int]) -ge 1024 -and ($cfg["port"] -as [int]) -le 65535) {
        $Port = [int]$cfg["port"]
    } else {
        $Port = 8765
    }
}

# Try automatic Python discovery before deciding whether wizard is needed
if (-not $RvcPython -or -not (Test-Path -LiteralPath $RvcPython -PathType Leaf)) {
    if ($RvcDir -and (Test-Path -LiteralPath (Join-Path $RvcDir "runtime\python.exe") -PathType Leaf)) {
        $RvcPython = Join-Path $RvcDir "runtime\python.exe"
    } else {
        $cmd = Get-Command python -ErrorAction SilentlyContinue
        if ($cmd -and $cmd.Source -and (Test-Path -LiteralPath $cmd.Source -PathType Leaf)) {
            $RvcPython = $cmd.Source
        }
    }
}

$defaultQwenLocal = Join-Path $ScriptDir "models\Qwen3-TTS-12Hz-1.7B-VoiceDesign"
if (-not $QwenModelDir -and (Test-Path -LiteralPath $defaultQwenLocal -PathType Container)) {
    $QwenModelDir = $defaultQwenLocal
}

$needWizard = $Setup.IsPresent -or (-not $RvcPython) -or (-not (Test-Path -LiteralPath $RvcPython -PathType Leaf)) -or (-not $hasSavedConfig -and -not $env:RVC_PYTHON -and -not $env:QWEN_MODEL_DIR)

if ($needWizard) {
    Write-Host ""
    Write-Host "============================================================" -ForegroundColor Cyan
    Write-Host "  Dadealbit 本地语音伴侣 · 首次一键向导" -ForegroundColor Cyan
    Write-Host "  只需配置一次，自动保存到 companion_config.json" -ForegroundColor Gray
    Write-Host "  提示：可直接把文件夹或 python.exe 拖进此窗口，自动去引号" -ForegroundColor Gray
    Write-Host "============================================================" -ForegroundColor Cyan
    Write-Host ""

    # Step 1: Python / RVC integration folder
    while ($true) {
        $promptDefault = if ($RvcPython) { " [$RvcPython]" } else { "" }
        $ans = Read-Host "1/4 请拖入 RVC 整合包目录 或 python.exe 路径$promptDefault（回车沿用默认）"
        if ([string]::IsNullOrWhiteSpace($ans) -and $RvcPython -and (Test-Path -LiteralPath $RvcPython -PathType Leaf)) {
            break
        }
        $resolved = Resolve-PythonFromInput $ans
        if ($resolved.Python -and (Test-Path -LiteralPath $resolved.Python -PathType Leaf)) {
            $RvcPython = $resolved.Python
            if ($resolved.RvcDir) { $RvcDir = $resolved.RvcDir }
            break
        }
        Write-Host "  [!] 未在该路径找到有效的 python.exe，请重新输入或拖入文件夹。" -ForegroundColor Yellow
    }

    # Optional RVC root if not auto-detected
    if (-not $RvcDir) {
        $resCheck = Resolve-PythonFromInput $RvcPython
        if ($resCheck.RvcDir) { $RvcDir = $resCheck.RvcDir }
    }
    if (-not $RvcDir) {
        $ansRvc = Read-Host "    (可选) RVC 根目录路径（不用 RVC 变声可直接回车跳过）"
        $cleanRvc = Clean-UserPath $ansRvc
        if ($cleanRvc -and (Test-Path -LiteralPath $cleanRvc -PathType Container)) {
            $RvcDir = $cleanRvc
        }
    }

    # Step 2: Qwen3-TTS model dir
    $qwenHint = if ($QwenModelDir) { " [$QwenModelDir]" } else { " [默认 ./models/Qwen3-TTS-12Hz-1.7B-VoiceDesign]" }
    $ansQwen = Read-Host "2/4 请拖入 Qwen3-TTS-12Hz-1.7B-VoiceDesign 模型目录$qwenHint（回车沿用/跳过）"
    $cleanQwen = Clean-UserPath $ansQwen
    if ($cleanQwen) {
        if (Test-Path -LiteralPath $cleanQwen -PathType Container) {
            $QwenModelDir = $cleanQwen
        } else {
            Write-Host "  [!] 目录不存在，暂不覆盖：$cleanQwen" -ForegroundColor Yellow
        }
    }

    # Step 3: RVC .pth models scan dir
    $scanHint = if ($ScanDir) { " [$ScanDir]" } else { " [可留空，稍后在编辑器里填]" }
    $ansScan = Read-Host "3/4 请拖入你的 RVC 音色模型 (.pth/.index) 所在目录$scanHint（回车沿用/跳过）"
    $cleanScan = Clean-UserPath $ansScan
    if ($cleanScan) {
        if (Test-Path -LiteralPath $cleanScan -PathType Container) {
            $ScanDir = $cleanScan
        } else {
            Write-Host "  [!] 目录不存在，暂不覆盖：$cleanScan" -ForegroundColor Yellow
        }
    }

    # Step 4: Port
    $ansPort = Read-Host "4/4 本地监听端口 [$Port]（直接回车保持 $Port）"
    if (-not [string]::IsNullOrWhiteSpace($ansPort)) {
        $parsedPort = $ansPort.Trim() -as [int]
        if ($parsedPort -ge 1024 -and $parsedPort -le 65535) {
            $Port = $parsedPort
        } else {
            Write-Host "  [!] 端口须在 1024–65535 之间，已保持 $Port。" -ForegroundColor Yellow
        }
    }

    Write-Host ""
    Write-Host "配置已保存到 companion_config.json！以后可直接双击「托盘静默启动.vbs」无黑框驻留右下角。" -ForegroundColor Green
    Write-Host ""
}

if (-not $RvcPython -or -not (Test-Path -LiteralPath $RvcPython -PathType Leaf)) {
    Write-Error "未找到可用的 Python 运行时。请重新运行「启动本地语音伴侣.bat setup」配置路径。"
    exit 1
}

# Persist resolved launch paths so subsequent console & silent tray launches need zero env vars
$cfg["rvc_python"] = $RvcPython
if ($RvcDir) { $cfg["rvc_dir"] = $RvcDir }
if ($QwenModelDir) { $cfg["qwen_model_dir"] = $QwenModelDir }
if ($ScanDir) { $cfg["scan_dir"] = $ScanDir }
$cfg["port"] = $Port
Save-CompanionConfig $cfg

Write-Host "============================================================"
Write-Host "  Dadealbit 本地语音伴侣服务 (Qwen3-TTS + RVC)"
Write-Host "  架构说明: 网站只提供工具，模型完全本地自备"
Write-Host "============================================================"
Write-Host "  Python   : $RvcPython"
if ($RvcDir) { Write-Host "  RVC 目录 : $RvcDir" }
if ($QwenModelDir) { Write-Host "  Qwen 目录: $QwenModelDir" }
if ($ScanDir) { Write-Host "  音色目录 : $ScanDir" }
Write-Host "  服务地址 : http://127.0.0.1:$Port"
Write-Host "  配置文件 : $ConfigPath"
Write-Host "  静默常驻 : 日常可改用「托盘静默启动.vbs」（无黑框、可开机自启）"
Write-Host "  停止方式 : 按 Ctrl+C 安全退出（自动释放 Qwen 子进程）"
Write-Host "============================================================"
Write-Host ""

$argsList = @("-u", (Join-Path $ScriptDir "companion_server.py"), "--host", "127.0.0.1", "--port", "$Port")
if ($RvcDir) { $argsList += @("--rvc-dir", $RvcDir) }
if ($QwenModelDir) { $argsList += @("--qwen-model-dir", $QwenModelDir) }
if ($ScanDir) { $argsList += @("--scan-dir", $ScanDir) }

& $RvcPython @argsList
exit $LASTEXITCODE
