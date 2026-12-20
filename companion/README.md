# Dadealbit 本地语音伴侣（Qwen3-TTS + RVC）

> **架构原则**：网站只提供纯静态编辑器与本伴侣工具代码，**不包含任何模型权重、个人路径或音色文件**。用户只需自备本地 Qwen3-TTS / RVC 模型即可在浏览器中享受完全本地化的高品质语音合成与实时口型同步。
>
> 💡 **不想配置本地环境？** 编辑器右侧「桌宠与语音」现已内置 **云端语音 API（零安装）**，填入自己的硅基流动 / OpenAI / Fish Audio / 自定义兼容 Key 即可直接开口说话，无需启动本地伴侣。

---

## 极简两步上手（无需每次配环境变量）

### 第 1 步：首次双击 `启动本地语音伴侣.bat`（一次配置，永久记住）

首次启动会自动进入交互向导，**直接把文件夹或 `python.exe` 拖进窗口即可**（自动去引号）：

1. 拖入你的 **RVC 整合包目录**（自动识别其中的 `runtime\python.exe` 与 RVC 根目录）或直接拖入 `python.exe`；
2. 拖入你的 **Qwen3-TTS-12Hz-1.7B-VoiceDesign** 模型目录（默认读取 `./models/Qwen3-TTS-12Hz-1.7B-VoiceDesign`）；
3. （可选）拖入你的 **RVC 音色模型（`.pth` / `.index`）** 目录；
4. 确认本地端口（默认 `8765`）。

向导会自动将所有路径保存到本目录的 `companion_config.json`。以后再也不必手动设置环境变量；如果想修改路径，随时运行：

```bat
启动本地语音伴侣.bat setup
```

### 第 2 步：日常双击 `托盘静默启动.vbs`（无黑框驻留右下角）

配置完成后，平时直接双击 `托盘静默启动.vbs` 即可无黑框静默启动，右下角系统托盘会出现状态图标（绿点 = 运行中，黄点 = 启动中，红点 = 已停止）。

右键托盘图标可一键完成全部常用操作：
- **打开在线编辑器**：直达 `https://dadealbit.xyz/editor/`；
- **开机自动启动（托盘静默）**：一键开关，在 Windows 启动目录自动创建/移除快捷方式；
- **释放显存**：卸载 Qwen3-TTS 推理子进程，立刻腾出 GPU 显存；
- **查看运行日志 / 重启伴侣服务 / 重新配置路径 / 安全退出**（退出时自动清理 Qwen 子进程）。

### 第 3 步：在编辑器里自动连接

打开编辑器右下角「桌宠 → 设置 → 语音来源选「本地伴侣」」，首次点击「连接本地伴侣」成功后会自动记住状态；**之后每次打开桌宠都会静默自动连接**，无需再次手动点击。

---

## 命令行 / 环境变量启动（高级用法）

仍完全兼容原有参数与环境变量（优先级：命令行参数 > 环境变量 > `companion_config.json`）：

```powershell
# PowerShell 指定路径并启动（同时会自动记住到 companion_config.json）
.\start_companion.ps1 `
  -RvcPython "D:\path\to\RVC\runtime\python.exe" `
  -RvcDir "D:\path\to\RVC" `
  -QwenModelDir "D:\path\to\Qwen3-TTS-12Hz-1.7B-VoiceDesign" `
  -ScanDir "D:\path\to\your-rvc-models" `
  -Port 8765
```

可选环境变量：
- `RVC_PYTHON`：Python 解释器路径
- `RVC_DIR`：本地 RVC 目录
- `QWEN_MODEL_DIR`：本地 Qwen3-TTS-12Hz-1.7B-VoiceDesign 目录
- `RVC_MODELS_DIR`：默认扫描的 `.pth` / `.index` 目录
- `COMPANION_PORT`：服务监听端口（默认 `8765`）
- `QWEN_OFFLOAD_CPU`：默认 `1`（推理后自动卸载至 CPU，8 GB 显存友好）；高显存可设 `0`
- `COMPANION_ALLOWED_ORIGINS`：额外允许的跨域 Origin（逗号分隔）

---

## 安全说明

- 服务默认仅绑定 `127.0.0.1`（本机回环），不对外网暴露；
- 仅放行 `https://dadealbit.xyz`、本机 `localhost`/`127.0.0.1` 以及离线单文件 `file://`；
- 首次使用时若 Edge/Chrome 弹出“是否允许访问本地网络设备”，请选择允许即可。
