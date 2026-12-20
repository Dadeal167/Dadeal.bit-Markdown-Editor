Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Net.Http

$ErrorActionPreference = "Stop"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ConfigPath = Join-Path $ScriptDir "companion_config.json"
$LogPath = Join-Path $ScriptDir "companion.log"
$ServerScript = Join-Path $ScriptDir "companion_server.py"
$BatScript = Join-Path $ScriptDir "启动本地语音伴侣.bat"
$VbsScript = Join-Path $ScriptDir "托盘静默启动.vbs"
$EditorUrl = "https://dadealbit.xyz/editor/"
$StartupLnk = Join-Path ([Environment]::GetFolderPath("Startup")) "Dadealbit本地语音伴侣.lnk"
$Utf8NoBom = [System.Text.UTF8Encoding]::new($false)

# Single-instance guard so double-clicking twice never spawns duplicate tray icons
$createdNew = $false
$mutex = New-Object System.Threading.Mutex($true, "Local\DadealbitLocalVoiceCompanionTray", [ref]$createdNew)
if (-not $createdNew) {
    [System.Windows.Forms.MessageBox]::Show(
        "Dadealbit 本地语音伴侣已在系统托盘中运行，请在任务栏右下角图标上右键管理。",
        "Dadealbit 本地语音伴侣",
        [System.Windows.Forms.MessageBoxButtons]::OK,
        [System.Windows.Forms.MessageBoxIcon]::Information
    ) | Out-Null
    exit 0
}

Add-Type @"
using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

public static class TrayNativeIcon {
    [DllImport("user32.dll", CharSet = CharSet.Auto)]
    public static extern bool DestroyIcon(IntPtr handle);
}

public static class TrayLogRedirector {
    private static readonly object SyncLock = new object();
    private static readonly UTF8Encoding Utf8NoBom = new UTF8Encoding(false);

    public static void Attach(Process proc, string logPath) {
        DataReceivedEventHandler handler = (sender, e) => {
            if (e.Data == null) return;
            try {
                lock (SyncLock) {
                    File.AppendAllText(logPath, e.Data + "\r\n", Utf8NoBom);
                }
            } catch {
                // ignore file contention
            }
        };
        proc.OutputDataReceived += handler;
        proc.ErrorDataReceived += handler;
    }
}
"@

function Clean-UserPath {
    param([string]$Raw)
    if ([string]::IsNullOrWhiteSpace($Raw)) { return "" }
    $s = $Raw.Trim()
    while ($s.Length -ge 2 -and $s[0] -eq $s[$s.Length - 1] -and ($s[0] -eq '"' -or $s[0] -eq "'")) {
        $s = $s.Substring(1, $s.Length - 2).Trim()
    }
    return $s
}

function Load-LaunchSettings {
    $cfg = @{}
    if (Test-Path -LiteralPath $ConfigPath) {
        try {
            $obj = ([System.IO.File]::ReadAllText($ConfigPath, $Utf8NoBom)) | ConvertFrom-Json
            if ($obj -and $obj.PSObject) {
                foreach ($p in $obj.PSObject.Properties) { $cfg[$p.Name] = $p.Value }
            }
        } catch {
            # fall back to env/defaults
        }
    }

    $rvcDir = Clean-UserPath $(if ($env:RVC_DIR) { $env:RVC_DIR } else { [string]$cfg["rvc_dir"] })
    $rvcPython = Clean-UserPath $(if ($env:RVC_PYTHON) { $env:RVC_PYTHON } else { [string]$cfg["rvc_python"] })
    $qwenDir = Clean-UserPath $(if ($env:QWEN_MODEL_DIR) { $env:QWEN_MODEL_DIR } else { [string]$cfg["qwen_model_dir"] })
    $scanDir = Clean-UserPath $(if ($env:RVC_MODELS_DIR) { $env:RVC_MODELS_DIR } else { [string]$cfg["scan_dir"] })

    $port = 8765
    $rawPort = if ($env:COMPANION_PORT) { $env:COMPANION_PORT } else { $cfg["port"] }
    if ($rawPort -and ($rawPort -as [int]) -ge 1024 -and ($rawPort -as [int]) -le 65535) {
        $port = [int]$rawPort
    }

    if (-not $rvcPython -or -not (Test-Path -LiteralPath $rvcPython -PathType Leaf)) {
        if ($rvcDir -and (Test-Path -LiteralPath (Join-Path $rvcDir "runtime\python.exe") -PathType Leaf)) {
            $rvcPython = Join-Path $rvcDir "runtime\python.exe"
        } else {
            $cmd = Get-Command python -ErrorAction SilentlyContinue
            if ($cmd -and $cmd.Source -and (Test-Path -LiteralPath $cmd.Source -PathType Leaf)) {
                $rvcPython = $cmd.Source
            }
        }
    }

    return @{
        Python = $rvcPython
        RvcDir = $rvcDir
        QwenModelDir = $qwenDir
        ScanDir = $scanDir
        Port = $port
    }
}

function New-StatusIcon {
    param([string]$State) # "online" | "starting" | "offline"
    $bmp = New-Object System.Drawing.Bitmap 32, 32
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.Clear([System.Drawing.Color]::Transparent)

    $bgColor = switch ($State) {
        "online"   { [System.Drawing.Color]::FromArgb(255, 226, 92, 147) }
        "starting" { [System.Drawing.Color]::FromArgb(255, 224, 146, 36) }
        default    { [System.Drawing.Color]::FromArgb(255, 118, 124, 138) }
    }
    $dotColor = switch ($State) {
        "online"   { [System.Drawing.Color]::FromArgb(255, 34, 197, 94) }
        "starting" { [System.Drawing.Color]::FromArgb(255, 250, 204, 21) }
        default    { [System.Drawing.Color]::FromArgb(255, 239, 68, 68) }
    }

    $bgBrush = New-Object System.Drawing.SolidBrush $bgColor
    $g.FillEllipse($bgBrush, 2, 2, 27, 27)
    $bgBrush.Dispose()

    # Sound wave bars inside icon
    $whiteBrush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::White)
    $g.FillRectangle($whiteBrush, 9, 13, 3, 7)
    $g.FillRectangle($whiteBrush, 14, 8, 3, 16)
    $g.FillRectangle($whiteBrush, 19, 11, 3, 10)
    $whiteBrush.Dispose()

    # Status dot at bottom-right
    $ringBrush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::White)
    $g.FillEllipse($ringBrush, 20, 20, 11, 11)
    $ringBrush.Dispose()
    $dotBrush = New-Object System.Drawing.SolidBrush $dotColor
    $g.FillEllipse($dotBrush, 22, 22, 7, 7)
    $dotBrush.Dispose()

    $g.Dispose()
    $hIcon = $bmp.GetHicon()
    $icon = [System.Drawing.Icon]::FromHandle($hIcon).Clone()
    [TrayNativeIcon]::DestroyIcon($hIcon) | Out-Null
    $bmp.Dispose()
    return $icon
}

function Quote-Arg {
    param([string]$Value)
    if ($null -eq $Value) { return '""' }
    if ($Value -match '[\s"]') {
        return '"' + ($Value -replace '"', '\"') + '"'
    }
    return $Value
}

function Test-AutoStartEnabled {
    return (Test-Path -LiteralPath $StartupLnk)
}

function Set-AutoStartEnabled {
    param([bool]$Enable)
    if ($Enable) {
        $shell = New-Object -ComObject WScript.Shell
        $shortcut = $shell.CreateShortcut($StartupLnk)
        $shortcut.TargetPath = (Join-Path $env:SystemRoot "System32\wscript.exe")
        $shortcut.Arguments = "`"$VbsScript`""
        $shortcut.WorkingDirectory = $ScriptDir
        $shortcut.Description = "Dadealbit 本地语音伴侣（托盘静默常驻）"
        $shortcut.Save()
    } else {
        if (Test-Path -LiteralPath $StartupLnk) {
            Remove-Item -LiteralPath $StartupLnk -Force -ErrorAction SilentlyContinue
        }
    }
}

$script:Settings = Load-LaunchSettings
if (-not $script:Settings.Python -or -not (Test-Path -LiteralPath $script:Settings.Python -PathType Leaf)) {
    $choice = [System.Windows.Forms.MessageBox]::Show(
        "尚未配置本地 Python / RVC 路径，无法启动本地语音伴侣。`n`n是否立即打开首次一键配置向导？",
        "Dadealbit 本地语音伴侣",
        [System.Windows.Forms.MessageBoxButtons]::YesNo,
        [System.Windows.Forms.MessageBoxIcon]::Question
    )
    if ($choice -eq [System.Windows.Forms.DialogResult]::Yes -and (Test-Path -LiteralPath $BatScript)) {
        Start-Process -FilePath "cmd.exe" -ArgumentList "/c `"`"$BatScript`" setup`"" -WorkingDirectory $ScriptDir
    }
    $mutex.ReleaseMutex() | Out-Null
    $mutex.Dispose()
    exit 0
}

$script:ServerProc = $null
$script:LogWriter = $null
$script:HttpClient = New-Object System.Net.Http.HttpClient
$script:HttpClient.Timeout = [TimeSpan]::FromSeconds(2)
$script:PendingHealthTask = $null
$script:CurrentState = "starting"
$script:Icons = @{
    online   = New-StatusIcon "online"
    starting = New-StatusIcon "starting"
    offline  = New-StatusIcon "offline"
}

function Append-CompanionLog {
    param([string]$Line)
    try {
        [System.IO.File]::AppendAllText($LogPath, "$Line`r`n", $Utf8NoBom)
    } catch {
        # ignore log lock errors
    }
}

function Stop-CompanionServer {
    param([bool]$GracefulUnload = $true)
    $port = $script:Settings.Port
    if ($GracefulUnload -and $script:ServerProc -and -not $script:ServerProc.HasExited) {
        try {
            $body = New-Object System.Net.Http.StringContent('{"stop_process":true}', $Utf8NoBom, "application/json")
            $unloadTask = $script:HttpClient.PostAsync("http://127.0.0.1:$port/api/worker/unload", $body)
            $unloadTask.Wait(1800) | Out-Null
            $body.Dispose()
        } catch {
            # server might already be shutting down
        }
    }
    if ($script:ServerProc) {
        try {
            if (-not $script:ServerProc.HasExited) {
                $pidToKill = $script:ServerProc.Id
                & taskkill.exe /PID $pidToKill /T /F 2>$null | Out-Null
                $script:ServerProc.WaitForExit(1500) | Out-Null
            }
        } catch {
            # ignore
        }
        try { $script:ServerProc.Dispose() } catch {}
        $script:ServerProc = $null
    }
}

function Start-CompanionServer {
    Stop-CompanionServer -GracefulUnload $false
    $script:Settings = Load-LaunchSettings
    if (-not $script:Settings.Python -or -not (Test-Path -LiteralPath $script:Settings.Python -PathType Leaf)) {
        Append-CompanionLog "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] ERROR: Python executable not found."
        return $false
    }

    # Rotate log if > 5 MB
    if ((Test-Path -LiteralPath $LogPath) -and ((Get-Item -LiteralPath $LogPath).Length -gt 5MB)) {
        try { Move-Item -LiteralPath $LogPath -Destination "$LogPath.old" -Force } catch {}
    }

    Append-CompanionLog ""
    Append-CompanionLog "============================================================"
    Append-CompanionLog "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] Starting Dadealbit Local Voice Companion (Tray Mode)"
    Append-CompanionLog "Python: $($script:Settings.Python) | Port: $($script:Settings.Port)"
    Append-CompanionLog "============================================================"

    $argsParts = @(
        "-u",
        (Quote-Arg $ServerScript),
        "--host", "127.0.0.1",
        "--port", "$($script:Settings.Port)"
    )
    if ($script:Settings.RvcDir) { $argsParts += @("--rvc-dir", (Quote-Arg $script:Settings.RvcDir)) }
    if ($script:Settings.QwenModelDir) { $argsParts += @("--qwen-model-dir", (Quote-Arg $script:Settings.QwenModelDir)) }
    if ($script:Settings.ScanDir) { $argsParts += @("--scan-dir", (Quote-Arg $script:Settings.ScanDir)) }

    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $script:Settings.Python
    $psi.Arguments = ($argsParts -join " ")
    $psi.WorkingDirectory = $ScriptDir
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.StandardOutputEncoding = $Utf8NoBom
    $psi.StandardErrorEncoding = $Utf8NoBom

    $proc = New-Object System.Diagnostics.Process
    $proc.StartInfo = $psi
    $proc.EnableRaisingEvents = $true
    [TrayLogRedirector]::Attach($proc, $LogPath)

    [void]$proc.Start()
    $proc.BeginOutputReadLine()
    $proc.BeginErrorReadLine()
    $script:ServerProc = $proc
    return $true
}

# Build Tray Icon & Context Menu
$notify = New-Object System.Windows.Forms.NotifyIcon
$notify.Icon = $script:Icons.starting
$notify.Text = "Dadealbit 本地语音伴侣 (启动中…)"
$notify.Visible = $true

$menu = New-Object System.Windows.Forms.ContextMenuStrip

$miStatus = New-Object System.Windows.Forms.ToolStripMenuItem "状态：正在启动 (127.0.0.1:$($script:Settings.Port))…"
$miStatus.Enabled = $false

$miOpenEditor = New-Object System.Windows.Forms.ToolStripMenuItem "打开在线编辑器 (dadealbit.xyz)"
$miOpenEditor.Add_Click({ Start-Process $EditorUrl })

$miSetup = New-Object System.Windows.Forms.ToolStripMenuItem "重新配置路径（向导）"
$miSetup.Add_Click({
    if (Test-Path -LiteralPath $BatScript) {
        Stop-CompanionServer -GracefulUnload $true
        $miStatus.Text = "状态：正在运行配置向导…"
        $notify.Icon = $script:Icons.offline
        Start-Process -FilePath "cmd.exe" -ArgumentList "/c `"`"$BatScript`" setup`"" -WorkingDirectory $ScriptDir
    }
})

$miLog = New-Object System.Windows.Forms.ToolStripMenuItem "查看运行日志"
$miLog.Add_Click({
    if (-not (Test-Path -LiteralPath $LogPath)) { Append-CompanionLog "日志尚未生成。" }
    Start-Process -FilePath "notepad.exe" -ArgumentList "`"$LogPath`""
})

$miFolder = New-Object System.Windows.Forms.ToolStripMenuItem "打开伴侣目录"
$miFolder.Add_Click({ Start-Process -FilePath "explorer.exe" -ArgumentList "`"$ScriptDir`"" })

$miUnload = New-Object System.Windows.Forms.ToolStripMenuItem "释放显存 (卸载 Qwen3-TTS)"
$miUnload.Add_Click({
    $port = $script:Settings.Port
    try {
        $body = New-Object System.Net.Http.StringContent('{"stop_process":true}', $Utf8NoBom, "application/json")
        $resp = $script:HttpClient.PostAsync("http://127.0.0.1:$port/api/worker/unload", $body).GetAwaiter().GetResult()
        $text = $resp.Content.ReadAsStringAsync().GetAwaiter().GetResult()
        $body.Dispose()
        $info = $text | ConvertFrom-Json
        $freeMsg = if ($info.vram_free_mb) { "当前可用显存约 $($info.vram_free_mb) MB" } else { "已卸载推理子进程" }
        $notify.ShowBalloonTip(2500, "已释放显存", $freeMsg, [System.Windows.Forms.ToolTipIcon]::Info)
    } catch {
        $notify.ShowBalloonTip(2500, "释放显存失败", "请确认伴侣服务正在运行。", [System.Windows.Forms.ToolTipIcon]::Warning)
    }
})

$miRestart = New-Object System.Windows.Forms.ToolStripMenuItem "重启伴侣服务"
$miRestart.Add_Click({
    $miStatus.Text = "状态：正在重启…"
    $notify.Icon = $script:Icons.starting
    $notify.Text = "Dadealbit 本地语音伴侣 (重启中…)"
    if (Start-CompanionServer) {
        $notify.ShowBalloonTip(2000, "Dadealbit 本地语音伴侣", "服务已重启（端口 $($script:Settings.Port)）。", [System.Windows.Forms.ToolTipIcon]::Info)
    }
})

$miAutoStart = New-Object System.Windows.Forms.ToolStripMenuItem "开机自动启动（托盘静默）"
$miAutoStart.CheckOnClick = $true
$miAutoStart.Checked = Test-AutoStartEnabled
$miAutoStart.Add_Click({
    try {
        Set-AutoStartEnabled -Enable $miAutoStart.Checked
        $msg = if ($miAutoStart.Checked) { "已开启开机自启，下次开机将自动静默驻留托盘。" } else { "已取消开机自动启动。" }
        $notify.ShowBalloonTip(2200, "开机自启设置", $msg, [System.Windows.Forms.ToolTipIcon]::Info)
    } catch {
        $miAutoStart.Checked = Test-AutoStartEnabled
        $notify.ShowBalloonTip(2500, "设置失败", $_.Exception.Message, [System.Windows.Forms.ToolTipIcon]::Error)
    }
})

$appContext = New-Object System.Windows.Forms.ApplicationContext

$miExit = New-Object System.Windows.Forms.ToolStripMenuItem "退出本地语音伴侣"
$miExit.Add_Click({
    $timer.Stop()
    Stop-CompanionServer -GracefulUnload $true
    $notify.Visible = $false
    $appContext.ExitThread()
})

[void]$menu.Items.Add($miStatus)
[void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
[void]$menu.Items.Add($miOpenEditor)
[void]$menu.Items.Add($miSetup)
[void]$menu.Items.Add($miLog)
[void]$menu.Items.Add($miFolder)
[void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
[void]$menu.Items.Add($miUnload)
[void]$menu.Items.Add($miRestart)
[void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
[void]$menu.Items.Add($miAutoStart)
[void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
[void]$menu.Items.Add($miExit)

$notify.ContextMenuStrip = $menu
$notify.Add_DoubleClick({ Start-Process $EditorUrl })

# Non-blocking health check timer
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 3500
$timer.Add_Tick({
    $port = $script:Settings.Port

    if ($script:PendingHealthTask) {
        if (-not $script:PendingHealthTask.IsCompleted) { return }
        $task = $script:PendingHealthTask
        $script:PendingHealthTask = $null
        try {
            if ($task.Status -eq [System.Threading.Tasks.TaskStatus]::RanToCompletion) {
                $json = $task.Result | ConvertFrom-Json
                if ($json.ok) {
                    $gpuShort = if ($json.gpu) { ([string]$json.gpu) -replace 'NVIDIA GeForce ', '' } else { "CPU" }
                    $miStatus.Text = "状态：运行中 · 127.0.0.1:$port ($gpuShort)"
                    $tip = "Dadealbit 本地伴侣 · 运行中 (:$port)"
                    if ($tip.Length -gt 63) { $tip = $tip.Substring(0, 63) }
                    $notify.Text = $tip
                    if ($script:CurrentState -ne "online") {
                        $script:CurrentState = "online"
                        $notify.Icon = $script:Icons.online
                    }
                    return
                }
            }
        } catch {
            # fall through to offline/starting check
        }

        if ($script:ServerProc -and -not $script:ServerProc.HasExited) {
            $miStatus.Text = "状态：服务启动中 (127.0.0.1:$port)…"
            $notify.Text = "Dadealbit 本地语音伴侣 (启动中…)"
            if ($script:CurrentState -ne "starting") {
                $script:CurrentState = "starting"
                $notify.Icon = $script:Icons.starting
            }
        } else {
            $miStatus.Text = "状态：未运行（可点「查看运行日志」排查）"
            $notify.Text = "Dadealbit 本地语音伴侣 (未运行)"
            if ($script:CurrentState -ne "offline") {
                $script:CurrentState = "offline"
                $notify.Icon = $script:Icons.offline
            }
        }
        return
    }

    try {
        $script:PendingHealthTask = $script:HttpClient.GetStringAsync("http://127.0.0.1:$port/api/health")
    } catch {
        $script:PendingHealthTask = $null
    }
})

# Start backend & show initial balloon
if (Start-CompanionServer) {
    $notify.ShowBalloonTip(
        2600,
        "Dadealbit 本地语音伴侣已静默启动",
        "端口 $($script:Settings.Port) 就绪后，打开编辑器桌宠即可自动连接。右键托盘图标可管理或设开机自启。",
        [System.Windows.Forms.ToolTipIcon]::Info
    )
}
$timer.Start()

try {
    [System.Windows.Forms.Application]::Run($appContext)
} finally {
    $timer.Stop()
    $timer.Dispose()
    Stop-CompanionServer -GracefulUnload $true
    $notify.Visible = $false
    $notify.Dispose()
    foreach ($ic in $script:Icons.Values) { try { $ic.Dispose() } catch {} }
    $script:HttpClient.Dispose()
    $mutex.ReleaseMutex() | Out-Null
    $mutex.Dispose()
}
