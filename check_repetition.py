from types import SimpleNamespace
from unittest.mock import patch
import numpy as np
from speech import looping, retry_span

for phrase in ["குழுவின்", "காபிக்காட்சியும்", "செய்து", "டிஸ்ட்ரின்", "பார்த்துக்கும்",
               "I think it is the first one."]:
    assert looping("வணக்கம் " + (phrase + " ") * 8)
assert not looping("நான் fill பண்ணிருக்கேன் key chain காக இது பண்ணிறாம்")
assert not looping("very very very fine")

class Engine:
    def transcribe(self, chunk, **options):
        assert options["language"] == "ta" and len(chunk) <= 192000
        return [SimpleNamespace(text="செய்து " * 12, avg_logprob=-.1, no_speech_prob=0)], None

with patch("speech.get_speech_timestamps",return_value=[{}]):
    result = retry_span(Engine(), np.zeros(35*16000), "ta", {"start":2.86,"end":32.86}, print)
    assert len(result)==3 and all(s["text"].startswith("[Review audio") for s in result)
print("Repetition, mixed-language and retry checks passed")
