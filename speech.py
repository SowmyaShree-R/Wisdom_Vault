"""Loopback-only demo speech service. Audio is processed in memory."""
import io
import re
import unicodedata
from functools import lru_cache
from pathlib import Path
import asyncio
import multiprocessing as mp
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from starlette.concurrency import run_in_threadpool
from faster_whisper import WhisperModel
import av
import numpy as np
from faster_whisper.vad import get_speech_timestamps
from speech_checks import detect, retry_ranges, repeated_segments, LANGUAGES

def worker_main(pipe):
    while True:
        try:
            data, language = pipe.recv()
        except EOFError:
            return
        try:
            result = recognize(data, language, lambda update: pipe.send((102, update)))
            pipe.send((200, result))
        except HTTPException as exc:
            pipe.send((exc.status_code, exc.detail))
        except Exception:
            pipe.send((500, "Whisper could not process this clip. Try a shorter recording."))
        finally:
            del data


class SpeechQueue:
    def __init__(self):
        self.lock = asyncio.Lock()
        self.process = None

    def stop(self):
        if self.process:
            self.pipe.close()
            if self.process.is_alive():
                self.process.terminate()
            self.process.join(timeout=3)
            if self.process.is_alive():
                self.process.kill()
                self.process.join()
            self.process.close()
            self.process = None

    def start(self):
        if self.process and self.process.is_alive():
            return
        self.stop()
        ctx = mp.get_context("spawn")
        self.pipe, child = ctx.Pipe()
        self.process = ctx.Process(target=worker_main, args=(child,), daemon=True)
        self.process.start()
        child.close()

    async def run(self, request, data, language, progress):
        async with self.lock:
            if await request.is_disconnected():
                raise HTTPException(499, "Transcription cancelled.")
            progress.update(stage="Starting local worker")
            self.start()
            try:
                await run_in_threadpool(self.pipe.send, (data, language))
                deadline = asyncio.get_running_loop().time() + 1800
                while True:
                    if await request.is_disconnected():
                        raise HTTPException(499, "Transcription cancelled.")
                    if asyncio.get_running_loop().time() >= deadline:
                        raise HTTPException(504, "Transcription timed out. Try a shorter clip.")
                    if not self.pipe.poll():
                        await asyncio.sleep(.15)
                        continue
                    code, result = await run_in_threadpool(self.pipe.recv)
                    if code != 102:
                        break
                    progress.update(result)
            except (EOFError, OSError) as exc:
                self.stop()
                raise HTTPException(503, "Speech worker stopped. Retry your recording.") from exc
            except BaseException:
                self.stop()
                raise
            if code != 200:
                raise HTTPException(code, result)
            return result


@asynccontextmanager
async def lifespan(app):
    app.state.jobs = {}
    app.state.queue = SpeechQueue()
    try:
        yield
    finally:
        app.state.queue.stop()


app = FastAPI(lifespan=lifespan)
cache = Path(__file__).resolve().parent / ".runtime" / "turbo"
limit = 64 * 1024 * 1024


@lru_cache(maxsize=1)
def model():
    return WhisperModel(str(cache), device="cpu", compute_type="int8",
                        cpu_threads=6, local_files_only=True)


def decode_clip(data):
    # Bound decoded audio as well as the compressed request.
    frames = []
    count = 0
    converter = av.AudioResampler(format="flt", layout="mono", rate=16000)
    with av.open(io.BytesIO(data), mode="r") as source:
        for frame in source.decode(audio=0):
            frame.pts = None
            for chunk in converter.resample(frame):
                count += chunk.samples
                if count > 16000 * 600:
                    raise HTTPException(413, "Use a recording of ten minutes or less.")
                frames.append(chunk.to_ndarray().reshape(-1))
        frames.extend(c.to_ndarray().reshape(-1) for c in converter.resample(None))
    return np.concatenate(frames)


def looping(text):
    # Python's \w splits Tamil combining marks. Preserve them when comparing words.
    words = "".join(c if unicodedata.category(c)[0] in "LMN" else " "
                    for c in unicodedata.normalize("NFC", text.casefold())).split()
    for size in range(1, min(16, len(words) // 4) + 1):
        for i in range(len(words) - 4 * size + 1):
            if words[i:i+size] * 4 == words[i:i+4*size]:
                return True
    return False


def retry_span(engine, audio, language, part, report):
    """Retry only the suspect time range, with fresh context and one bounded pass."""
    start = max(0, int(part["start"] * 16000))
    end = min(len(audio), int(part["end"] * 16000))
    report(dict(stage=f"Rechecking speech at {part['start']:g}s"))
    recovered = []
    for pos in range(start, end, 12 * 16000):
        stop = min(end, pos + 12 * 16000)
        chunk = audio[pos:stop]
        text = ""
        if len(chunk) >= 4000 and get_speech_timestamps(chunk):
            segments, _ = engine.transcribe(
                chunk, language=language, task="transcribe", beam_size=1,
                best_of=1, temperature=0.0, without_timestamps=True,
                condition_on_previous_text=False, no_repeat_ngram_size=6,
                repetition_penalty=1.1, max_new_tokens=224)
            candidates = list(segments)
            if all(s.avg_logprob >= -1 and s.no_speech_prob < .6 for s in candidates):
                text = " ".join(s.text.strip() for s in candidates).strip()
        if not text or looping(text):
            text = f"[Review audio {pos/16000:g}s–{stop/16000:g}s]"
        recovered.append(dict(start=pos/16000, end=stop/16000, text=text,
                              uncertain=True, retried=True))
    return recovered


def recognize(data, lang, report):
    report(dict(stage="Decoding audio"))
    try:
        audio = decode_clip(data)
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(422, "Could not decode this audio. Try WAV or MP3.")
    duration = len(audio) / 16000
    report(dict(stage="Checking for speech", total=duration))
    spans = get_speech_timestamps(audio)
    if not spans:
        raise HTTPException(422, "No clear speech detected. Check playback and tab audio.")
    try:
        report(dict(stage="Loading Large V3 Turbo"))
        engine = model()
    except Exception as exc:
        raise HTTPException(503, "Large V3 Turbo unavailable. Check the local model installation.") from exc
    if lang in ("", "detect"):
        suggestion = detect(engine, audio, spans, report)
        if lang == "detect":
            return suggestion
        lang = suggestion["language"]
    # One greedy pass on CPU. Timestamp-only predictions can otherwise cause
    # repeated partial seeks. Use window-level timing for short recordings.
    short = len(audio) <= 30 * 16000
    report(dict(stage="Transcribing" if lang else "Detecting language"))
    segments, info = engine.transcribe(
        audio, language=lang or None, task="transcribe", beam_size=1,
        vad_filter=True, vad_parameters={"min_silence_duration_ms": 700},
        condition_on_previous_text=False, language_detection_segments=1,
        temperature=0.0, best_of=1, without_timestamps=short,
        no_repeat_ngram_size=10, repetition_penalty=1.05)
    report(dict(stage="Transcribing", language=info.language))
    parts = []
    processed = 0
    for s in segments:
        processed = max(processed, min(s.end, duration))
        report(dict(processed=processed))
        text = s.text.strip()
        if text:
            parts.append(dict(start=round(s.start, 2), end=round(s.end, 2), text=text,
                              uncertain=s.avg_logprob < -1 or s.compression_ratio > 2.2))
    if not parts or not info.duration_after_vad:
        raise HTTPException(422, "No clear speech detected. Check playback and tab audio.")
    checked = []
    for suspicious, part in retry_ranges(parts, looping):
        if suspicious and part["end"] > part["start"]:
            checked.extend(retry_span(engine, audio, info.language, part, report))
        else:
            checked.append(part)
    parts = checked
    for index in repeated_segments(parts):
        part = parts[index]
        part.update(text=f"[Review audio {part['start']:g}s–{part['end']:g}s]", uncertain=True)
    text = " ".join(p["text"] for p in parts)
    mismatch = info.language == "kn" and not re.search(r"[\u0C80-\u0CFF]", text)
    return dict(model="Whisper Large V3 Turbo", text=text, language=info.language, segments=parts,
                scriptWarning=mismatch, review=mismatch or looping(text) or any(p["uncertain"] for p in parts))



@app.post("/api/transcribe")
async def transcribe(request: Request, language: str = ""):
    if request.headers.get("x-vault-audio") != "1":
        raise HTTPException(415)
    if language not in ("", "detect", *LANGUAGES):
        raise HTTPException(422, "Unsupported language selection.")
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > limit:
            raise HTTPException(413, "Use an audio file under 64 MB.")
        data.extend(chunk)
    job = request.headers.get("x-vault-job", "")
    jobs = request.app.state.jobs
    progress = dict(stage="Queued", processed=0, total=0)
    if job:
        if not re.fullmatch("[a-f0-9-]{36}", job) or job in jobs:
            raise HTTPException(400, "Invalid transcription identifier.")
        jobs[job] = progress
    try:
        return await request.app.state.queue.run(request, data, language, progress)
    finally:
        jobs.pop(job, None)


@app.get("/api/transcribe/progress/{job}")
async def progress_status(job: str, request: Request):
    progress = request.app.state.jobs.get(job)
    if progress is None:
        raise HTTPException(404)
    return progress


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="127.0.0.1", port=8011)
