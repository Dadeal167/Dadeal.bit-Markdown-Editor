"""Persistent isolated Qwen3-TTS VoiceDesign worker (CPU-offloads after each job).

Environment variables:
- QWEN_MODEL_DIR: local path to Qwen3-TTS-12Hz-1.7B-VoiceDesign weights directory
  (defaults to ./models/Qwen3-TTS-12Hz-1.7B-VoiceDesign).
- QWEN_OVERLAY_DIR: optional extra site-packages overlay directory (defaults to ./qwen_overlay).
- QWEN_OFFLOAD_CPU: set to "0" to keep weights on GPU between calls (default "1" for 8GB VRAM safety).
- HF_HUB_OFFLINE / TRANSFORMERS_OFFLINE: default to "1" so inference stays 100% local.
"""

import gc
import json
import os
import sys
import time
import traceback
from pathlib import Path
from typing import Optional

COMPANION_DIR = Path(__file__).resolve().parent
OVERLAY_DIR = Path(os.environ.get("QWEN_OVERLAY_DIR", "") or (COMPANION_DIR / "qwen_overlay"))
if OVERLAY_DIR.is_dir():
    sys.path.insert(0, str(OVERLAY_DIR))

DEFAULT_MODEL_DIR = COMPANION_DIR / "models" / "Qwen3-TTS-12Hz-1.7B-VoiceDesign"

STYLE_PRESETS = {
    "genki": (
        "坐在旁边跟熟人随口闲聊的十几岁活泼可爱少女，不是念稿子或刻意夹起来的二次元播音腔，"
        "而是带着自然换气声、轻快笑意和真实语速起伏的日常聊天，说到开心处语速略快、尾音轻盈上扬，非常有活人感。"
    ),
    "sajiao": (
        "凑在亲近的人耳边轻轻撒娇的十几岁清甜少女，没有做作的朗诵感，声线自然轻柔略带气声，"
        "夹杂淡淡的偷笑和真实停顿，尾音软软地拖长一点，亲密又鲜活。"
    ),
    "excited": (
        "见到好朋友忍不住开心迎上去聊天的十几岁明亮少女，不是夸张的舞台配音，而是真实的惊喜语气，"
        "带着轻快的吸气和笑声，语速有快有慢充满期待感与鲜活的生命力。"
    ),
    "gentle": (
        "在安静房间里陪在身边温柔安慰的十几岁柔和少女，不是念台词，而是边轻笑边慢慢聊天的自然口吻，"
        "声线轻盈带一点柔和气声，有真实的停顿与松弛感。"
    ),
    "genki_ja": (
        "仲の良い先輩に甘えながら楽しそうに雑談している10代後半の明るく可愛い少女のリアルな日常会話。"
        "作り込んだアニメ演技や台本朗読ではなく、自然な息遣いと少し早口になったり間を取ったりする生っぽいテンポ。"
        "声に笑顔と親近感があり、語尾が軽く弾んでリアルに生き生きしている。"
    ),
    "sajiao_ja": (
        "すぐ隣にいる親しい先輩に甘えながら話しかける10代後半の少し高めで可愛い少女のリアルな会話声。"
        "アニメ風の作り声や台本朗読ではなく、自然で柔らかい息混じりの甘い声。"
        "くすっと笑うニュアンスや自然な間合い、語尾のふわっとした余韻があり、本当に隣にいるような親密さ。"
    ),
    "excited_ja": (
        "仲の良い相手が戻ってきて嬉しそうに駆け寄って話しかける10代後半の明るく可愛い少女のリアルな会話。"
        "作り込んだアニメ演技ではなく、自然な息遣いと少し早口になる生っぽいテンポ、"
        "声に笑顔と親近感があり語尾が軽く弾んで生き生きしている。"
    ),
    "gentle_ja": (
        "すぐ隣に座っている親しい相手に、台本を読まずにその場で思いついたように話しかける20歳前後の可愛らしい少女。"
        "アニメ調の作り声ではなく、自然で少し息の混じった柔らかい声質。"
        "話すスピードに自然な緩急があり、嬉しそうな微笑みや軽い息継ぎ、語尾のふわっとした抜け感があるリアルな日常会話。"
    ),
    "pout_ja": (
        "親しい相手のことを本気で心配しながら少しだけ頬を膨らませてツッコむ、10代後半の少し高めで明るく可愛い少女のリアルな日常会話。"
        "小さなため息や自然な息継ぎ、ちょっと早口になる抑揚、優しさが滲む軽快なテンポで、台本感のない生々しい話し方。"
    ),
}

os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")


def resolve_instruct(instruct: str, preset: str) -> str:
    if instruct and instruct.strip():
        return instruct.strip()
    if preset in STYLE_PRESETS:
        return STYLE_PRESETS[preset]
    return STYLE_PRESETS["genki_ja"]


def set_seed(seed: Optional[int]) -> None:
    if seed is None or seed < 0:
        return
    import numpy as np
    import torch

    torch.manual_seed(seed)
    if torch.cuda.is_available():
        torch.cuda.manual_seed_all(seed)
    np.random.seed(seed)


def move_tts(tts, target_device: str):
    import torch

    dev = torch.device(target_device)
    tts.model.to(dev)
    tts.device = dev
    st = getattr(tts.model, "speech_tokenizer", None)
    if st is not None:
        if hasattr(st, "model") and hasattr(st.model, "to"):
            st.model.to(dev)
        if hasattr(st, "to"):
            st.to(dev)
        if hasattr(st, "device"):
            try:
                st.device = dev
            except Exception:
                pass
    if target_device == "cpu" and torch.cuda.is_available():
        torch.cuda.empty_cache()


def load_tts(model_dir: str):
    import torch
    from qwen_tts import Qwen3TTSModel

    resolved = Path(model_dir)
    if not resolved.is_dir():
        raise FileNotFoundError(
            f"Qwen3-TTS model directory not found: {resolved}. "
            "Set QWEN_MODEL_DIR to your local Qwen3-TTS-12Hz-1.7B-VoiceDesign directory."
        )

    t0 = time.perf_counter()
    for attn_impl in ("sdpa", "eager"):
        try:
            tts = Qwen3TTSModel.from_pretrained(
                str(resolved),
                dtype=torch.bfloat16,
                low_cpu_mem_usage=True,
                attn_implementation=attn_impl,
            )
            dt = time.perf_counter() - t0
            print(
                f"[qwen_worker] Loaded {resolved.name} (bf16, attn={attn_impl}) in {dt:.2f}s",
                file=sys.stderr,
                flush=True,
            )
            return tts
        except Exception as e:
            print(f"[qwen_worker] attn={attn_impl} failed: {e}", file=sys.stderr, flush=True)
    raise RuntimeError("Failed to load Qwen3-TTS model")


PROTO_PREFIX = "__QWEN_JSON__:"


def send_proto(proto_out, obj):
    proto_out.write(PROTO_PREFIX + json.dumps(obj, ensure_ascii=False) + "\n")
    proto_out.flush()


def offload_and_clear_cache(tts=None):
    if tts is not None:
        try:
            move_tts(tts, "cpu")
        except Exception:
            pass


def force_gc_and_empty_cuda():
    import torch

    gc.collect()
    if torch.cuda.is_available():
        torch.cuda.empty_cache()
        if hasattr(torch.cuda, "ipc_collect"):
            try:
                torch.cuda.ipc_collect()
            except Exception:
                pass


def main():
    # Redirect library print()/warnings away from protocol stdout
    proto_out = sys.stdout
    sys.stdout = sys.stderr

    import numpy as np
    import soundfile as sf
    import torch

    model_dir = os.environ.get("QWEN_MODEL_DIR", "").strip() or str(DEFAULT_MODEL_DIR)
    tts = None
    offload_cpu = os.environ.get("QWEN_OFFLOAD_CPU", "1") != "0"

    send_proto(proto_out, {"event": "ready", "model_dir": model_dir})

    try:
        for raw_line in sys.stdin:
            line = raw_line.strip()
            if not line:
                continue
            try:
                req = json.loads(line)
                cmd = req.get("cmd", "synth")
                if cmd == "ping":
                    send_proto(proto_out, {"ok": True, "loaded": tts is not None})
                    continue
                if cmd == "unload":
                    offload_and_clear_cache(tts)
                    tts = None
                    force_gc_and_empty_cuda()
                    send_proto(proto_out, {"ok": True, "loaded": False})
                    continue
                if cmd == "quit":
                    offload_and_clear_cache(tts)
                    tts = None
                    force_gc_and_empty_cuda()
                    try:
                        send_proto(proto_out, {"ok": True, "event": "bye"})
                    except Exception:
                        pass
                    break

                t0 = time.perf_counter()
                if tts is None:
                    tts = load_tts(req.get("model_dir") or model_dir)

                target_dev = "cuda:0" if torch.cuda.is_available() else "cpu"
                move_tts(tts, target_dev)

                text = req["text"]
                language = req.get("language", "Japanese")
                preset = req.get("preset", "genki_ja")
                instruct = resolve_instruct(req.get("instruct", ""), preset)
                seed = req.get("seed", 42)
                temperature = req.get("temperature", 0.92)
                top_p = req.get("top_p", 0.95)
                out_path = Path(req["out"])
                out_path.parent.mkdir(parents=True, exist_ok=True)

                gen_kwargs = {}
                if temperature is not None:
                    gen_kwargs["temperature"] = float(temperature)
                if top_p is not None:
                    gen_kwargs["top_p"] = float(top_p)

                set_seed(seed)
                t_gen = time.perf_counter()
                with torch.inference_mode():
                    wavs, sr = tts.generate_voice_design(
                        text=text,
                        language=language,
                        instruct=instruct,
                        **gen_kwargs,
                    )
                gen_s = time.perf_counter() - t_gen

                wav = np.asarray(wavs[0], dtype=np.float32)
                if wav.ndim > 1:
                    wav = wav.squeeze()
                peak = float(np.max(np.abs(wav))) if len(wav) else 0.0
                if peak > 0.99:
                    wav = wav / peak * 0.98
                sf.write(str(out_path), wav, int(sr), subtype="PCM_16")

                if offload_cpu and target_dev.startswith("cuda"):
                    move_tts(tts, "cpu")
                elif torch.cuda.is_available():
                    torch.cuda.empty_cache()

                total_s = time.perf_counter() - t0
                dur_s = len(wav) / float(sr)
                send_proto(
                    proto_out,
                    {
                        "ok": True,
                        "out": str(out_path),
                        "sr": int(sr),
                        "duration": round(dur_s, 3),
                        "gen_sec": round(gen_s, 3),
                        "total_sec": round(total_s, 3),
                    },
                )
            except Exception as e:
                if torch.cuda.is_available():
                    try:
                        if tts is not None and offload_cpu:
                            move_tts(tts, "cpu")
                        else:
                            torch.cuda.empty_cache()
                    except Exception:
                        pass
                send_proto(
                    proto_out,
                    {
                        "ok": False,
                        "error": f"{type(e).__name__}: {e}",
                        "trace": traceback.format_exc(),
                    },
                )
    finally:
        if tts is not None:
            offload_and_clear_cache(tts)
            tts = None
            force_gc_and_empty_cuda()


if __name__ == "__main__":
    main()
