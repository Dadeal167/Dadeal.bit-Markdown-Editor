# Dadealbit 本地语音伴侣（Qwen3-TTS + RVC）

面向 **Dadealbit Markdown 编辑器 × Live2D 桌宠** 的本机语音合成伴侣工具。

## 架构原则：纯工具、模型 100% 本地自备

- **零模型分发**：本目录仅包含本地推理服务脚本，不包含也不下载任何角色 Live2D 模型、RVC `.pth/.index` 声音模型或 TTS 权重。
- **仅监听本机回环**：默认只绑定 `127.0.0.1:8765`，并通过显式 Origin 白名单（`localhost` / `127.0.0.1`、`https://dadealbit.xyz`、`Origin: null` 离线单文件、或环境变量 `COMPANION_ALLOWED_ORIGINS`）+ Private Network Access 响应前端请求，第三方任意网站会被拒绝（`403`）。
- **8GB 显存友好**：Qwen3-TTS 运行在独立子进程 `qwen_worker.py` 中，采用 `bf16` + 每次合成后自动卸载至 CPU 的策略，在 8GB 显存下也能与 Live2D WebGL 和 RVC 稳定共存。
- **进程生命周期安全**：服务退出时自动向 `qwen_worker.py` 发送 `quit` 并回收子进程，不残留孤儿进程。

---

## 环境准备

1. **Python 与 RVC 运行环境**：准备任意本地 RVC 整合包或 Python 环境（需安装 `fastapi`、`uvicorn`、`pydantic`、`torch`、`soundfile`、`librosa`、`qwen-tts`）。
2. **Qwen3-TTS 权重**：自行下载 `Qwen3-TTS-12Hz-1.7B-VoiceDesign` 到本机目录，并通过环境变量 `QWEN_MODEL_DIR` 或放到 `companion/models/Qwen3-TTS-12Hz-1.7B-VoiceDesign`。
3. **自备 RVC 声音模型**：把你自己的 `.pth`（以及可选同目录 `.index`）放到任意本地文件夹，例如 `D:\MyVoiceModels\`。

---

## 快速启动

### 方式一：命令行 / PowerShell 启动（推荐）

```powershell
# 指向你本机的 RVC 整合包 Python 与 Qwen3-TTS 权重目录
$env:RVC_PYTHON = "D:\path\to\RVC\runtime\python.exe"
$env:QWEN_MODEL_DIR = "D:\path\to\Qwen3-TTS-12Hz-1.7B-VoiceDesign"

.\start_companion.ps1 -Port 8765 -ScanDir "D:\MyVoiceModels"
```

> 当使用 RVC 整合包自带的 `runtime\python.exe` 启动时，服务会自动探测上层目录作为 `RVC_DIR`；如使用独立虚拟环境，可通过 `-RvcDir` 或 `RVC_DIR` 显式指定 RVC 源码目录。

### 方式二：双击启动（Windows）

先配置好系统或当前终端环境变量（`RVC_PYTHON`、`QWEN_MODEL_DIR`），双击运行 `启动本地语音伴侣.bat`。

启动后打开在线版 https://dadealbit.xyz/editor/ 或本地构建的编辑器 → 点击底栏 **「桌宠」** → 展开右侧 **「桌宠与语音」** → 点击 **「连接本地伴侣」** → 输入你的本机 RVC 模型目录（自动兼容 Windows 复制路径带的双引号）并回车扫描，即可选择模型开始朗读。

---

## 常用环境变量

| 变量名 | 说明 |
| --- | --- |
| `RVC_PYTHON` | Python 可执行文件路径（推荐使用 RVC 整合包内的 `runtime\python.exe`） |
| `RVC_DIR` | RVC 根目录（未设置时自动尝试从 `python.exe` 上级目录推断） |
| `QWEN_MODEL_DIR` | 本地 `Qwen3-TTS-12Hz-1.7B-VoiceDesign` 权重目录 |
| `QWEN_OVERLAY_DIR` | 可选的独立 `qwen-tts` 依赖覆盖目录（默认 `./qwen_overlay`） |
| `QWEN_OFFLOAD_CPU` | 设为 `0` 可将 Qwen 权重常驻显存（默认 `1` 每次合成后卸载回 CPU） |
| `RVC_MODELS_DIR` | 可选的默认 RVC 模型扫描目录 |
| `COMPANION_ALLOWED_ORIGINS` | 可选的额外允许跨域 Origin 列表（英文逗号分隔，如自部署域名） |

---

## HTTP API 一览

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/health` | 健康检查：GPU 型号、剩余显存、当前 RVC 模型、缓存统计、Qwen worker 状态 |
| `GET` / `POST` | `/api/config` | 读取 / 更新并持久化伴侣配置（`companion_config.json`） |
| `GET` | `/api/presets` | 获取内置日语 / 中文活人感语气预设 |
| `GET` | `/api/models` | 扫描本机 RVC `.pth` / `.index` 模型（支持 `?scan_dir=...`，自动去引号并返回 `dir_exists`） |
| `POST` | `/api/models/select` | 加载并切换当前 RVC 模型 |
| `POST` | `/api/split-sentences` | 清理 Markdown / 代码块 / LaTeX，按日/中/英标点切分为朗读短句 |
| `POST` | `/api/tts` | 执行 Qwen3-TTS + RVC 语音合成，返回 `audio/wav` 及 `X-Emotion` / `X-Duration-Sec` 等响应头 |
| `POST` | `/api/cache/clear` | 清空 `cache_audio/` 缓存音频 |
| `POST` | `/api/worker/unload` | 手动释放 Qwen3-TTS 占用的内存与 GPU 显存 |
