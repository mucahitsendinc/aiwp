import sys, os, json, select, warnings
warnings.filterwarnings("ignore")
os.environ["COQUI_TOS_AGREED"] = "1"
from TTS.api import TTS
tts = TTS("tts_models/multilingual/multi-dataset/xtts_v2", progress_bar=False)
print("READY", flush=True)
while True:
    r, _, _ = select.select([sys.stdin], [], [], 900)  # 15 dk boşta kalırsa kapan (bellek boşalsın)
    if not r: break
    line = sys.stdin.readline()
    if not line: break
    try:
        j = json.loads(line)
        tts.tts_to_file(text=j["text"], speaker_wav=j["ref"], language=j["lang"], file_path=j["out"])
        print("OK", flush=True)
    except Exception as e:
        print("ERR " + str(e).replace("\n", " ")[:300], flush=True)
