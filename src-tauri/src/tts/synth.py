import sys, os, warnings
warnings.filterwarnings("ignore")
os.environ["COQUI_TOS_AGREED"] = "1"
text, lang, ref, out = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]
from TTS.api import TTS
tts = TTS("tts_models/multilingual/multi-dataset/xtts_v2", progress_bar=False)
tts.tts_to_file(text=text, speaker_wav=ref, language=lang, file_path=out)
