"""faster-whisper with word timestamps: writes {"language", "words": [{"text", "start", "end"}]} (seconds).

usage: python fw_words.py AUDIO LANG MODEL OUT_JSON [PROMPT_FILE]
LANG may be "auto". The model is downloaded once to the Hugging Face cache (free, runs on the CPU).
"""
import json
import subprocess
import sys

import numpy as np
from faster_whisper import WhisperModel


def load(audio):
    """Decode with ffmpeg to 16 kHz mono float32 (faster-whisper's own decoder depends on the PyAV version)."""
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", audio, "-ac", "1", "-ar", "16000", "-f", "f32le", "-"],
                         check=True, capture_output=True).stdout
    return np.frombuffer(raw, dtype=np.float32)


def main(audio, lang, model, out_json, prompt_file=None):
    prompt = None
    if prompt_file:
        with open(prompt_file, encoding="utf-8") as fh:
            prompt = fh.read().strip() or None
    wm = WhisperModel(model, device="cpu", compute_type="int8")
    segments, info = wm.transcribe(load(audio), language=None if lang in ("", "auto") else lang, word_timestamps=True,
                                   initial_prompt=prompt, condition_on_previous_text=False, vad_filter=False)
    words = []
    for seg in segments:
        for w in seg.words or []:
            text = w.word.strip()
            if text:
                words.append({"text": text, "start": round(w.start, 3), "end": round(w.end, 3)})
    with open(out_json, "w", encoding="utf-8") as fh:
        json.dump({"language": info.language, "words": words}, fh, ensure_ascii=False)


if __name__ == "__main__":
    main(*sys.argv[1:6])
