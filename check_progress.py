"""Test live progress with a short spoken WAV against the running Vite proxy."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from time import monotonic, sleep
from uuid import uuid4
import sys
import httpx

endpoint = "http://127.0.0.1:5173/api/transcribe"
job = str(uuid4())
headers = {"X-Vault-Audio": "1", "X-Vault-Job": job}
url = endpoint + "/progress/" + job
start = monotonic()
with ThreadPoolExecutor(1) as pool, httpx.Client(timeout=10) as polling:
    future = pool.submit(httpx.post, endpoint, headers=headers,
                         content=Path(sys.argv[1]).read_bytes(), timeout=1800)
    previous = {}
    seen = set()
    while not future.done():
        status = polling.get(url)
        if status.status_code == 200:
            update = status.json()
            assert previous.get("processed", 0) <= update["processed"] <= update["total"]
            if previous != update:
                print(round(monotonic()-start, 1), update, flush=True)
            previous = update
            seen.add(update["stage"])
        sleep(.4)
    response = future.result()
    response.raise_for_status()
    transcript = response.json()
    assert transcript["model"] == "Whisper Large V3 Turbo"
    assert "Transcribing" in seen
    assert polling.get(url).status_code == 404
    print(round(monotonic()-start, 1), transcript["language"], len(transcript["segments"]), "segments")
    print(transcript["text"][:140])
