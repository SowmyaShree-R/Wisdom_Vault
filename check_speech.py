"""Run with .venv/Scripts/python.exe check_speech.py [optional recording]."""
import io
import sys
import wave
from pathlib import Path

from fastapi.testclient import TestClient
from speech import app

if __name__ == "__main__":
    headers = {"X-Vault-Audio": "1"}
    with TestClient(app) as client:
        silence = io.BytesIO()
        with wave.open(silence, "wb") as wav:
            wav.setparams((1, 2, 16000, 0, "NONE", "NONE"))
            wav.writeframes(bytes(64000))

        def send(data, lang=""):
            return client.post("/api/transcribe", params={"language":lang},
                               headers=headers, content=data)

        assert send(b"not audio").status_code == 422
        assert send(b"", "unsupported").status_code == 422
        silent = send(silence.getvalue())
        assert silent.status_code == 422 and "No clear speech" in silent.json()["detail"], silent.text
        print("Silence, invalid input and language checks passed.")
        if len(sys.argv) > 1:
            result = send(Path(sys.argv[1]).read_bytes())
            assert result.status_code == 200, result.text
            print(result.json())
