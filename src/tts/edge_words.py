"""edge-tts with WordBoundary events: writes the mp3 and a JSON list of {text, start, end} (seconds).

usage: python edge_words.py VOICE RATE PITCH TEXT_FILE OUT_MP3 OUT_JSON
The edge-tts CLI only reports sentence boundaries, so dvk calls the library directly.
"""
import asyncio
import json
import sys

import edge_tts


async def main(voice, rate, pitch, text_file, out_mp3, out_json):
    with open(text_file, encoding="utf-8") as fh:
        text = fh.read()
    kw = {"rate": rate}
    if pitch:
        kw["pitch"] = pitch
    try:
        com = edge_tts.Communicate(text, voice, boundary="WordBoundary", **kw)
    except TypeError:  # edge-tts < 7: word boundaries are the default
        com = edge_tts.Communicate(text, voice, **kw)
    words = []
    with open(out_mp3, "wb") as mp3:
        async for chunk in com.stream():
            if chunk["type"] == "audio":
                mp3.write(chunk["data"])
            elif chunk["type"] == "WordBoundary":
                start = chunk["offset"] / 1e7
                words.append({"text": chunk["text"], "start": round(start, 3),
                              "end": round(start + chunk["duration"] / 1e7, 3)})
    with open(out_json, "w", encoding="utf-8") as fh:
        json.dump(words, fh, ensure_ascii=False)


if __name__ == "__main__":
    asyncio.run(main(*sys.argv[1:7]))
