import os, warnings
warnings.filterwarnings("ignore")
os.environ["COQUI_TOS_AGREED"] = "1"
print("[model] Whisper indiriliyor…", flush=True)
from faster_whisper import WhisperModel
WhisperModel("small", device="cpu", compute_type="int8")
print("[model] XTTS indiriliyor (≈1,8 GB)…", flush=True)
from TTS.api import TTS
TTS("tts_models/multilingual/multi-dataset/xtts_v2", progress_bar=True)
print("[model] hazır", flush=True)
