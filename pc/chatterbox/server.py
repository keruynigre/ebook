"""
Ebook read-aloud server: Chatterbox Multilingual on this computer, for the
phone on the same Wi-Fi. OpenAI-style endpoint:

  POST /v1/audio/speech  {"input": "...", "voice": "default", "language": "tr"}
       -> audio/wav (24 kHz, 16-bit, mono)
  GET  /v1/audio/voices  -> {"voices": ["default", ...]}
  GET  /health           -> {"ok": true, "device": "cuda"}

Voices: put a 5-15 second clean recording (wav/mp3/flac) of a voice into the
"voices" folder next to this file; its file name becomes the voice name.
"default" is Chatterbox's built-in voice.

Start with start.bat (it installs everything the first time).
"""

import base64
import io
import json
import os
import re
import sys
import threading
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import numpy as np
import torch
from chatterbox.mtl_tts import SUPPORTED_LANGUAGES, ChatterboxMultilingualTTS

HERE = Path(__file__).resolve().parent
VOICES = HERE / "voices"
PORT = int(os.environ.get("EBOOK_TTS_PORT", "8890"))
# One request produces at most ~40 s of speech: longer text is spoken sentence by sentence.
MAX_CHUNK = 260
# Sentences shorter than this ("Evet.") are spoken together with the next one.
MIN_PIECE = 30
AUDIO_EXT = {".wav", ".mp3", ".flac", ".ogg", ".m4a"}

device = "cuda" if torch.cuda.is_available() else "cpu"
print(f"Chatterbox yukleniyor ({device})... ilk seferde model indirilir, biraz surer.", flush=True)
model = ChatterboxMultilingualTTS.from_pretrained(device=device)
default_conds = model.conds
lock = threading.Lock()
current_voice = "default"


def voice_files() -> dict:
    VOICES.mkdir(exist_ok=True)
    return {p.stem: p for p in sorted(VOICES.iterdir()) if p.suffix.lower() in AUDIO_EXT}


def use_voice(name: str) -> None:
    """Load the voice's conditioning once; later requests with the same voice reuse it."""
    global current_voice
    if name == current_voice:
        return
    path = voice_files().get(name)
    if path is None:
        model.conds = default_conds
        current_voice = "default"
        return
    model.prepare_conditionals(str(path))
    current_voice = name


def chunks(text: str) -> list:
    """One piece per sentence (very short ones join the next), long sentences cut at commas:
    the phone gets the exact time of each sentence for its follow-along highlight."""
    out = []
    for para in re.split(r"\n\s*\n", text):
        para = " ".join(para.split())
        if not para:
            continue
        piece = ""
        for sent in re.split(r"(?:(?<=[.!?…])|(?<=[.!?…][\"”’»)]))\s+", para):
            while len(sent) > MAX_CHUNK:
                cut = sent.rfind(",", 0, MAX_CHUNK)
                if cut < MAX_CHUNK // 3:
                    cut = sent.rfind(" ", 0, MAX_CHUNK)
                if cut <= 0:
                    cut = MAX_CHUNK
                if piece:
                    out.append((piece, False))
                    piece = ""
                out.append((sent[: cut + 1].strip(), False))
                sent = sent[cut + 1 :].strip()
            if piece and (len(piece) >= MIN_PIECE or len(piece) + 1 + len(sent) > MAX_CHUNK):
                out.append((piece, False))
                piece = ""
            piece = f"{piece} {sent}".strip()
        if piece:
            out.append((piece, False))
        if out:
            out[-1] = (out[-1][0], True)  # paragraph end: a longer pause
    return [c for c in out if re.search(r"\w", c[0])]


def speak(text: str, voice: str, language: str, exaggeration: float):
    """Returns the WAV bytes and when each piece is spoken: [{"text", "t0", "t1"}] (seconds)."""
    lang = language.lower() if language and language.lower() in SUPPORTED_LANGUAGES else "en"
    sr = model.sr
    parts = []
    segments = []
    at = 0
    with lock:
        use_voice(voice)
        for piece, para_end in chunks(text):
            wav = model.generate(piece, language_id=lang, exaggeration=exaggeration, cfg_weight=0.5).squeeze(0).numpy()
            segments.append({"text": piece, "t0": round(at / sr, 3), "t1": round((at + len(wav)) / sr, 3)})
            gap = np.zeros(int(sr * (0.55 if para_end else 0.25)), dtype=np.float32)
            parts += [wav, gap]
            at += len(wav) + len(gap)
    audio = np.concatenate(parts) if parts else np.zeros(int(sr * 0.3), dtype=np.float32)
    pcm = (np.clip(audio, -1.0, 1.0) * 32767).astype("<i2").tobytes()
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes(pcm)
    return buf.getvalue(), segments


class Handler(BaseHTTPRequestHandler):
    def _send(self, code: int, body: bytes, ctype: str, extra: dict = None) -> None:
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _json(self, code: int, obj) -> None:
        self._send(code, json.dumps(obj, ensure_ascii=False).encode(), "application/json; charset=utf-8")

    def do_GET(self):
        if self.path.startswith("/health"):
            return self._json(200, {"ok": True, "device": device, "engine": "chatterbox-multilingual"})
        if self.path.startswith("/v1/audio/voices"):
            return self._json(200, {"voices": ["default", *voice_files().keys()]})
        if self.path.startswith("/v1/models"):
            return self._json(200, {"data": [{"id": "chatterbox-multilingual"}]})
        self._json(404, {"error": {"message": "not found"}})

    def do_POST(self):
        if not self.path.startswith("/v1/audio/speech"):
            return self._json(404, {"error": {"message": "not found"}})
        try:
            body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
            text = str(body.get("input") or "").strip()
            if not text:
                return self._json(400, {"error": {"message": "input is empty"}})
            exaggeration = float(body.get("exaggeration") or 0.5)
            audio, segments = speak(text, str(body.get("voice") or "default"), str(body.get("language") or "en"), exaggeration)
            # Sentence times for the phone's follow-along highlight (base64 JSON: headers are ASCII only).
            timing = base64.b64encode(json.dumps(segments, ensure_ascii=False).encode()).decode()
            self._send(200, audio, "audio/wav", {"X-Ebook-Segments": timing})
        except Exception as e:  # report every failure to the phone instead of dropping the connection
            print("hata:", e, file=sys.stderr, flush=True)
            self._json(500, {"error": {"message": str(e)}})

    def log_message(self, fmt, *args):
        print(f"{self.address_string()} {fmt % args}", flush=True)


if __name__ == "__main__":
    VOICES.mkdir(exist_ok=True)
    print(f"Hazir: telefonda adres olarak bu bilgisayarin IP'sini ve {PORT} portunu yazin (or. 192.168.1.20:{PORT}).", flush=True)
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
