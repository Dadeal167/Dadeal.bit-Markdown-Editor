"""Local Companion Server for Dadealbit Markdown Editor + Live2D + User-Provided RVC/TTS.

Architecture:
- Pure static frontend (e.g., https://dadealbit.xyz/editor/ or offline single-file HTML)
  calls this localhost companion server over HTTP with CORS + Private Network Access headers.
- User models (Live2D + RVC .pth/.index + Qwen3-TTS weights) stay 100% local on the user's machine.
- Qwen3-TTS runs in an isolated child worker (`qwen_worker.py`) with CPU-offloading so
  8GB GPUs can run WebGL Live2D + Qwen3-TTS + RVC without OOM.
"""

import argparse
import atexit
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Set, Tuple

from fastapi import Body, FastAPI, HTTPException, Query, Request, Response
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field

COMPANION_DIR = Path(__file__).resolve().parent
AUDIO_CACHE_DIR = COMPANION_DIR / "cache_audio"
CONFIG_PATH = COMPANION_DIR / "companion_config.json"

DEFAULT_MAX_CACHE_MB = 200.0
DEFAULT_MAX_CACHE_FILES = 250
CACHE_AUDIO_EXTS = {".wav", ".mp3"}


def _clean_user_path(raw: Optional[str]) -> str:
    if not raw:
        return ""
    s = raw.strip()
    while len(s) >= 2 and s[0] == s[-1] and s[0] in ('"', "'"):
        s = s[1:-1].strip()
    return s


def _detect_default_rvc_dir() -> Optional[Path]:
    env_dir = _clean_user_path(os.environ.get("RVC_DIR", ""))
    if env_dir:
        candidate = Path(env_dir)
        if candidate.is_dir():
            return candidate
    # Auto-detect when launched via an RVC integration pack's bundled runtime/python.exe
    exe_parent = Path(sys.executable).resolve().parent
    for candidate in (exe_parent.parent, exe_parent, COMPANION_DIR):
        if (candidate / "infer" / "vc" / "modules.py").is_file():
            return candidate
    return None


def _ascii_staging_dir() -> Path:
    candidates = [
        Path(tempfile.gettempdir()) / "dadealbit_companion_staged",
        AUDIO_CACHE_DIR / "staged",
    ]
    for path in candidates:
        try:
            str(path).encode("ascii")
            return path
        except UnicodeEncodeError:
            continue
    return Path(tempfile.gettempdir()) / "dadealbit_companion_staged"


def stage_ascii_path(src_path: str, suffix: str) -> str:
    """Copy a file to an ASCII-only cache path if its path contains non-ASCII chars (for faiss on Windows)."""
    if not src_path:
        return ""
    src = Path(src_path).resolve()
    if not src.is_file():
        raise FileNotFoundError(f"File not found: {src}")
    try:
        str(src).encode("ascii")
        return str(src)
    except UnicodeEncodeError:
        stage_dir = _ascii_staging_dir()
        stage_dir.mkdir(parents=True, exist_ok=True)
        digest = hashlib.md5(str(src).encode("utf-8")).hexdigest()[:10]
        dst = stage_dir / f"staged_{digest}{suffix}"
        src_stat = src.stat()
        if (
            not dst.is_file()
            or dst.stat().st_size != src_stat.st_size
            or int(dst.stat().st_mtime) != int(src_stat.st_mtime)
        ):
            shutil.copy2(src, dst)
        return str(dst)


PRESET_CATALOG = [
    {
        "id": "genki_ja",
        "label": "元气日常 (日语 · 活人感)",
        "language": "Japanese",
        "emotion": "happy",
        "default_target_f0": 375.0,
        "default_index_rate": 0.55,
        "sample_text": "ねえねえ、ノートちゃんと保存できたよ！ちょっとだけ一息ついてもいいんじゃない？",
    },
    {
        "id": "sajiao_ja",
        "label": "贴耳撒娇 (日语 · 活人感)",
        "language": "Japanese",
        "emotion": "shy",
        "default_target_f0": 375.0,
        "default_index_rate": 0.55,
        "sample_text": "ねえ…たまには画面ばっかり見てないで、少し休憩してお話ししようよ？ずっと隣で待ってたんだよ…ふふっ。",
    },
    {
        "id": "excited_ja",
        "label": "惊喜迎接 (日语 · 活人感)",
        "language": "Japanese",
        "emotion": "excited",
        "default_target_f0": 375.0,
        "default_index_rate": 0.55,
        "sample_text": "おかえり〜！待ってたんだよ！今日も一緒にきれいなノートを書こうね、準備バッチリだからっ！",
    },
    {
        "id": "pout_ja",
        "label": "叹气傲娇 (日语 · 活人感)",
        "language": "Japanese",
        "emotion": "pout",
        "default_target_f0": 375.0,
        "default_index_rate": 0.55,
        "sample_text": "はぁ…もう、また夜更かししてるでしょ？ダメだよほんとに、ちゃんと休まないと怒っちゃうんだからね？",
    },
    {
        "id": "gentle_ja",
        "label": "温柔闲聊 (日语 · 活人感)",
        "language": "Japanese",
        "emotion": "gentle",
        "default_target_f0": 375.0,
        "default_index_rate": 0.55,
        "sample_text": "ノートちゃんと保存できたよ。今日もすごく頑張ったね…ふふっ、ちょっと休憩してお茶でも飲もう？",
    },
    {
        "id": "genki",
        "label": "元气闲聊 (中文 · 活人感)",
        "language": "Chinese",
        "emotion": "happy",
        "default_target_f0": 375.0,
        "default_index_rate": 0.45,
        "sample_text": "呀，笔记存好啦！今天好认真啊，稍微歇一会儿喝口水吧。",
    },
    {
        "id": "sajiao",
        "label": "撒娇亲昵 (中文 · 活人感)",
        "language": "Chinese",
        "emotion": "shy",
        "default_target_f0": 375.0,
        "default_index_rate": 0.45,
        "sample_text": "别光顾着盯屏幕嘛，休息一下聊两句好不好呀？我一直坐在这儿陪你呢。",
    },
    {
        "id": "excited",
        "label": "惊喜开心 (中文 · 活人感)",
        "language": "Chinese",
        "emotion": "excited",
        "default_target_f0": 375.0,
        "default_index_rate": 0.45,
        "sample_text": "哇，你回来啦！今天也一起写点好玩的东西吧！",
    },
    {
        "id": "gentle",
        "label": "温柔陪伴 (中文 · 活人感)",
        "language": "Chinese",
        "emotion": "gentle",
        "default_target_f0": 375.0,
        "default_index_rate": 0.45,
        "sample_text": "文档已经保存好啦，不用着急，慢慢写就行。",
    },
]

PRESET_BY_ID = {p["id"]: p for p in PRESET_CATALOG}


class QwenWorkerClient:
    def __init__(self):
        self._proc: Optional[subprocess.Popen] = None
        self._lock = threading.Lock()

    def is_running(self) -> bool:
        proc = self._proc
        return proc is not None and proc.poll() is None

    def _read_proto_json(self) -> Dict[str, Any]:
        prefix = "__QWEN_JSON__:"
        while True:
            line = self._proc.stdout.readline()
            if not line:
                self._proc = None
                raise RuntimeError("qwen_worker terminated unexpectedly")
            if line.startswith(prefix):
                return json.loads(line[len(prefix) :])

    def _ensure_started(self):
        if self._proc is not None and self._proc.poll() is None:
            return
        worker_script = COMPANION_DIR / "qwen_worker.py"
        env = os.environ.copy()
        env.setdefault("QWEN_OFFLOAD_CPU", "1")
        self._proc = subprocess.Popen(
            [sys.executable, "-u", str(worker_script)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=None,
            text=True,
            encoding="utf-8",
            env=env,
        )
        info = self._read_proto_json()
        if info.get("event") != "ready":
            raise RuntimeError(f"Unexpected qwen_worker handshake: {info}")

    def synth(
        self,
        text: str,
        out_path: Path,
        preset: str = "genki_ja",
        instruct: str = "",
        language: str = "Japanese",
        seed: int = 42,
        temperature: float = 0.92,
        top_p: float = 0.95,
    ) -> Dict[str, Any]:
        with self._lock:
            self._ensure_started()
            payload = {
                "cmd": "synth",
                "text": text,
                "out": str(out_path),
                "preset": preset,
                "instruct": instruct,
                "language": language,
                "seed": seed,
                "temperature": temperature,
                "top_p": top_p,
            }
            self._proc.stdin.write(json.dumps(payload, ensure_ascii=False) + "\n")
            self._proc.stdin.flush()
            resp = self._read_proto_json()
            if not resp.get("ok"):
                raise RuntimeError(resp.get("error", "Unknown Qwen3-TTS worker error"))
            return resp

    def _stop_proc_locked(self, proc: subprocess.Popen, timeout: float = 5.0) -> None:
        self._proc = None
        if proc.poll() is None:
            try:
                if proc.stdin and not proc.stdin.closed:
                    proc.stdin.write(json.dumps({"cmd": "quit"}) + "\n")
                    proc.stdin.flush()
                    proc.stdin.close()
            except Exception:
                pass
            try:
                proc.wait(timeout=timeout)
            except subprocess.TimeoutExpired:
                try:
                    proc.terminate()
                    proc.wait(timeout=2.0)
                except subprocess.TimeoutExpired:
                    try:
                        proc.kill()
                        proc.wait(timeout=2.0)
                    except Exception:
                        pass
        for pipe in (proc.stdin, proc.stdout):
            if pipe and not pipe.closed:
                try:
                    pipe.close()
                except Exception:
                    pass

    def unload(self, stop_process: bool = True, timeout: float = 5.0) -> Dict[str, Any]:
        """Release Qwen3-TTS weights from RAM/VRAM (and optionally stop the child process)."""
        with self._lock:
            proc = self._proc
            if proc is None or proc.poll() is not None:
                self._proc = None
                return {
                    "ok": True,
                    "was_running": False,
                    "worker_running": False,
                    "loaded": False,
                }
            if stop_process:
                self._stop_proc_locked(proc, timeout=timeout)
                return {
                    "ok": True,
                    "was_running": True,
                    "worker_running": False,
                    "loaded": False,
                }
            try:
                proc.stdin.write(json.dumps({"cmd": "unload"}) + "\n")
                proc.stdin.flush()
                resp = self._read_proto_json()
                return {
                    "ok": bool(resp.get("ok", True)),
                    "was_running": True,
                    "worker_running": proc.poll() is None,
                    "loaded": bool(resp.get("loaded", False)),
                }
            except Exception:
                self._stop_proc_locked(proc, timeout=timeout)
                return {
                    "ok": True,
                    "was_running": True,
                    "worker_running": False,
                    "loaded": False,
                }

    def shutdown(self, timeout: float = 5.0) -> bool:
        """Gracefully send quit and terminate the worker process so no orphan remains."""
        with self._lock:
            proc = self._proc
            if proc is None:
                return False
            was_alive = proc.poll() is None
            self._stop_proc_locked(proc, timeout=timeout)
            return was_alive


class RVCEngine:
    def __init__(
        self,
        rvc_dir: Optional[Path] = None,
        initial_model: Optional[Path] = None,
        initial_index: Optional[Path] = None,
    ):
        self.rvc_dir: Optional[Path] = rvc_dir
        self._lock = threading.Lock()
        self._vc = None
        self._cfg = None
        self.current_model: Optional[Path] = (
            initial_model.resolve() if (initial_model is not None and initial_model.is_file()) else None
        )
        self.current_index: Optional[Path] = (
            initial_index.resolve() if (initial_index is not None and initial_index.is_file()) else None
        )
        self._loaded_model_key: str = ""

    def _require_rvc_dir(self) -> Path:
        if self.rvc_dir is None or not self.rvc_dir.is_dir():
            raise RuntimeError(
                "RVC runtime directory not configured. "
                "Pass --rvc-dir or set the RVC_DIR environment variable (or launch with your RVC pack's runtime/python.exe)."
            )
        return self.rvc_dir

    def _init_rvc_runtime(self):
        if self._vc is not None:
            return
        rvc_dir = self._require_rvc_dir()
        os.environ["RVC_CUDA_GRAPH"] = "0"
        os.environ["OPENBLAS_NUM_THREADS"] = "1"
        os.environ["rmvpe_root"] = str(rvc_dir / "assets" / "rmvpe")
        os.environ["index_root"] = str(rvc_dir / "logs")
        os.environ["outside_index_root"] = str(rvc_dir / "assets" / "indices")
        os.environ["PATH"] = f"{rvc_dir};{rvc_dir / 'runtime'};" + os.environ.get("PATH", "")
        if str(rvc_dir) not in sys.path:
            sys.path.insert(0, str(rvc_dir))

        import torch

        if not getattr(torch, "_deskpet_patched_load", False):
            _orig = torch.load

            def _compat(*a, **kw):
                kw.setdefault("weights_only", False)
                return _orig(*a, **kw)

            torch.load = _compat
            torch._deskpet_patched_load = True

        orig_cwd = os.getcwd()
        orig_argv = sys.argv
        try:
            os.chdir(rvc_dir)
            sys.argv = [sys.argv[0]]
            from configs.config import Config
            from infer.vc.modules import VC

            self._cfg = Config()
            self._vc = VC(self._cfg)
        finally:
            sys.argv = orig_argv
            os.chdir(orig_cwd)

    def ensure_model(self, model_path: Path, index_path: Optional[Path] = None):
        model_path = model_path.resolve()
        if not model_path.is_file():
            raise FileNotFoundError(f"RVC model not found: {model_path}")
        if index_path is not None and str(index_path).strip():
            index_path = Path(index_path).resolve()
            if not index_path.is_file():
                index_path = None
        else:
            index_path = None

        self._init_rvc_runtime()
        rvc_dir = self._require_rvc_dir()
        key = str(model_path)
        if self._loaded_model_key != key:
            orig_cwd = os.getcwd()
            try:
                os.environ["weight_root"] = str(model_path.parent)
                os.chdir(rvc_dir)
                self._vc.get_vc(model_path.name)
                self._loaded_model_key = key
            finally:
                os.chdir(orig_cwd)
        self.current_model = model_path
        self.current_index = index_path

    def convert(
        self,
        src_audio: Path,
        out_wav: Path,
        model_path: Optional[Path] = None,
        index_path: Optional[Path] = None,
        pitch: str = "auto",
        target_f0: float = 375.0,
        index_rate: float = 0.55,
        f0_method: str = "rmvpe",
        rms_mix_rate: float = 0.08,
        protect: float = 0.20,
    ) -> Dict[str, Any]:
        import librosa
        import numpy as np
        import soundfile as sf

        use_model = model_path or self.current_model
        use_index = index_path if index_path is not None else self.current_index
        if use_model is None:
            raise RuntimeError("No RVC .pth model selected")

        with self._lock:
            self.ensure_model(use_model, use_index)
            rvc_dir = self._require_rvc_dir()
            staged_index = stage_ascii_path(str(use_index), ".index") if use_index else ""

            raw_med = 0.0
            if str(pitch).strip().lower() == "auto":
                y_f0, sr_f0 = librosa.load(str(src_audio), sr=16000, mono=True)
                f0_vals, vf, _ = librosa.pyin(y_f0, fmin=100, fmax=900, sr=sr_f0)
                voiced = f0_vals[vf & np.isfinite(f0_vals)]
                if len(voiced) > 0:
                    raw_med = float(np.median(voiced))
                    low_band = target_f0 * 0.85
                    high_band = target_f0 * 1.11
                    if low_band <= raw_med <= high_band:
                        shift = 0
                    else:
                        shift = int(round(12.0 * np.log2(target_f0 / max(raw_med, 80.0))))
                        shift = max(-6, min(6, shift))
                else:
                    shift = 0
            else:
                shift = int(pitch)

            t0 = time.perf_counter()
            orig_cwd = os.getcwd()
            try:
                os.chdir(rvc_dir)
                info, opt = self._vc.vc_single(
                    sid=0,
                    input_audio_path=str(src_audio),
                    f0_up_key=shift,
                    f0_method=f0_method,
                    file_index=staged_index,
                    index_rate=index_rate if staged_index else 0.0,
                    resample_sr=0,
                    rms_mix_rate=rms_mix_rate,
                    protect=protect,
                )
            finally:
                os.chdir(orig_cwd)
            dt = time.perf_counter() - t0
            if not opt or opt[0] is None or opt[1] is None:
                raise RuntimeError(f"RVC inference failed: {info}")

            tgt_sr, audio_opt = opt
            out_wav.parent.mkdir(parents=True, exist_ok=True)
            sf.write(str(out_wav), audio_opt, tgt_sr, subtype="PCM_16")
            dur = len(audio_opt) / float(tgt_sr)

            return {
                "sr": int(tgt_sr),
                "duration": round(dur, 3),
                "pitch_shift": shift,
                "raw_f0": round(raw_med, 1),
                "rvc_sec": round(dt, 3),
            }


def scan_rvc_models(scan_dir: Path) -> List[Dict[str, str]]:
    if not scan_dir.is_dir():
        return []
    pths = sorted(scan_dir.rglob("*.pth"))
    indices = list(scan_dir.rglob("*.index"))
    results = []
    for pth in pths:
        same_dir_idx = [ix for ix in indices if ix.parent == pth.parent]
        chosen_idx = str(same_dir_idx[0]) if same_dir_idx else ""
        results.append(
            {
                "name": pth.stem,
                "model_path": str(pth),
                "index_path": chosen_idx,
            }
        )
    return results


# ---------------------------------------------------------------------------
# Persistent Companion Config (`companion/companion_config.json`)
# ---------------------------------------------------------------------------

CONFIG_KEYS = (
    "rvc_python",
    "rvc_dir",
    "qwen_model_dir",
    "port",
    "scan_dir",
    "model_path",
    "index_path",
    "default_preset",
    "default_index_rate",
    "default_target_f0",
    "max_cache_mb",
)


def _parse_port(value: Any, fallback: int = 8765) -> int:
    try:
        p = int(value)
        if 1024 <= p <= 65535:
            return p
    except (TypeError, ValueError):
        pass
    return fallback


def build_default_config() -> Dict[str, Any]:
    env_python = _clean_user_path(os.environ.get("RVC_PYTHON", ""))
    env_rvc = _clean_user_path(os.environ.get("RVC_DIR", ""))
    env_qwen = _clean_user_path(os.environ.get("QWEN_MODEL_DIR", ""))
    env_scan = _clean_user_path(os.environ.get("RVC_MODELS_DIR", ""))
    env_port = _parse_port(os.environ.get("COMPANION_PORT", ""), 8765)
    return {
        "rvc_python": env_python if (env_python and Path(env_python).is_file()) else "",
        "rvc_dir": env_rvc if (env_rvc and Path(env_rvc).is_dir()) else "",
        "qwen_model_dir": env_qwen if (env_qwen and Path(env_qwen).is_dir()) else "",
        "port": env_port,
        "scan_dir": env_scan if (env_scan and Path(env_scan).is_dir()) else "",
        "model_path": "",
        "index_path": "",
        "default_preset": "genki_ja",
        "default_index_rate": 0.55,
        "default_target_f0": 375.0,
        "max_cache_mb": DEFAULT_MAX_CACHE_MB,
    }


class ConfigManager:
    def __init__(self, config_path: Path = CONFIG_PATH):
        self.config_path = Path(config_path)
        self._lock = threading.Lock()
        self._data: Dict[str, Any] = build_default_config()

    def load(self) -> Dict[str, Any]:
        with self._lock:
            defaults = build_default_config()
            cfg = dict(defaults)
            if not self.config_path.is_file():
                self._data = cfg
                return dict(self._data)
            try:
                raw = json.loads(self.config_path.read_text(encoding="utf-8"))
                if not isinstance(raw, dict):
                    raw = {}
            except Exception as e:
                print(
                    f"[Companion] Warning: failed to parse {self.config_path}, using defaults: {e}",
                    file=sys.stderr,
                    flush=True,
                )
                self._data = cfg
                return dict(self._data)

            if "rvc_python" in raw and isinstance(raw["rvc_python"], str):
                rp = _clean_user_path(raw["rvc_python"])
                if rp and Path(rp).is_file():
                    cfg["rvc_python"] = str(Path(rp))
                else:
                    cfg["rvc_python"] = defaults["rvc_python"]

            if "rvc_dir" in raw and isinstance(raw["rvc_dir"], str):
                rd = _clean_user_path(raw["rvc_dir"])
                if rd and Path(rd).is_dir():
                    cfg["rvc_dir"] = str(Path(rd))
                else:
                    cfg["rvc_dir"] = defaults["rvc_dir"]

            if "qwen_model_dir" in raw and isinstance(raw["qwen_model_dir"], str):
                qd = _clean_user_path(raw["qwen_model_dir"])
                if qd and Path(qd).is_dir():
                    cfg["qwen_model_dir"] = str(Path(qd))
                else:
                    cfg["qwen_model_dir"] = defaults["qwen_model_dir"]

            if "port" in raw and raw["port"] is not None:
                cfg["port"] = _parse_port(raw["port"], defaults["port"])

            if "scan_dir" in raw and isinstance(raw["scan_dir"], str):
                sd = _clean_user_path(raw["scan_dir"])
                if sd and Path(sd).is_dir():
                    cfg["scan_dir"] = str(Path(sd))
                else:
                    cfg["scan_dir"] = defaults["scan_dir"]

            if "model_path" in raw and isinstance(raw["model_path"], str):
                mp = _clean_user_path(raw["model_path"])
                if mp and Path(mp).is_file():
                    cfg["model_path"] = str(Path(mp).resolve())
                    raw_ix = _clean_user_path(raw.get("index_path", "")) if isinstance(raw.get("index_path"), str) else ""
                    if raw_ix and Path(raw_ix).is_file():
                        cfg["index_path"] = str(Path(raw_ix).resolve())
                    else:
                        cfg["index_path"] = ""
                else:
                    cfg["model_path"] = ""
                    cfg["index_path"] = ""

            if "default_preset" in raw and isinstance(raw["default_preset"], str):
                preset_id = raw["default_preset"].strip()
                if preset_id in PRESET_BY_ID:
                    cfg["default_preset"] = preset_id

            if "default_index_rate" in raw and raw["default_index_rate"] is not None:
                try:
                    val = float(raw["default_index_rate"])
                    if 0.0 <= val <= 1.0:
                        cfg["default_index_rate"] = round(val, 3)
                except (TypeError, ValueError):
                    pass

            if "default_target_f0" in raw and raw["default_target_f0"] is not None:
                try:
                    val = float(raw["default_target_f0"])
                    if 60.0 <= val <= 900.0:
                        cfg["default_target_f0"] = round(val, 1)
                except (TypeError, ValueError):
                    pass

            if "max_cache_mb" in raw and raw["max_cache_mb"] is not None:
                try:
                    val = float(raw["max_cache_mb"])
                    if 10.0 <= val <= 20480.0:
                        cfg["max_cache_mb"] = round(val, 1)
                except (TypeError, ValueError):
                    pass

            self._data = cfg
            return dict(self._data)

    def get(self) -> Dict[str, Any]:
        with self._lock:
            return dict(self._data)

    def save(self, updates: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        with self._lock:
            if updates:
                for k, v in updates.items():
                    if k in CONFIG_KEYS:
                        self._data[k] = v
            self.config_path.parent.mkdir(parents=True, exist_ok=True)
            tmp = self.config_path.with_suffix(".json.tmp")
            tmp.write_text(
                json.dumps(self._data, ensure_ascii=False, indent=2) + "\n",
                encoding="utf-8",
            )
            os.replace(tmp, self.config_path)
            return dict(self._data)


# ---------------------------------------------------------------------------
# Smart Multilingual Markdown Cleaner & Sentence Splitter
# ---------------------------------------------------------------------------

_FENCED_CODE_RE = re.compile(
    r"(?:^|\n)[ \t]*(`{3,}|~{3,})[^\n]*\n(?:[\s\S]*?\n)?[ \t]*\1[ \t]*(?=\n|$)"
)
_UNCLOSED_FENCE_RE = re.compile(r"(?:^|\n)[ \t]*(`{3,}|~{3,})[^\n]*[\s\S]*\Z")
_HTML_COMMENT_RE = re.compile(r"<!--[\s\S]*?-->")
_LATEX_DISPLAY_DOLLAR_RE = re.compile(r"\$\$[\s\S]*?\$\$")
_LATEX_DISPLAY_BRACKET_RE = re.compile(r"\\\[[\s\S]*?\\\]")
_LATEX_INLINE_PAREN_RE = re.compile(r"\\\([\s\S]*?\\\)")
_LATEX_INLINE_DOLLAR_RE = re.compile(
    r"(?<!\$)\$(?!\s|\d+(?:[.,]\d+)?(?:\s|$))([^$\n]+?)(?<!\s)\$(?!\$)"
)
_MD_IMAGE_RE = re.compile(r"!\[[^\]]*\]\([^)]*\)")
_MD_LINK_RE = re.compile(r"\[([^\]]+)\]\([^)]*\)")
_MD_REF_LINK_RE = re.compile(r"\[([^\]]+)\]\[[^\]]*\]")
_MD_REF_DEF_RE = re.compile(r"^[ \t]*\[[^\]]+\]:[ \t]*\S+.*$", re.MULTILINE)
_URL_RE = re.compile(r"https?://[^\s<>)\]]+")
_HTML_BR_RE = re.compile(r"<br\s*/?>", re.IGNORECASE)
_HTML_TAG_RE = re.compile(r"</?[a-zA-Z][^>]*>")
_HR_LINE_RE = re.compile(r"^[ \t]*(?:[-*_][ \t]*){3,}$", re.MULTILINE)
_TABLE_SEP_RE = re.compile(
    r"^[ \t]*\|?[ \t]*:?-{2,}:?[ \t]*(?:\|[ \t]*:?-{2,}:?[ \t]*)+\|?[ \t]*$",
    re.MULTILINE,
)
_BLOCKQUOTE_RE = re.compile(r"^[ \t]*(?:>[ \t]*)+", re.MULTILINE)
_HEADING_RE = re.compile(r"^[ \t]*#{1,6}[ \t]+", re.MULTILINE)
_HEADING_TRAIL_RE = re.compile(r"[ \t]+#+[ \t]*$", re.MULTILINE)
_TASK_LIST_RE = re.compile(r"^[ \t]*[-*+][ \t]+\[[ xX]\][ \t]+", re.MULTILINE)
_UL_LIST_RE = re.compile(r"^[ \t]*[-*+][ \t]+", re.MULTILINE)
_INLINE_CODE_RE = re.compile(r"`+([^`\n]+)`+")
_STRIKE_RE = re.compile(r"~~([^~\n]+)~~")
_BOLD_ITALIC_STAR_RE = re.compile(r"\*{1,3}([^*\n]+)\*{1,3}")
_BOLD_ITALIC_UNDER_RE = re.compile(r"(?<!\w)_{1,3}([^_\n]+)_{1,3}(?!\w)")
_MD_ESCAPE_RE = re.compile(r"\\([#*`_\[\]()~>\\])")

_KANA_RE = re.compile(r"[\u3040-\u309F\u30A0-\u30FF\uFF66-\uFF9F]")
_CJK_RE = re.compile(r"[\u3400-\u4DBF\u4E00-\u9FFF]")
_LATIN_RE = re.compile(r"[A-Za-z]")
_HAS_SPEAKABLE_RE = re.compile(
    r"[A-Za-z0-9\u3040-\u309F\u30A0-\u30FF\u3400-\u4DBF\u4E00-\u9FFF"
    r"\uAC00-\uD7AF\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A]"
)
_ABBREV_RE = re.compile(
    r"\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc|e\.g|i\.e|Fig|No|Vol)\.$",
    re.IGNORECASE,
)

_CLOSING_BRACKETS = set("」』”’\"')）】》〉")
_STRONG_TERM_CHARS = set("。！？!?")
_CLAUSE_BREAK_CHARS = set("、，,；;：:—–")


def clean_markdown_for_tts(text: str) -> str:
    if not text:
        return ""
    s = text.replace("\r\n", "\n").replace("\r", "\n")
    s = _FENCED_CODE_RE.sub("\n", s)
    s = _UNCLOSED_FENCE_RE.sub("\n", s)
    s = _HTML_COMMENT_RE.sub("", s)
    s = _LATEX_DISPLAY_DOLLAR_RE.sub("\n", s)
    s = _LATEX_DISPLAY_BRACKET_RE.sub("\n", s)
    s = _LATEX_INLINE_PAREN_RE.sub(" ", s)
    s = _LATEX_INLINE_DOLLAR_RE.sub(" ", s)
    s = _MD_IMAGE_RE.sub("", s)
    s = _MD_LINK_RE.sub(r"\1", s)
    s = _MD_REF_LINK_RE.sub(r"\1", s)
    s = _MD_REF_DEF_RE.sub("", s)
    s = _URL_RE.sub("", s)
    s = _HTML_BR_RE.sub("\n", s)
    s = _HTML_TAG_RE.sub("", s)
    s = _HR_LINE_RE.sub("", s)
    s = _TABLE_SEP_RE.sub("", s)
    s = _BLOCKQUOTE_RE.sub("", s)
    s = _HEADING_RE.sub("", s)
    s = _HEADING_TRAIL_RE.sub("", s)
    s = _TASK_LIST_RE.sub("", s)
    s = _UL_LIST_RE.sub("", s)
    s = _INLINE_CODE_RE.sub(r"\1", s)
    s = s.replace("`", "")
    s = _STRIKE_RE.sub(r"\1", s)
    for _ in range(3):
        prev = s
        s = _BOLD_ITALIC_STAR_RE.sub(r"\1", s)
        s = _BOLD_ITALIC_UNDER_RE.sub(r"\1", s)
        if s == prev:
            break
    s = _MD_ESCAPE_RE.sub(r"\1", s)
    s = s.replace("*", "").replace("|", " ")
    lines = []
    for raw_line in s.split("\n"):
        cleaned_line = re.sub(r"[ \t]+", " ", raw_line).strip()
        if cleaned_line:
            lines.append(cleaned_line)
    return "\n".join(lines)


def detect_language(text: str) -> str:
    cleaned = clean_markdown_for_tts(text)
    kana = len(_KANA_RE.findall(cleaned))
    cjk = len(_CJK_RE.findall(cleaned))
    latin = len(_LATIN_RE.findall(cleaned))
    if kana >= 2 or (kana >= 1 and (kana + cjk) * 3 >= latin):
        return "Japanese"
    if cjk >= 2 and cjk * 5 >= latin:
        return "Chinese"
    if cjk >= 1 and latin == 0:
        return "Chinese"
    return "English"


def _is_english_sentence_dot(line: str, idx: int, seg_start: int) -> bool:
    n = len(line)
    if line[idx : idx + 3] == "...":
        after = idx + 3
        return after >= n or line[after].isspace() or line[after] in _CLOSING_BRACKETS or not line[after].isascii()
    if idx + 1 < n:
        nxt = line[idx + 1]
        if nxt.isascii() and not nxt.isspace() and nxt not in _CLOSING_BRACKETS:
            return False
    prefix = line[seg_start : idx + 1]
    if _ABBREV_RE.search(prefix):
        return False
    if idx >= 1 and line[idx - 1].isupper() and (idx == 1 or not line[idx - 2].isalpha()):
        return False
    return True


def _split_line_sentences(line: str) -> List[str]:
    out: List[str] = []
    n = len(line)
    start = 0
    i = 0
    while i < n:
        ch = line[i]
        is_boundary = False
        if ch in _STRONG_TERM_CHARS:
            is_boundary = True
        elif ch == "." and _is_english_sentence_dot(line, i, start):
            is_boundary = True
        elif ch == "…":
            is_boundary = True

        if is_boundary:
            end = i + 1
            while end < n and (line[end] in _STRONG_TERM_CHARS or line[end] in ".…"):
                end += 1
            while end < n and line[end] in _CLOSING_BRACKETS:
                end += 1
            seg = line[start:end].strip()
            if seg:
                out.append(seg)
            i = end
            while i < n and line[i].isspace():
                i += 1
            start = i
        else:
            i += 1

    tail = line[start:].strip()
    if tail:
        out.append(tail)
    return out


def _join_fragments(left: str, right: str) -> str:
    if not left:
        return right
    if not right:
        return left
    if left[-1].isascii() and right[0].isascii() and not left[-1].isspace() and not right[0].isspace():
        return f"{left} {right}"
    return f"{left}{right}"


def _split_long_clause(sentence: str, max_chars: int) -> List[str]:
    if len(sentence) <= max_chars:
        return [sentence]

    clauses: List[str] = []
    n = len(sentence)
    start = 0
    i = 0
    while i < n:
        if sentence[i] in _CLAUSE_BREAK_CHARS:
            end = i + 1
            while end < n and sentence[end] in _CLOSING_BRACKETS:
                end += 1
            part = sentence[start:end].strip()
            if part:
                clauses.append(part)
            i = end
            while i < n and sentence[i].isspace():
                i += 1
            start = i
        else:
            i += 1
    rem = sentence[start:].strip()
    if rem:
        clauses.append(rem)

    bounded: List[str] = []
    for clause in clauses:
        if len(clause) <= max_chars:
            bounded.append(clause)
            continue
        if " " in clause:
            words = clause.split()
            cur = ""
            for w in words:
                if len(w) > max_chars:
                    if cur:
                        bounded.append(cur)
                        cur = ""
                    for pos in range(0, len(w), max_chars):
                        bounded.append(w[pos : pos + max_chars])
                elif not cur:
                    cur = w
                elif len(cur) + 1 + len(w) <= max_chars:
                    cur = f"{cur} {w}"
                else:
                    bounded.append(cur)
                    cur = w
            if cur:
                bounded.append(cur)
        else:
            for pos in range(0, len(clause), max_chars):
                bounded.append(clause[pos : pos + max_chars])

    packed: List[str] = []
    for part in bounded:
        if not packed:
            packed.append(part)
            continue
        joined = _join_fragments(packed[-1], part)
        if len(joined) <= max_chars:
            packed[-1] = joined
        else:
            packed.append(part)
    return packed


def split_text_for_tts(text: str, max_chars: int = 85) -> List[str]:
    """Strip Markdown/LaTeX and split multilingual text into TTS-ready sentences."""
    limit = max(8, int(max_chars))
    cleaned = clean_markdown_for_tts(text)
    if not cleaned:
        return []

    raw_chunks: List[str] = []
    for line in cleaned.split("\n"):
        for sent in _split_line_sentences(line):
            for piece in _split_long_clause(sent, limit):
                piece = piece.strip()
                if piece and _HAS_SPEAKABLE_RE.search(piece):
                    raw_chunks.append(piece)

    if not raw_chunks:
        return []

    min_frag = 4
    merged: List[str] = []
    i = 0
    while i < len(raw_chunks):
        cur = raw_chunks[i]
        if len(cur) < min_frag:
            if i + 1 < len(raw_chunks):
                if not merged:
                    raw_chunks[i + 1] = _join_fragments(cur, raw_chunks[i + 1])
                    i += 1
                    continue
                cand_prev = _join_fragments(merged[-1], cur)
                cand_next = _join_fragments(cur, raw_chunks[i + 1])
                if len(cand_prev) <= limit:
                    merged[-1] = cand_prev
                    i += 1
                    continue
                if len(cand_next) <= limit:
                    raw_chunks[i + 1] = cand_next
                    i += 1
                    continue
                if len(merged[-1]) <= len(raw_chunks[i + 1]):
                    merged[-1] = cand_prev
                else:
                    raw_chunks[i + 1] = cand_next
                i += 1
                continue
            if merged:
                merged[-1] = _join_fragments(merged[-1], cur)
                i += 1
                continue
        merged.append(cur)
        i += 1

    return merged


# ---------------------------------------------------------------------------
# Audio Cache LRU Pruning & Stats
# ---------------------------------------------------------------------------

cache_lock = threading.Lock()


def _is_managed_cache_audio(path: Path) -> bool:
    return (
        path.is_file()
        and path.suffix.lower() in CACHE_AUDIO_EXTS
        and (path.name.startswith("tts_") or path.name.startswith("raw_"))
    )


def _paired_meta_path(audio_path: Path) -> Optional[Path]:
    if audio_path.name.startswith("tts_"):
        meta = audio_path.with_suffix(".json")
        if meta.is_file():
            return meta
    return None


def touch_cache_file(path: Path) -> None:
    try:
        st = path.stat()
        os.utime(path, (time.time(), st.st_mtime))
    except OSError:
        pass


def get_cache_stats(cache_dir: Path = AUDIO_CACHE_DIR) -> Dict[str, Any]:
    if not cache_dir.is_dir():
        return {"cache_files": 0, "cache_mb": 0.0, "total_bytes": 0}
    audio_count = 0
    total_bytes = 0
    for p in cache_dir.iterdir():
        if not p.is_file():
            continue
        name = p.name
        if not (name.startswith("tts_") or name.startswith("raw_")):
            continue
        suf = p.suffix.lower()
        if suf in CACHE_AUDIO_EXTS or suf == ".json":
            try:
                sz = p.stat().st_size
            except OSError:
                continue
            total_bytes += sz
            if suf in CACHE_AUDIO_EXTS:
                audio_count += 1
    return {
        "cache_files": audio_count,
        "cache_mb": round(total_bytes / (1024.0 * 1024.0), 2),
        "total_bytes": total_bytes,
    }


def prune_audio_cache(
    cache_dir: Path = AUDIO_CACHE_DIR,
    max_cache_mb: float = DEFAULT_MAX_CACHE_MB,
    max_files: int = DEFAULT_MAX_CACHE_FILES,
    exclude_names: Optional[Iterable[str]] = None,
) -> Dict[str, Any]:
    if not cache_dir.is_dir():
        return {"removed_files": 0, "freed_mb": 0.0, "remaining_files": 0, "remaining_mb": 0.0}

    exclude: Set[str] = set(exclude_names or ())
    max_bytes = int(max(0.0, float(max_cache_mb)) * 1024 * 1024)
    max_files = max(0, int(max_files))

    with cache_lock:
        audio_entries: List[Tuple[float, float, Path, Optional[Path], int]] = []
        audio_stems: Set[str] = set()
        orphan_jsons: List[Path] = []

        for p in list(cache_dir.iterdir()):
            if _is_managed_cache_audio(p):
                audio_stems.add(p.stem)

        for p in list(cache_dir.iterdir()):
            if not p.is_file():
                continue
            if _is_managed_cache_audio(p):
                try:
                    st = p.stat()
                except OSError:
                    continue
                meta = _paired_meta_path(p)
                entry_bytes = st.st_size
                if meta is not None:
                    try:
                        entry_bytes += meta.stat().st_size
                    except OSError:
                        meta = None
                audio_entries.append((st.st_atime, st.st_mtime, p, meta, entry_bytes))
            elif p.name.startswith("tts_") and p.suffix.lower() == ".json":
                if p.stem not in audio_stems and p.name not in exclude:
                    orphan_jsons.append(p)

        freed_bytes = 0
        removed_files = 0

        for oj in orphan_jsons:
            try:
                sz = oj.stat().st_size
                oj.unlink()
                freed_bytes += sz
            except OSError:
                pass

        audio_entries.sort(key=lambda item: (item[0], item[1]))
        total_bytes = sum(item[4] for item in audio_entries)
        remaining_count = len(audio_entries)

        for _, _, audio_path, meta_path, entry_bytes in audio_entries:
            if remaining_count <= max_files and total_bytes <= max_bytes:
                break
            if audio_path.name in exclude:
                continue
            removed_audio = False
            try:
                audio_path.unlink()
                removed_audio = True
            except OSError:
                pass
            if removed_audio:
                removed_files += 1
                remaining_count -= 1
                total_bytes -= entry_bytes
                freed_bytes += entry_bytes
                if meta_path is not None and meta_path.name not in exclude:
                    try:
                        meta_path.unlink()
                    except OSError:
                        pass

        return {
            "removed_files": removed_files,
            "freed_mb": round(freed_bytes / (1024.0 * 1024.0), 3),
            "remaining_files": remaining_count,
            "remaining_mb": round(max(0, total_bytes) / (1024.0 * 1024.0), 2),
        }


def clear_audio_cache(cache_dir: Path = AUDIO_CACHE_DIR) -> Dict[str, Any]:
    if not cache_dir.is_dir():
        return {"ok": True, "removed_files": 0, "freed_mb": 0.0, "cache_files": 0, "cache_mb": 0.0}
    removed_audio = 0
    freed_bytes = 0
    with cache_lock:
        for p in list(cache_dir.iterdir()):
            if not p.is_file():
                continue
            if not (p.name.startswith("tts_") or p.name.startswith("raw_")):
                continue
            suf = p.suffix.lower()
            if suf not in CACHE_AUDIO_EXTS and suf != ".json":
                continue
            try:
                sz = p.stat().st_size
                p.unlink()
                freed_bytes += sz
                if suf in CACHE_AUDIO_EXTS:
                    removed_audio += 1
            except OSError:
                pass
    stats = get_cache_stats(cache_dir)
    return {
        "ok": True,
        "removed_files": removed_audio,
        "freed_mb": round(freed_bytes / (1024.0 * 1024.0), 3),
        "cache_files": stats["cache_files"],
        "cache_mb": stats["cache_mb"],
    }


def _get_gpu_info() -> Tuple[Optional[str], Optional[int]]:
    gpu_name = None
    vram_free_mb = None
    try:
        import torch

        if torch.cuda.is_available():
            gpu_name = torch.cuda.get_device_name(0)
            free_b, _ = torch.cuda.mem_get_info(0)
            vram_free_mb = round(free_b / (1024 * 1024))
    except Exception:
        pass
    return gpu_name, vram_free_mb


class TTSRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=600)
    preset: Optional[str] = None
    instruct: str = ""
    language: str = ""
    backend: str = "qwen"
    model_path: str = ""
    index_path: str = ""
    skip_rvc: bool = False
    index_rate: Optional[float] = None
    pitch: str = "auto"
    target_f0: Optional[float] = None
    rms_mix_rate: float = Field(default=0.08, ge=0.0, le=1.0)
    protect: float = Field(default=0.20, ge=0.0, le=0.5)
    temperature: float = Field(default=0.92, ge=0.1, le=1.5)
    top_p: float = Field(default=0.95, ge=0.1, le=1.0)
    seed: int = 42
    use_cache: bool = True


class SelectModelRequest(BaseModel):
    model_path: str
    index_path: str = ""


class ConfigUpdateRequest(BaseModel):
    rvc_python: Optional[str] = None
    rvc_dir: Optional[str] = None
    qwen_model_dir: Optional[str] = None
    port: Optional[int] = Field(default=None, ge=1024, le=65535)
    scan_dir: Optional[str] = None
    model_path: Optional[str] = None
    index_path: Optional[str] = None
    default_preset: Optional[str] = None
    default_index_rate: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    default_target_f0: Optional[float] = Field(default=None, ge=60.0, le=900.0)
    max_cache_mb: Optional[float] = Field(default=None, ge=10.0, le=20480.0)


class SplitSentencesRequest(BaseModel):
    text: str = Field(default="", max_length=50000)
    max_chars: int = Field(default=85, ge=10, le=500)


class WorkerUnloadRequest(BaseModel):
    stop_process: bool = True


app = FastAPI(title="Dadealbit Local Voice Companion (Qwen3-TTS + RVC)")
config_store = ConfigManager(CONFIG_PATH)
_boot_cfg = config_store.load()
if not _clean_user_path(os.environ.get("QWEN_MODEL_DIR", "")) and _boot_cfg.get("qwen_model_dir"):
    os.environ["QWEN_MODEL_DIR"] = str(_boot_cfg["qwen_model_dir"])
_boot_rvc_dir = _detect_default_rvc_dir()
if _boot_rvc_dir is None and _boot_cfg.get("rvc_dir"):
    _cand_rvc = Path(_boot_cfg["rvc_dir"])
    if _cand_rvc.is_dir():
        _boot_rvc_dir = _cand_rvc
qwen_worker = QwenWorkerClient()
rvc_engine = RVCEngine(
    rvc_dir=_boot_rvc_dir,
    initial_model=Path(_boot_cfg["model_path"]) if _boot_cfg.get("model_path") else None,
    initial_index=Path(_boot_cfg["index_path"]) if _boot_cfg.get("index_path") else None,
)
pipeline_lock = threading.Lock()

atexit.register(qwen_worker.shutdown)


@app.on_event("shutdown")
def _on_app_shutdown():
    qwen_worker.shutdown()


_LOOPBACK_ORIGIN_RE = re.compile(r"^https?://(?:localhost|127\.0\.0\.1)(?::\d+)?$", re.IGNORECASE)
_DADEALBIT_ORIGIN_RE = re.compile(r"^https://(?:[a-z0-9-]+\.)*dadealbit\.xyz$", re.IGNORECASE)
_EXTRA_ALLOWED_ORIGINS: Set[str] = {
    item.strip().rstrip("/")
    for item in os.environ.get("COMPANION_ALLOWED_ORIGINS", "").split(",")
    if item.strip()
}


def _is_allowed_origin(origin: str) -> bool:
    if not origin:
        return True
    cleaned = origin.strip().rstrip("/")
    if _LOOPBACK_ORIGIN_RE.match(cleaned):
        return True
    if cleaned == "null":
        # Local single-file HTML opened via file:// sends Origin: null
        return True
    if _DADEALBIT_ORIGIN_RE.match(cleaned):
        return True
    return cleaned in _EXTRA_ALLOWED_ORIGINS


@app.middleware("http")
async def cors_and_pna_middleware(request: Request, call_next):
    origin = (request.headers.get("origin") or "").strip()
    allowed = _is_allowed_origin(origin)

    if origin and not allowed:
        return JSONResponse(
            status_code=403,
            content={"detail": f"Origin not allowed by local companion: {origin}"},
            headers={"Vary": "Origin"},
        )

    if request.method == "OPTIONS":
        resp = Response(status_code=204)
    else:
        resp = await call_next(request)

    if origin and allowed:
        resp.headers["Access-Control-Allow-Origin"] = origin
        resp.headers["Access-Control-Allow-Private-Network"] = "true"
        resp.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
        resp.headers["Access-Control-Allow-Headers"] = (
            request.headers.get("access-control-request-headers") or "Content-Type"
        )
        resp.headers["Access-Control-Expose-Headers"] = (
            "X-Emotion, X-Pitch-Shift, X-Raw-F0, X-Cache-Hit, X-Duration-Sec, X-Timing-Ms"
        )
    resp.headers["Vary"] = "Origin"
    return resp


@app.get("/")
def api_root():
    return {
        "ok": True,
        "service": "Dadealbit Local Voice Companion (Qwen3-TTS + RVC)",
        "editor": "https://dadealbit.xyz/editor/",
        "health": "/api/health",
    }


@app.get("/api/health")
def api_health():
    gpu_name, vram_free_mb = _get_gpu_info()
    cache_stats = get_cache_stats(AUDIO_CACHE_DIR)
    return {
        "ok": True,
        "gpu": gpu_name,
        "vram_free_mb": vram_free_mb,
        "rvc_dir": str(rvc_engine.rvc_dir) if rvc_engine.rvc_dir else "",
        "current_rvc_model": str(rvc_engine.current_model) if rvc_engine.current_model else "",
        "current_rvc_index": str(rvc_engine.current_index) if rvc_engine.current_index else "",
        "cache_files": cache_stats["cache_files"],
        "cache_mb": cache_stats["cache_mb"],
        "qwen_worker_running": qwen_worker.is_running(),
    }


@app.get("/api/config")
def api_get_config():
    return {"ok": True, **config_store.get()}


@app.post("/api/config")
def api_update_config(req: ConfigUpdateRequest):
    updates: Dict[str, Any] = {}
    if req.rvc_python is not None:
        rp = _clean_user_path(req.rvc_python)
        if rp == "":
            updates["rvc_python"] = ""
        elif Path(rp).is_file():
            updates["rvc_python"] = str(Path(rp))
        else:
            raise HTTPException(status_code=400, detail=f"Python executable not found: {rp}")

    if req.rvc_dir is not None:
        rd = _clean_user_path(req.rvc_dir)
        if rd == "":
            updates["rvc_dir"] = ""
        elif Path(rd).is_dir():
            updates["rvc_dir"] = str(Path(rd))
            rvc_engine.rvc_dir = Path(rd)
        else:
            raise HTTPException(status_code=400, detail=f"RVC directory not found: {rd}")

    if req.qwen_model_dir is not None:
        qd = _clean_user_path(req.qwen_model_dir)
        if qd == "":
            updates["qwen_model_dir"] = ""
        elif Path(qd).is_dir():
            updates["qwen_model_dir"] = str(Path(qd))
            os.environ["QWEN_MODEL_DIR"] = str(Path(qd))
        else:
            raise HTTPException(status_code=400, detail=f"Qwen model directory not found: {qd}")

    if req.port is not None:
        updates["port"] = _parse_port(req.port, 8765)

    if req.scan_dir is not None:
        sd = _clean_user_path(req.scan_dir)
        updates["scan_dir"] = str(Path(sd)) if (sd and Path(sd).is_dir()) else sd

    if req.model_path is not None:
        mp = _clean_user_path(req.model_path)
        if mp == "":
            updates["model_path"] = ""
            if req.index_path is None:
                updates["index_path"] = ""
        else:
            p = Path(mp)
            if not p.is_file():
                raise HTTPException(status_code=400, detail=f"RVC model not found: {mp}")
            updates["model_path"] = str(p.resolve())

    if req.index_path is not None:
        ix = _clean_user_path(req.index_path)
        if ix == "":
            updates["index_path"] = ""
        else:
            p = Path(ix)
            if not p.is_file():
                raise HTTPException(status_code=400, detail=f"RVC index not found: {ix}")
            updates["index_path"] = str(p.resolve())

    if req.default_preset is not None:
        preset_id = req.default_preset.strip()
        if preset_id not in PRESET_BY_ID:
            raise HTTPException(status_code=400, detail=f"Unknown preset: {preset_id}")
        updates["default_preset"] = preset_id

    if req.default_index_rate is not None:
        updates["default_index_rate"] = round(float(req.default_index_rate), 3)

    if req.default_target_f0 is not None:
        updates["default_target_f0"] = round(float(req.default_target_f0), 1)

    if req.max_cache_mb is not None:
        updates["max_cache_mb"] = round(float(req.max_cache_mb), 1)

    saved = config_store.save(updates)

    if "model_path" in updates or "index_path" in updates:
        with rvc_engine._lock:
            if "model_path" in updates:
                rvc_engine.current_model = Path(saved["model_path"]) if saved["model_path"] else None
            if "index_path" in updates:
                rvc_engine.current_index = Path(saved["index_path"]) if saved["index_path"] else None

    if "max_cache_mb" in updates:
        prune_audio_cache(
            AUDIO_CACHE_DIR,
            max_cache_mb=saved["max_cache_mb"],
            max_files=DEFAULT_MAX_CACHE_FILES,
        )

    return {"ok": True, **saved}


@app.post("/api/split-sentences")
def api_split_sentences(req: SplitSentencesRequest):
    sentences = split_text_for_tts(req.text, max_chars=req.max_chars)
    detected_language = detect_language(req.text)
    return {
        "sentences": sentences,
        "detected_language": detected_language,
    }


@app.post("/api/cache/clear")
def api_cache_clear():
    return clear_audio_cache(AUDIO_CACHE_DIR)


@app.post("/api/worker/unload")
def api_worker_unload(req: Optional[WorkerUnloadRequest] = Body(default=None)):
    stop_process = True if req is None else bool(req.stop_process)
    with pipeline_lock:
        result = qwen_worker.unload(stop_process=stop_process)
        if "torch" in sys.modules:
            try:
                import torch

                if torch.cuda.is_available():
                    torch.cuda.empty_cache()
            except Exception:
                pass
    _, vram_free_mb = _get_gpu_info()
    result["vram_free_mb"] = vram_free_mb
    return result


@app.get("/api/presets")
def api_presets():
    return {"presets": PRESET_CATALOG}


@app.get("/api/models")
def api_models(scan_dir: Optional[str] = Query(default=None)):
    cfg = config_store.get()
    cleaned_param = _clean_user_path(scan_dir)
    effective_scan_dir = cleaned_param if cleaned_param else _clean_user_path(cfg.get("scan_dir"))
    dir_path = Path(effective_scan_dir) if effective_scan_dir else None
    dir_exists = bool(dir_path and dir_path.is_dir())
    models = scan_rvc_models(dir_path) if dir_exists else []
    return {
        "scan_dir": effective_scan_dir,
        "dir_exists": dir_exists,
        "models": models,
        "current_model": str(rvc_engine.current_model) if rvc_engine.current_model else "",
        "current_index": str(rvc_engine.current_index) if rvc_engine.current_index else "",
    }


@app.post("/api/models/select")
def api_select_model(req: SelectModelRequest):
    mp = _clean_user_path(req.model_path)
    ix_raw = _clean_user_path(req.index_path)
    m = Path(mp)
    ix = Path(ix_raw) if ix_raw else None
    try:
        with pipeline_lock:
            rvc_engine.ensure_model(m, ix)
        current_model = str(rvc_engine.current_model)
        current_index = str(rvc_engine.current_index) if rvc_engine.current_index else ""
        config_store.save(
            {
                "model_path": current_model,
                "index_path": current_index,
            }
        )
        return {
            "ok": True,
            "current_model": current_model,
            "current_index": current_index,
        }
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/api/tts")
def api_tts(req: TTSRequest):
    if req.backend != "qwen":
        raise HTTPException(status_code=400, detail="Only local backend='qwen' is enabled")

    t_start = time.perf_counter()
    cfg = config_store.get()
    preset_id = (req.preset or "").strip() or cfg["default_preset"]
    preset_meta = PRESET_BY_ID.get(preset_id, PRESET_CATALOG[0])
    language = req.language.strip() or preset_meta["language"]

    if req.index_rate is not None:
        index_rate = req.index_rate
    elif preset_id == cfg["default_preset"]:
        index_rate = cfg["default_index_rate"]
    else:
        index_rate = preset_meta["default_index_rate"]

    if req.target_f0 is not None:
        target_f0 = req.target_f0
    elif preset_id == cfg["default_preset"]:
        target_f0 = cfg["default_target_f0"]
    else:
        target_f0 = preset_meta["default_target_f0"]

    emotion = preset_meta["emotion"]

    req_model = _clean_user_path(req.model_path)
    req_index = _clean_user_path(req.index_path)
    model_path = Path(req_model).resolve() if req_model else rvc_engine.current_model
    index_path = Path(req_index).resolve() if req_index else rvc_engine.current_index

    cache_obj: Dict[str, Any] = {
        "v": "natural_v2",
        "text": req.text.strip(),
        "preset": preset_id,
        "instruct": req.instruct.strip(),
        "language": language,
        "backend": "qwen",
        "model": "" if req.skip_rvc else str(model_path or ""),
        "index": "" if req.skip_rvc else str(index_path or ""),
        "index_rate": round(index_rate, 3),
        "pitch": req.pitch,
        "target_f0": round(target_f0, 1),
        "rms_mix_rate": round(req.rms_mix_rate, 3),
        "protect": round(req.protect, 3),
        "temperature": round(req.temperature, 3),
        "top_p": round(req.top_p, 3),
        "seed": req.seed,
    }
    if req.skip_rvc:
        cache_obj["skip_rvc"] = True
    cache_payload = json.dumps(cache_obj, sort_keys=True, ensure_ascii=False)
    cache_key = hashlib.sha1(cache_payload.encode("utf-8")).hexdigest()[:16]
    AUDIO_CACHE_DIR.mkdir(parents=True, exist_ok=True)

    cached_audio = AUDIO_CACHE_DIR / f"tts_{cache_key}.wav"
    cached_meta = AUDIO_CACHE_DIR / f"tts_{cache_key}.json"

    if req.use_cache and cached_audio.is_file() and cached_audio.stat().st_size > 1000:
        touch_cache_file(cached_audio)
        if cached_meta.is_file():
            touch_cache_file(cached_meta)
        meta = {}
        if cached_meta.is_file():
            try:
                meta = json.loads(cached_meta.read_text(encoding="utf-8"))
            except Exception:
                meta = {}
        ms = int((time.perf_counter() - t_start) * 1000)
        return FileResponse(
            cached_audio,
            media_type="audio/wav",
            headers={
                "X-Emotion": emotion,
                "X-Pitch-Shift": str(meta.get("pitch_shift", 0)),
                "X-Raw-F0": str(meta.get("raw_f0", 0)),
                "X-Cache-Hit": "1",
                "X-Duration-Sec": str(meta.get("duration", 0)),
                "X-Timing-Ms": str(ms),
            },
        )

    raw_file = AUDIO_CACHE_DIR / f"raw_{cache_key}.wav"

    try:
        with pipeline_lock:
            try:
                tts_info = qwen_worker.synth(
                    text=req.text.strip(),
                    out_path=raw_file,
                    preset=preset_id,
                    instruct=req.instruct.strip(),
                    language=language,
                    seed=req.seed,
                    temperature=req.temperature,
                    top_p=req.top_p,
                )

                if req.skip_rvc:
                    os.replace(raw_file, cached_audio)
                    final_path = cached_audio
                    rvc_info = {
                        "pitch_shift": 0,
                        "raw_f0": 0,
                        "duration": tts_info.get("duration", 0),
                    }
                    cached_meta.write_text(json.dumps(rvc_info), encoding="utf-8")
                else:
                    rvc_info = rvc_engine.convert(
                        src_audio=raw_file,
                        out_wav=cached_audio,
                        model_path=model_path,
                        index_path=index_path,
                        pitch=req.pitch,
                        target_f0=target_f0,
                        index_rate=index_rate,
                        rms_mix_rate=req.rms_mix_rate,
                        protect=req.protect,
                    )
                    final_path = cached_audio
                    cached_meta.write_text(json.dumps(rvc_info), encoding="utf-8")
            finally:
                if raw_file.is_file():
                    try:
                        raw_file.unlink()
                    except OSError:
                        pass

        touch_cache_file(final_path)
        prune_audio_cache(
            AUDIO_CACHE_DIR,
            max_cache_mb=cfg["max_cache_mb"],
            max_files=DEFAULT_MAX_CACHE_FILES,
            exclude_names={final_path.name, cached_meta.name},
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Synthesis failed: {e}")

    ms = int((time.perf_counter() - t_start) * 1000)
    return FileResponse(
        final_path,
        media_type="audio/wav",
        headers={
            "X-Emotion": emotion,
            "X-Pitch-Shift": str(rvc_info.get("pitch_shift", 0)),
            "X-Raw-F0": str(rvc_info.get("raw_f0", 0)),
            "X-Cache-Hit": "0",
            "X-Duration-Sec": str(rvc_info.get("duration", 0)),
            "X-Timing-Ms": str(ms),
        },
    )


def main():
    import uvicorn

    parser = argparse.ArgumentParser(description="Dadealbit Local Voice Companion Server")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=None)
    parser.add_argument("--rvc-dir", default="", help="Path to your local RVC directory")
    parser.add_argument("--qwen-model-dir", default="", help="Path to your local Qwen3-TTS model directory")
    parser.add_argument("--scan-dir", default="", help="Initial directory to scan for RVC .pth/.index models")
    args = parser.parse_args()

    cfg = config_store.get()
    persist_updates: Dict[str, Any] = {}

    if not cfg.get("rvc_python") and Path(sys.executable).is_file():
        persist_updates["rvc_python"] = str(Path(sys.executable))

    if args.rvc_dir:
        rvc_dir = Path(_clean_user_path(args.rvc_dir))
        if rvc_dir.is_dir():
            rvc_engine.rvc_dir = rvc_dir
            persist_updates["rvc_dir"] = str(rvc_dir)
    if args.qwen_model_dir:
        qd = _clean_user_path(args.qwen_model_dir)
        os.environ["QWEN_MODEL_DIR"] = qd
        if qd and Path(qd).is_dir():
            persist_updates["qwen_model_dir"] = str(Path(qd))
    if args.scan_dir:
        sd = _clean_user_path(args.scan_dir)
        if sd and Path(sd).is_dir():
            persist_updates["scan_dir"] = str(Path(sd))

    if args.port is not None:
        port = _parse_port(args.port, 8765)
        persist_updates["port"] = port
    else:
        env_port_raw = os.environ.get("COMPANION_PORT", "").strip()
        port = _parse_port(env_port_raw, _parse_port(cfg.get("port"), 8765))

    if persist_updates:
        config_store.save(persist_updates)

    print(f"[Companion] Starting on http://{args.host}:{port}", flush=True)
    print(f"[Companion] Python    : {sys.executable}", flush=True)
    if rvc_engine.rvc_dir:
        print(f"[Companion] RVC dir   : {rvc_engine.rvc_dir}", flush=True)
    else:
        print("[Companion] RVC dir   : (not set — pass --rvc-dir or set RVC_DIR for RVC conversion)", flush=True)
    qwen_dir = _clean_user_path(os.environ.get("QWEN_MODEL_DIR", "")) or str(
        COMPANION_DIR / "models" / "Qwen3-TTS-12Hz-1.7B-VoiceDesign"
    )
    print(f"[Companion] Qwen dir  : {qwen_dir}", flush=True)
    uvicorn.run(app, host=args.host, port=port, log_level="info")


if __name__ == "__main__":
    main()
