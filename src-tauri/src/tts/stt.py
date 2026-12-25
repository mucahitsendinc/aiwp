import sys, json, warnings
warnings.filterwarnings("ignore")
from faster_whisper import WhisperModel
m = WhisperModel("small", device="cpu", compute_type="int8")
segs, info = m.transcribe(sys.argv[1], beam_size=1, vad_filter=True)
print(json.dumps({"lang": info.language, "text": " ".join(s.text.strip() for s in segs).strip()}, ensure_ascii=False))
